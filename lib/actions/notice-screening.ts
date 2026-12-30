"use server";

/**
 * AI 标讯筛选：
 * - 使用「标讯筛选」Skill（NOTICE_SCREENING）当前启用版本的业务规则；
 * - 调用模型输出 PASSED / FAILED、理由与置信度；
 * - 未配置规则或模型失败时，回落到原有“分类 + 置信度”规则；
 * - 结果写回 parsedJson，可在详情页手动重新触发。
 */
import { prisma } from "../db";
import { pickId, decimalToNumber } from "../convert";
import { noticeSourceName, regionName } from "../dictionaries";
import { screeningStatusLabel } from "../notice-display";
import { resolveCategoryName } from "../category-dict";
import { stringifyJson } from "../json";
import { readFiles, readParsed } from "../mappers";
import { loadNoticeDocumentText } from "../notice-document-text";
import { prepareScreeningContext } from "../notice-screening-context";
import {
  correctAiScreeningResult,
  extractScreeningSignals,
  mergeScreeningSignals,
  screeningRuleDecision,
} from "../screening-signals";
import { chatJson, getDeepSeekConfig } from "../ai/deepseek";
import {
  NOTICE_SCREENING_SYSTEM_PROMPT,
  PROMPT_VERSION,
  buildNoticeScreeningPrompt,
  type NoticeScreeningContext,
} from "../ai/prompts/notice-screening";
import {
  appendSkillRules,
  loadActiveSkillRules,
} from "../skill-rules";
import type {
  ActionResult,
  Classification,
  IdInput,
  NoticeScreeningResult,
  ParsedNotice,
} from "../types";
import { resolveActor, writeLog } from "./log";

function normalizedConfidence(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(1, Math.max(0, number));
}

/** 兼容新协议 status（PASSED/FAILED/UNKNOWN）和旧协议 passed 布尔值。 */
function parseAiScreeningStatus(
  value: { status?: unknown; passed?: unknown },
): "PASSED" | "FAILED" | "UNKNOWN" | null {
  if (typeof value.status === "string") {
    const normalized = value.status.trim().toUpperCase();
    if (["PASSED", "PASS", "通过"].includes(normalized)) return "PASSED";
    if (["FAILED", "FAIL", "未通过", "不通过"].includes(normalized)) return "FAILED";
    if (
      ["UNKNOWN", "PENDING", "UNDETERMINED", "待定", "未识别", "待确认"].includes(
        normalized,
      )
    ) {
      return "UNKNOWN";
    }
  }
  if (typeof value.passed === "boolean") {
    return value.passed ? "PASSED" : "FAILED";
  }
  return null;
}

function ruleFallback(
  parsed: ParsedNotice | null,
  bidDeadline: Date | null,
  note?: string,
): { status: "PASSED" | "FAILED" | "UNKNOWN"; reason: string; confidence: number } {
  const suffix = note ? `（${note}）` : "";
  if (bidDeadline && bidDeadline.getTime() < Date.now()) {
    return { status: "FAILED", reason: `投标截止已过${suffix}`, confidence: 0.9 };
  }
  if (!parsed) {
    return { status: "UNKNOWN", reason: `还没有 AI 解析结果${suffix}`, confidence: 0.8 };
  }
  if (parsed.classification === "UNKNOWN") {
    return {
      status: "UNKNOWN",
      reason: `分类为未知，信息不足${suffix}`,
      confidence: 0.6,
    };
  }
  return {
    status: "PASSED",
    reason: `分类明确${suffix}`,
    confidence: 0.8,
  };
}

