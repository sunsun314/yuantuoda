"use server";

/**
 * AI 报价建议：规则评分先排序，再由 DeepSeek 结合项目、报价、交期与资质给出最终建议。
 * 模型失败时自动回落到规则建议，保证演示不空场。
 */
import { prisma } from "../db";
import { categoryName } from "../dictionaries";
import { decimalToNumber, pickId } from "../convert";
import { chatJson, getDeepSeekConfig } from "../ai/deepseek";
import { isCredentialExpired, readParsed } from "../mappers";
import {
  buildFallbackQuoteAdvice,
  normalizeQuoteAdvice,
  readQuoteAdvice,
} from "../quote-advice";
import {
  QUOTE_ADVICE_SYSTEM_PROMPT,
  buildQuoteAdvicePrompt,
  type QuoteAdviceCandidate,
  type QuoteAdviceContext,
} from "../ai/prompts/quote-advice";
import { stringifyJson } from "../json";
import { systemPromptWithSkillRules } from "../skill-rules";
import type {
  ActionResult,
  GenerateQuoteAdviceInput,
  QuoteAdvice,
} from "../types";
import { recommendQuotes } from "./quote";
import { resolveActor, writeLog } from "./log";

const EFFECTIVE_STATUSES = ["RECEIVED", "NORMALIZED"];

export async function getQuoteAdvice(input: {
  opportunityId: unknown;
}): Promise<ActionResult<QuoteAdvice | null>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const row = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: { id: true, quoteAdviceJson: true, quoteAdviceAt: true },
    });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }
    const advice = readQuoteAdvice(row.quoteAdviceJson, row.id.toString());
    if (advice && !advice.generatedAt && row.quoteAdviceAt) {
      advice.generatedAt = row.quoteAdviceAt.toISOString();
    }
    return { ok: true, data: advice };
  } catch (error) {
    console.error("[getQuoteAdvice] 读取报价建议失败", error);
    return { ok: false, error: "报价建议加载失败，请稍后重试" };
  }
}

export async function generateQuoteAdvice(
  input: GenerateQuoteAdviceInput,
): Promise<ActionResult<QuoteAdvice>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const [opportunity, actor] = await Promise.all([
      prisma.opportunity.findUnique({ where: { id: opportunityId } }),
      resolveActor(input.actorId),
    ]);
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const rows = await prisma.supplierQuote.findMany({
      where: { opportunityId },
      include: { supplier: true },
      orderBy: [{ finalCost: "asc" }, { id: "asc" }],
    });
    const effective = rows.filter(
      (row) =>
        EFFECTIVE_STATUSES.includes(row.status) &&
        !row.supplier.blacklisted &&
        row.supplier.status !== "BLACKLISTED",
    );
    if (effective.length === 0) {
      return { ok: false, code: "NO_QUOTES", error: "还没有可用于推荐的报价" };
    }

    const ruleResult = await recommendQuotes({ opportunityId });
    const ruleById = new Map(
      (ruleResult.ok ? ruleResult.data.items : []).map((item) => [item.id, item]),
    );

    const candidates: QuoteAdviceCandidate[] = effective
      .map((row) => {
        const id = row.id.toString();
        const rule = ruleById.get(id);
        return {
          quoteId: id,
          quoteNo: row.quoteNo,
          supplierName: row.supplier.name,
          finalCost: decimalToNumber(row.finalCost) ?? 0,
          goodsCost: decimalToNumber(row.goodsCost) ?? 0,
          freightCost: decimalToNumber(row.freightCost) ?? 0,
          taxCost: decimalToNumber(row.taxCost) ?? 0,
          otherCost: decimalToNumber(row.otherCost) ?? 0,
          leadDays: row.leadDays,
          validUntil: row.validUntil ? row.validUntil.toISOString() : null,
          supplierRating: decimalToNumber(row.supplier.rating),
          credentialExpired: isCredentialExpired(row.supplier.qualifications),
          ruleScore: rule?.score ?? 0,
          ruleReasons: rule?.reasons ?? [],
        };
      })
      .sort(
        (a, b) =>
          b.ruleScore - a.ruleScore || a.finalCost - b.finalCost,
      );

    const parsed = readParsed(opportunity.parsedJson);
    const ctx: QuoteAdviceContext = {
      title: opportunity.title,
      purchaser: opportunity.purchaser ?? null,
      categoryName: categoryName(opportunity.categoryCode),
      budgetAmount: decimalToNumber(opportunity.budgetAmount),
      bidDeadline: opportunity.bidDeadline
        ? opportunity.bidDeadline.toISOString()
        : null,
      requirements: (parsed?.requirements ?? []).map((row) => ({
        name: row.name,
        spec: row.spec,
        unit: row.unit,
        qty: row.qty,
        remark: row.remark ?? null,
      })),
      candidates,
    };

    const generatedAt = new Date();
    let advice: QuoteAdvice | null = null;
    let aiError: string | null = null;
    const config = getDeepSeekConfig();

    if (config) {
      try {
        const systemPrompt = await systemPromptWithSkillRules(
          QUOTE_ADVICE_SYSTEM_PROMPT,
          "QUOTE_ADVICE",
        );
        const result = await chatJson({
          config,
          system: systemPrompt,
          user: buildQuoteAdvicePrompt(ctx),
          timeoutMs: 35_000,
        });
        advice = normalizeQuoteAdvice(
          result.json,
          ctx,
          opportunity.id.toString(),
          `deepseek:${config.model}`,
          generatedAt.toISOString(),
        );
        if (!advice) aiError = "模型输出缺少有效推荐";
      } catch (error) {
        aiError =
          error instanceof Error ? error.message.slice(0, 200) : "模型调用失败";
      }
    } else {
      aiError = "未配置 DEEPSEEK_API_KEY";
    }

    if (!advice) {
      advice = buildFallbackQuoteAdvice(
        ctx,
        opportunity.id.toString(),
        generatedAt.toISOString(),
      );
      if (aiError) {
        console.warn("[generateQuoteAdvice] 使用规则兜底：", aiError);
      }
    }

    const recommended = candidates.find(
      (candidate) => candidate.quoteId === advice?.recommendedQuoteId,
    );

    await prisma.$transaction(async (tx) => {
      await tx.opportunity.update({
        where: { id: opportunity.id },
        data: {
          quoteAdviceJson: stringifyJson(advice),
          quoteAdviceAt: generatedAt,
          quoteAdviceModel: advice?.model ?? "rule:fallback",
          updatedAt: new Date(),
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "quote.advice",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `生成报价建议：${advice?.source === "AI" ? "AI" : "规则兜底"}，推荐 ${
            recommended?.supplierName ?? "—"
          }`,
          before: {
            hasAdvice: Boolean(opportunity.quoteAdviceJson),
            model: opportunity.quoteAdviceModel,
          },
          after: {
            recommendedQuoteId: advice?.recommendedQuoteId ?? null,
            recommendedSupplier: recommended?.supplierName ?? null,
            source: advice?.source ?? "RULE",
            model: advice?.model ?? null,
          },
        },
        tx,
      );
    });

    return { ok: true, data: advice };
  } catch (error) {
    console.error("[generateQuoteAdvice] 生成报价建议失败", error);
    return { ok: false, error: "报价建议生成失败，请稍后重试" };
  }
}
