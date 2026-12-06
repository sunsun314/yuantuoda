/**
 * 最终报价推荐：规则评分给出候选排序，大模型给出综合建议与取舍说明。
 *
 * 设计原则：
 * - 模型只能在“有效报价”里选，不能编造供应商或价格；
 * - 推荐结果必须能回落到规则排序，模型不可用时不影响演示；
 * - 最终采用仍由业务员确认，核价仍由投标负责人审批。
 */
import { parseJson } from "./json";
import type {
  QuoteAdvice,
  QuoteAdviceItem,
  QuoteAdviceSource,
} from "./types";

export const QUOTE_ADVICE_SYSTEM_PROMPT = `你是资深投标采购评标顾问，擅长在多家供应商报价之间做综合权衡。
输入是同一个采购项目的有效报价、供应商资质和规则评分。请严格输出 JSON，不要 Markdown、不要解释。

重要规则：
1. 只能从输入 candidates 的 quoteId 中选择，不得编造供应商、价格、交期或资质。
2. 不要只看最低价，要综合落地成本、交期、供应商评分、资质有效期、报价有效期和履约风险。
3. 必须恰好推荐一家；如果最低价存在明显风险，可以推荐价格略高但更稳妥的供应商，并说明原因。
4. summary 用 1-2 句话说明最终建议和核心取舍；reason 说明该报价的优势；risk 说明需要确认的风险，没有风险填 null。
5. 输出结构：
{
  "recommendedQuoteId": "候选中的 quoteId",
  "summary": "最终建议与核心取舍",
  "items": [
    {
      "quoteId": "候选中的 quoteId",
      "reason": "推荐/不推荐的主要理由",
      "risk": "需要确认的风险或 null"
    }
  ]
}
6. items 要覆盖全部候选报价，语言简洁、专业，避免空话。`;

export interface QuoteAdviceCandidate {
  quoteId: string;
  quoteNo: string | null;
  supplierName: string;
  finalCost: number;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  leadDays: number | null;
  validUntil: string | null;
  supplierRating: number | null;
  credentialExpired: boolean;
  ruleScore: number;
  ruleReasons: string[];
}

export interface QuoteAdviceContext {
  title: string;
  purchaser: string | null;
  categoryName: string | null;
  budgetAmount: number | null;
  bidDeadline: string | null;
  requirements: Array<{
    name: string;
    spec: string;
    unit: string;
    qty: number;
    remark?: string | null;
  }>;
  candidates: QuoteAdviceCandidate[];
}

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
  const value = parseJson<Partial<QuoteAdvice> | null>(raw, null);
  if (!value || typeof value !== "object" || !Array.isArray(value.items)) {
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

/** 生成给模型的提示词：只传事实，价格和评分由服务端算好。 */
export function buildQuoteAdvicePrompt(ctx: QuoteAdviceContext): string {
  return `请基于下面的采购项目与有效报价，给出最终推荐报价。

项目信息：
${JSON.stringify(
    {
      title: ctx.title,
      purchaser: ctx.purchaser,
      category: ctx.categoryName,
      budgetAmount: ctx.budgetAmount,
      bidDeadline: ctx.bidDeadline,
      requirements: ctx.requirements.slice(0, 12),
    },
    null,
    2,
  )}

候选报价（已按规则综合分从高到低排序）：
${JSON.stringify(
    ctx.candidates.map((candidate) => ({
      quoteId: candidate.quoteId,
      quoteNo: candidate.quoteNo,
      supplierName: candidate.supplierName,
      finalCost: candidate.finalCost,
      costBreakdown: {
        goodsCost: candidate.goodsCost,
        freightCost: candidate.freightCost,
        taxCost: candidate.taxCost,
        otherCost: candidate.otherCost,
      },
      leadDays: candidate.leadDays,
      quoteValidUntil: candidate.validUntil,
      supplierRating: candidate.supplierRating,
      credentialExpired: candidate.credentialExpired,
      ruleScore: candidate.ruleScore,
      ruleReasons: candidate.ruleReasons,
    })),
    null,
    2,
  )}

请重点判断：
- 最低价是否值得推荐，是否存在交期、资质或报价有效期风险；
- 价格略高但交期更稳、资质更完整的供应商是否更适合；
- 预算与投标截止时间是否允许选择交期更长的供应商；
- 需要业务员在采用前进一步确认的风险点。`;
}
