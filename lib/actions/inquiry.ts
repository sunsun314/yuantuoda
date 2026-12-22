"use server";

/**
 * 询价沟通清单：调用大模型梳理「发询价前还要和供应商确认什么」，
 * 生成可直接复制的话术；模型不可用时用规则兜底，保证演示不空场。
 */
import { prisma } from "../db";
import { resolveCategoryName } from "../category-dict";
import { decimalToNumber, pickId } from "../convert";
import { chatJson, getDeepSeekConfig } from "../ai/deepseek";
import {
  buildFallbackChecklist,
  normalizeAiChecklist,
  readInquiryChecklist,
} from "../inquiry-checklist";
import {
  INQUIRY_CHECKLIST_SYSTEM_PROMPT,
  buildInquiryChecklistPrompt,
  type InquiryChecklistContext,
} from "../ai/prompts/inquiry-checklist";
import { stringifyJson } from "../json";
import { systemPromptWithSkillRules } from "../skill-rules";
import { readParsed } from "../mappers";
import type {
  ActionResult,
  GenerateInquiryChecklistInput,
  InquiryChecklist,
} from "../types";
import { resolveActor, writeLog } from "./log";

export async function getInquiryChecklist(input: {
  opportunityId: unknown;
}): Promise<ActionResult<InquiryChecklist | null>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const row = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: {
        id: true,
        inquiryChecklistJson: true,
        inquiryChecklistAt: true,
      },
    });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }
    const checklist = readInquiryChecklist(
      row.inquiryChecklistJson,
      row.id.toString(),
    );
    if (checklist && !checklist.generatedAt && row.inquiryChecklistAt) {
      checklist.generatedAt = row.inquiryChecklistAt.toISOString();
    }
    return { ok: true, data: checklist };
  } catch (error) {
    console.error("[getInquiryChecklist] 读取询价清单失败", error);
    return { ok: false, error: "询价沟通清单加载失败，请稍后重试" };
  }
}

export async function generateInquiryChecklist(
  input: GenerateInquiryChecklistInput,
): Promise<ActionResult<InquiryChecklist>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const [row, actor] = await Promise.all([
      prisma.opportunity.findUnique({ where: { id: opportunityId } }),
      resolveActor(input.actorId),
    ]);
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const parsed = readParsed(row.parsedJson);
    const fields = parsed?.fields ?? {};
    const ctx: InquiryChecklistContext = {
      title: row.title,
      purchaser: row.purchaser ?? null,
      categoryName: await resolveCategoryName(row.categoryCode),
      budgetAmount: decimalToNumber(row.budgetAmount),
      bidDeadline: row.bidDeadline ? row.bidDeadline.toISOString() : null,
      fields,
      missing: parsed?.missing ?? [],
      requirements: parsed?.requirements ?? [],
    };

    const generatedAt = new Date();
    let checklist: InquiryChecklist | null = null;
    let aiError: string | null = null;
    const config = getDeepSeekConfig();

    if (config) {
      try {
        const systemPrompt = await systemPromptWithSkillRules(
          INQUIRY_CHECKLIST_SYSTEM_PROMPT,
          "INQUIRY_CHECKLIST",
        );
        const result = await chatJson({
          config,
          system: systemPrompt,
          user: buildInquiryChecklistPrompt(ctx),
          timeoutMs: 35_000,
        });
        checklist = normalizeAiChecklist(
          result.json,
          row.id.toString(),
          `deepseek:${config.model}`,
          generatedAt.toISOString(),
        );
        if (!checklist) aiError = "模型输出缺少有效条目";
      } catch (error) {
        aiError =
          error instanceof Error ? error.message.slice(0, 200) : "模型调用失败";
      }
    } else {
      aiError = "未配置 DEEPSEEK_API_KEY";
    }

    if (!checklist) {
      checklist = buildFallbackChecklist(
        ctx,
        row.id.toString(),
        generatedAt.toISOString(),
      );
      if (aiError) {
        console.warn("[generateInquiryChecklist] 使用规则兜底：", aiError);
      }
    }

    const groupCount = checklist?.groups?.length ?? checklist?.items.length ?? 0;
    const pointCount =
      checklist?.groups?.reduce((sum, group) => sum + group.points.length, 0) ??
      checklist?.items.length ??
      0;

    await prisma.$transaction(async (tx) => {
      await tx.opportunity.update({
        where: { id: row.id },
        data: {
          inquiryChecklistJson: stringifyJson(checklist),
          inquiryChecklistAt: generatedAt,
          inquiryChecklistModel: checklist?.model ?? "rule:fallback",
          updatedAt: new Date(),
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "inquiry.checklist",
          bizType: "OPPORTUNITY",
          bizId: row.id,
          summary: `生成询价沟通清单：${groupCount} 组 / ${pointCount} 点（${
            checklist?.source === "AI" ? "AI" : "规则兜底"
          }）`,
          before: {
            hasChecklist: Boolean(row.inquiryChecklistJson),
            model: row.inquiryChecklistModel,
          },
          after: {
            groupCount,
            pointCount,
            source: checklist?.source ?? "RULE",
            model: checklist?.model ?? null,
          },
        },
        tx,
      );
    });

    return { ok: true, data: checklist };
  } catch (error) {
    console.error("[generateInquiryChecklist] 生成询价清单失败", error);
    return { ok: false, error: "询价沟通清单生成失败，请稍后重试" };
  }
}
