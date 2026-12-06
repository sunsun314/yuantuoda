/**
 * 提示词：AI 报价建议（同步 Server Action）
 *
 * 调用点：lib/actions/quote-advice.ts:147
 * 输出归一化：lib/quote-advice.ts normalizeQuoteAdvice()
 * 规则兜底：lib/quote-advice.ts buildFallbackQuoteAdvice()
 */

export const PROMPT_VERSION = "quote-advice-v1";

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
