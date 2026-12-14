/**
 * 最终报价推荐：结果归一化、规则评分与兜底。
 *
 * 提示词见 lib/ai/prompts/quote-advice/。
 * 设计原则：
 * - 模型只能在“有效报价”里选，不能编造供应商或价格；
 * - 推荐结果必须能回落到规则排序，模型不可用时不影响演示；
 * - 最终采用仍由业务员确认，核价仍由投标负责人审批。
 */
import { parseJson } from "./json";
import type {
  QuoteAdviceCandidate,
  QuoteAdviceContext,
} from "./ai/prompts/quote-advice";
import type {
  QuoteAdvice,
  QuoteAdviceItem,
  QuoteAdviceSource,
} from "./types";

export type { QuoteAdviceCandidate, QuoteAdviceContext };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nullText(value: unknown): string | null {
  const valueText = text(value);
  return valueText || null;
}

function moneyText(value: number): string {
  return `¥${Math.round(value * 100) / 100}`;
}

function defaultRisk(candidate: QuoteAdviceCandidate): string | null {
  if (candidate.credentialExpired) return "供应商资质已过期，采用前需补充有效资质。";
  if (candidate.validUntil) {
    const until = new Date(candidate.validUntil);
    if (Number.isFinite(until.getTime()) && until.getTime() < Date.now()) {
      return "报价有效期已过，需要供应商重新确认价格。";
    }
  }
  return null;
}

function ruleReason(candidate: QuoteAdviceCandidate): string {
  if (candidate.ruleReasons.length > 0) {
    return candidate.ruleReasons.join("；");
  }
  return `规则综合分 ${candidate.ruleScore}，落地成本 ${moneyText(candidate.finalCost)}。`;
}

/** 模型不可用时的规则建议。 */
export function buildFallbackQuoteAdvice(
  ctx: QuoteAdviceContext,
  opportunityId: string,
  generatedAt = new Date().toISOString(),
): QuoteAdvice {
  const top = ctx.candidates[0] ?? null;
  const items: QuoteAdviceItem[] = ctx.candidates.map((candidate) => ({
    quoteId: candidate.quoteId,
    reason: ruleReason(candidate),
    risk: defaultRisk(candidate),
  }));

  return {
    opportunityId,
    recommendedQuoteId: top?.quoteId ?? null,
    summary: top
      ? `按规则评分，推荐 ${top.supplierName}（${top.quoteNo ?? top.quoteId}）：落地成本 ${moneyText(
          top.finalCost,
        )}，交期 ${top.leadDays === null ? "未填写" : `${top.leadDays} 天`}，综合分 ${top.ruleScore}。`
      : "暂无可推荐的报价。",
    items,
    source: "RULE",
    model: null,
    generatedAt,
  };
}

/** 把模型输出归一化为页面结构；不合格时返回 null 交给规则兜底。 */
export function normalizeQuoteAdvice(
  value: unknown,
  ctx: QuoteAdviceContext,
  opportunityId: string,
  model: string,
  generatedAt = new Date().toISOString(),
): QuoteAdvice | null {
  if (!value || typeof value !== "object") return null;
  const root = value as Record<string, unknown>;
  const candidates = ctx.candidates;
  if (candidates.length === 0) return null;

  const validIds = new Set(candidates.map((candidate) => candidate.quoteId));
  const rawRecommended = text(root.recommendedQuoteId);
  const recommendedQuoteId = validIds.has(rawRecommended)
    ? rawRecommended
    : candidates[0].quoteId;

  const rawItems = Array.isArray(root.items) ? root.items : [];
  const byId = new Map<string, { reason: string; risk: string | null }>();
  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const quoteId = text(row.quoteId);
    if (!validIds.has(quoteId)) continue;
    byId.set(quoteId, {
      reason: text(row.reason) || "综合条件较优。",
      risk: nullText(row.risk),
    });
  }

  const items: QuoteAdviceItem[] = candidates.map((candidate) => {
    const generated = byId.get(candidate.quoteId);
    return {
      quoteId: candidate.quoteId,
      reason: generated?.reason ?? ruleReason(candidate),
      risk: generated?.risk ?? defaultRisk(candidate),
    };
  });

  const recommended = candidates.find(
    (candidate) => candidate.quoteId === recommendedQuoteId,
  );
  const summary =
    text(root.summary) ||
    (recommended
      ? `综合价格、交期与资质，建议优先考虑 ${recommended.supplierName}。`
      : "综合比较后给出推荐报价。");

  return {
    opportunityId,
    recommendedQuoteId,
    summary,
    items,
    source: "AI" as QuoteAdviceSource,
    model,
    generatedAt,
  };
}

/** 读取 opportunity.quoteAdviceJson。 */
export function readQuoteAdvice(
  raw: string | null | undefined,
  opportunityId: string,
): QuoteAdvice | null {
  const value = parseJson<(Partial<QuoteAdvice> & { kind?: string }) | null>(raw, null);
  if (!value || typeof value !== "object" || value.kind === "GROUP_PLANS") {
    return null;
  }
  if (!Array.isArray(value.items)) {
    return null;
  }
  const items = value.items.filter(
    (item): item is QuoteAdviceItem =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof item.quoteId === "string" &&
      typeof item.reason === "string",
  );
  return {
    opportunityId,
    recommendedQuoteId:
      typeof value.recommendedQuoteId === "string"
        ? value.recommendedQuoteId
        : null,
    summary: typeof value.summary === "string" ? value.summary : "",
    items,
    source: value.source === "AI" ? "AI" : "RULE",
    model: typeof value.model === "string" ? value.model : null,
    generatedAt:
      typeof value.generatedAt === "string"
        ? value.generatedAt
        : new Date().toISOString(),
  };
}