export async function screenNotice(input: {
  noticeId: IdInput;
  actorId?: IdInput;
  /** 调用方已经提取好的附件文本；不传时从标讯附件重新读取 */
  documentText?: string;
}): Promise<ActionResult<NoticeScreeningResult>> {
  const noticeId = pickId(input, "noticeId");
  if (noticeId === null) {
    return { ok: false, code: "INVALID_ID", error: "标讯 ID 不合法" };
  }

  try {
    const row = await prisma.opportunity.findUnique({ where: { id: noticeId } });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "标讯不存在或已被删除" };
    }

    const parsed = readParsed(row.parsedJson);
    const screenedAt = new Date();
    const rules = await loadActiveSkillRules("NOTICE_SCREENING");
    const config = getDeepSeekConfig();

    const pageText = row.rawText ?? "";
    const attachmentText =
      input.documentText?.trim() ||
      (await loadNoticeDocumentText(readFiles(row.files))) ||
      "";
    const documentText = attachmentText || pageText;
    // 保证金 / CA 等平台字段在公告页正文里（页面 rawText），不一定出现在附件中；
    // 结构化信号需要同时看页面原文和附件文本。
    const signalText = [pageText, attachmentText].filter(Boolean).join("\n");
    const preparedContext = await prepareScreeningContext({
      documentText,
      config,
      existingCache: parsed?.screeningContext ?? null,
    });
    const signals = extractScreeningSignals(signalText, parsed?.fields ?? {});
    let fields = mergeScreeningSignals(parsed?.fields ?? {}, signals);
    if (
      (fields.payment === null ||
        fields.payment === undefined ||
        String(fields.payment).trim() === "") &&
      preparedContext.paymentClause
    ) {
      fields = { ...fields, payment: preparedContext.paymentClause.slice(0, 600) };
    }
    const ruleDecision = screeningRuleDecision(row.source, {
      ...signals,
      depositAmount: fields.depositAmount ?? signals.depositAmount,
      depositRequired: fields.depositRequired ?? signals.depositRequired,
    });

    let status: "PASSED" | "FAILED" | "UNKNOWN";
    let reason: string;
    let confidence: number;
    let source: "AI" | "RULE";
    let model: string;

    if (ruleDecision) {
      status = ruleDecision.status;
      reason = ruleDecision.reason;
      confidence = 0.95;
      source = "RULE";
      model = "rule:screening-v3";
    } else if (!rules) {
      const fallback = ruleFallback(
        parsed,
        row.bidDeadline,
        "未配置筛选规则，使用默认规则",
      );
      status = fallback.status;
      reason = fallback.reason;
      confidence = fallback.confidence;
      source = "RULE";
      model = "rule:fallback";
    } else if (!config) {
      const fallback = ruleFallback(parsed, row.bidDeadline, "未配置 DEEPSEEK_API_KEY");
      status = fallback.status;
      reason = fallback.reason;
      confidence = fallback.confidence;
      source = "RULE";
      model = "rule:fallback";
    } else {
      const ctx: NoticeScreeningContext = {
        title: row.title,
        purchaser: row.purchaser,
        region: regionName(row.regionCode),
        category: await resolveCategoryName(row.categoryCode),
        budgetAmount: decimalToNumber(row.budgetAmount),
        bidDeadline: row.bidDeadline ? row.bidDeadline.toISOString() : null,
        source: noticeSourceName(row.source),
        classification: (parsed?.classification ?? "UNKNOWN") as Classification,
        classificationReason: parsed?.classificationReason ?? null,
        confidence: parsed?.confidence ?? null,
        fields: fields as Record<string, unknown>,
        missing: parsed?.missing ?? [],
        requirements: (parsed?.requirements ?? []).map((item) => ({
          name: item.name,
          spec: item.spec,
          unit: item.unit,
          qty: item.qty,
        })),
        rawText: preparedContext.promptText,
      };

      try {
        const result = await chatJson({
          config,
          system: appendSkillRules(NOTICE_SCREENING_SYSTEM_PROMPT, rules),
          user: buildNoticeScreeningPrompt(ctx),
          timeoutMs: 30_000,
        });
        const value = result.json as {
          status?: unknown;
          passed?: unknown;
          reason?: unknown;
          confidence?: unknown;
        };
        const parsedStatus = parseAiScreeningStatus(value);
        if (!parsedStatus) {
          throw new Error("模型输出缺少有效筛选结论");
        }
        status = parsedStatus;
        reason =
          typeof value.reason === "string" && value.reason.trim()
            ? value.reason.trim().slice(0, 500)
            : status === "PASSED"
              ? "符合当前业务规则"
              : status === "FAILED"
                ? "不符合当前业务规则"
                : "待定，需人工确认";
        const originalStatus = status;
        const corrected = correctAiScreeningResult(
          row.source,
          status,
          reason,
          signals,
        );
        status = corrected.status;
        reason = corrected.reason;
        confidence = normalizedConfidence(value.confidence);
        source = corrected.status !== originalStatus ? "RULE" : "AI";
        model =
          corrected.status !== originalStatus
            ? "rule:ai-fact-check"
            : `deepseek:${config.model}`;
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 200) : "模型调用失败";
        const fallback = ruleFallback(parsed, row.bidDeadline, `AI 筛选失败：${message}`);
        status = fallback.status;
        reason = fallback.reason;
        confidence = fallback.confidence;
        source = "RULE";
        model = "rule:fallback";
      }
    }

    const nextParsed: ParsedNotice = {
      ...(parsed ?? { classification: "UNKNOWN" as Classification, fields: {}, missing: [] }),
      aiScreening: status,
      screeningReason: reason,
      screeningModel: model,
      screenedAt: screenedAt.toISOString(),
      screeningSource: source,
      fields,
      ...(preparedContext.cache
        ? { screeningContext: preparedContext.cache }
        : {}),
    };

    await prisma.opportunity.update({
      where: { id: noticeId },
      data: {
        parsedJson: stringifyJson(nextParsed),
        depositRequired:
          fields.depositAmount !== null && fields.depositAmount !== undefined
            ? fields.depositAmount > 0
            : fields.depositRequired ?? row.depositRequired,
        caRequired: fields.caRequired ?? row.caRequired,
        updatedAt: new Date(),
      },
    });

    try {
      const actor = await resolveActor(input.actorId);
      await writeLog({
        userId: actor.id,
        userName: actor.name,
        action: "notice.screen",
        bizType: "OPPORTUNITY",
        bizId: row.id,
        summary: `AI 筛选：${screeningStatusLabel(status)} · ${reason.slice(0, 80)}`,
        before: {
          aiScreening: parsed?.aiScreening ?? null,
          screeningReason: parsed?.screeningReason ?? null,
        },
        after: {
          aiScreening: status,
          screeningReason: reason,
          screeningModel: model,
          screeningSource: source,
        },
      });
    } catch (error) {
      console.warn("[screenNotice] 写操作日志失败", error);
    }

    return {
      ok: true,
      data: {
        noticeId: row.id.toString(),
        status,
        reason,
        confidence,
        source,
        model,
        screenedAt: screenedAt.toISOString(),
      },
    };
  } catch (error) {
    console.error("[screenNotice] AI 筛选失败", error);
    return { ok: false, error: "AI 筛选失败，请稍后重试" };
  }
}
