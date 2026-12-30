"use server";

/**
 * AI 标讯分类：
 * - 使用「招标内容识别划分」Skill（NOTICE_CLASSIFY）当前启用版本的业务规则；
 * - 输出 SIMPLE / COMPLEX / UNKNOWN、理由与置信度；
 * - 未配置规则或模型失败时保留原分类（或使用简单规则兜底）；
 * - 可在标讯详情页手动重新触发。
 */
import { prisma } from "../db";
import { pickId, decimalToNumber } from "../convert";
import { resolveCategoryName } from "../category-dict";
import { stringifyJson } from "../json";
import { readFiles, readParsed } from "../mappers";
import { loadNoticeDocumentText } from "../notice-document-text";
import {
  extractScreeningSignals,
  mergeScreeningSignals,
} from "../screening-signals";
import { chatJson, getDeepSeekConfig } from "../ai/deepseek";
import {
  NOTICE_CLASSIFY_SYSTEM_PROMPT,
  buildNoticeClassifyPrompt,
  type NoticeClassifyContext,
} from "../ai/prompts/notice-classify";
import { appendSkillRules, loadActiveSkillRules } from "../skill-rules";
import type {
  ActionResult,
  Classification,
  IdInput,
  NoticeClassificationResult,
  ParsedNotice,
} from "../types";
import { resolveActor, writeLog } from "./log";

const CLASSIFICATIONS: Classification[] = ["SIMPLE", "COMPLEX", "UNKNOWN"];

function clampConfidence(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(1, Math.max(0, number));
}

function ruleFallback(
  parsed: ParsedNotice | null,
  note?: string,
): { classification: Classification; reason: string; confidence: number } {
  const suffix = note ? `（${note}）` : "";
  if (parsed) {
    return {
      classification: parsed.classification,
      reason: parsed.classificationReason || `保留原有分类${suffix}`,
      confidence: parsed.confidence ?? 0.5,
    };
  }

  return {
    classification: "UNKNOWN",
    reason: `没有可用的解析结果${suffix}`,
    confidence: 0.3,
  };
}

export async function classifyNotice(input: {
  noticeId: IdInput;
  actorId?: IdInput;
  /** 调用方已经提取好的附件文本；不传时从标讯附件重新读取 */
  documentText?: string;
}): Promise<ActionResult<NoticeClassificationResult>> {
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
    const classifiedAt = new Date();
    const rules = await loadActiveSkillRules("NOTICE_CLASSIFY");
    const config = getDeepSeekConfig();

    const pageText = row.rawText ?? "";
    const attachmentText =
      input.documentText?.trim() ||
      (await loadNoticeDocumentText(readFiles(row.files))) ||
      "";
    const documentText = attachmentText || pageText;
    // 页面独立字段（如鲁班「保证金:2500元」）不在附件里，信号识别需要合并两者。
    const signalText = [pageText, attachmentText].filter(Boolean).join("\n");
    const fields = mergeScreeningSignals(
      parsed?.fields ?? {},
      extractScreeningSignals(signalText, parsed?.fields ?? {}),
    );

    let classification: Classification;
    let reason: string;
    let confidence: number;
    let source: "AI" | "RULE";
    let model: string;

    if (!rules) {
      const fallback = ruleFallback(parsed, "未配置分类规则，保留原分类");
      classification = fallback.classification;
      reason = fallback.reason;
      confidence = fallback.confidence;
      source = "RULE";
      model = "rule:fallback";
    } else if (!config) {
      const fallback = ruleFallback(parsed, "未配置 DEEPSEEK_API_KEY");
      classification = fallback.classification;
      reason = fallback.reason;
      confidence = fallback.confidence;
      source = "RULE";
      model = "rule:fallback";
    } else {
      const ctx: NoticeClassifyContext = {
        title: row.title,
        purchaser: row.purchaser,
        category: await resolveCategoryName(row.categoryCode),
        budgetAmount: decimalToNumber(row.budgetAmount),
        fields: fields as Record<string, unknown>,
        missing: parsed?.missing ?? [],
        requirements: (parsed?.requirements ?? []).map((item) => ({
          name: item.name,
          spec: item.spec,
          unit: item.unit,
          qty: item.qty,
        })),
        rawText: documentText,
      };

      try {
        const result = await chatJson({
          config,
          system: appendSkillRules(NOTICE_CLASSIFY_SYSTEM_PROMPT, rules),
          user: buildNoticeClassifyPrompt(ctx),
          timeoutMs: 30_000,
        });
        const value = result.json as {
          classification?: unknown;
          reason?: unknown;
          confidence?: unknown;
        };
        if (!CLASSIFICATIONS.includes(value.classification as Classification)) {
          throw new Error("模型输出缺少有效分类");
        }
        classification = value.classification as Classification;
        reason =
          typeof value.reason === "string" && value.reason.trim()
            ? value.reason.trim().slice(0, 500)
            : "AI 未给出分类理由";
        confidence = clampConfidence(value.confidence);
        source = "AI";
        model = `deepseek:${config.model}`;
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 200) : "模型调用失败";
        const fallback = ruleFallback(parsed, `AI 分类失败：${message}`);
        classification = fallback.classification;
        reason = fallback.reason;
        confidence = fallback.confidence;
        source = "RULE";
        model = "rule:fallback";
      }
    }

    const nextParsed: ParsedNotice = {
      ...(parsed ?? { classification: "UNKNOWN" as Classification, fields: {}, missing: [] }),
      classification,
      classificationReason: reason,
      confidence,
      classificationModel: model,
      classifiedAt: classifiedAt.toISOString(),
      classificationSource: source,
      fields,
    };

    await prisma.opportunity.update({
      where: { id: noticeId },
      data: {
        parsedJson: stringifyJson(nextParsed),
        parseConfidence: confidence,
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
        action: "notice.classify",
        bizType: "OPPORTUNITY",
        bizId: row.id,
        summary: `AI 分类：${classification} · ${reason.slice(0, 80)}`,
        before: {
          classification: parsed?.classification ?? null,
          classificationReason: parsed?.classificationReason ?? null,
        },
        after: {
          classification,
          classificationReason: reason,
          classificationModel: model,
          classificationSource: source,
        },
      });
    } catch (error) {
      console.warn("[classifyNotice] 写操作日志失败", error);
    }

    return {
      ok: true,
      data: {
        noticeId: row.id.toString(),
        classification,
        reason,
        confidence,
        source,
        model,
        classifiedAt: classifiedAt.toISOString(),
      },
    };
  } catch (error) {
    console.error("[classifyNotice] AI 分类失败", error);
    return { ok: false, error: "AI 分类失败，请稍后重试" };
  }
}
