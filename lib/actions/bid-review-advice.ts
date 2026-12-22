"use server";

/**
 * AI 成交反馈复盘建议：
 * - 取最近 2 周录入的成功/失败复盘案例（EXCEPTION 仅计数，不参与成功/失败分析）；
 * - 成交反馈信息 review.summary 作为核心参考；
 * - 代码先做确定性统计，再分批调用模型归纳，最后生成一段只读文本建议；
 * - 不读取也不修改任何 Skill 配置，仅保存生成的建议文本供页面展示。
 */
import { chatJson, getDeepSeekConfig } from "../ai/deepseek";
import {
  REVIEW_ADVICE_BATCH_SYSTEM_PROMPT,
  REVIEW_ADVICE_FINAL_SYSTEM_PROMPT,
  buildReviewAdviceBatchPrompt,
  buildReviewAdviceFinalPrompt,
} from "../ai/prompts/bid-review-advice";
import { decimalToNumber } from "../convert";
import { readCostJson } from "../cost";
import { noticeSourceName, regionName } from "../dictionaries";
import { loadCategoryNameMap } from "../category-dict";
import { readParsed } from "../mappers";
import { prisma } from "../db";
import type { ActionResult, BidReviewAdviceReport } from "../types";
import { resolveActor, writeLog } from "./log";

const WINDOW_DAYS = 14;
const BATCH_SIZE = 40;
const BATCH_CONCURRENCY = 5;
const MAX_CASES = 1500;
const MAX_FEEDBACK_CHARS = 600;
const MAX_REPORT_CHARS = 8000;

const SUPPLIER_TYPE_LABELS: Record<string, string> = {
  MANUFACTURER: "厂家",
  TRADER: "贸易商",
  AGENT: "代理商",
  OTHER: "其他",
};

interface ReviewCaseCard {
  id: string;
  outcome: "SUCCESS" | "FAILED";
  title: string;
  source: string;
  region: string | null;
  category: string | null;
  purchaser: string | null;
  budgetAmount: number | null;
  bidPrice: number | null;
  bidToBudgetPercent: number | null;
  targetMarginPercent: number | null;
  depositRequired: boolean | null;
  caRequired: boolean | null;
  classification: string | null;
  daysBeforeDeadline: number | null;
  quoteCount: number;
  validQuoteCount: number;
  selectedSupplier: string | null;
  supplierType: string | null;
  supplierLocation: string | null;
  bidResult: string | null;
  feedback: string | null;
}

interface GroupStat {
  key: string;
  success: number;
  failed: number;
  total: number;
}

interface ReviewStats {
  overall: {
    success: number;
    failed: number;
    total: number;
    feedbackCount: number;
    successRatePercent: number | null;
  };
  bySource: GroupStat[];
  byCategory: GroupStat[];
  byRegion: GroupStat[];
  byBudget: GroupStat[];
  byDaysBeforeDeadline: GroupStat[];
  byDeposit: GroupStat[];
  byCa: GroupStat[];
  byMargin: GroupStat[];
  byBidToBudget: GroupStat[];
  byValidQuoteCount: GroupStat[];
}

interface BatchFinding {
  dimension: string;
  pattern: string;
  outcome: "SUCCESS" | "FAILED" | "BOTH";
  evidenceIds: string[];
  feedbackQuotes: string[];
  suggestion: string;
}

function truncateText(value: string | null | undefined, max: number): string {
  const text = (value ?? "").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function toIso(value: Date): string {
  return value.toISOString();
}

function budgetBucket(value: number | null): string {
  if (value === null || value <= 0) return "未提供";
  if (value < 500_000) return "50万以下";
  if (value < 1_000_000) return "50-100万";
  if (value < 3_000_000) return "100-300万";
  if (value < 5_000_000) return "300-500万";
  if (value < 10_000_000) return "500-1000万";
  return "1000万以上";
}

function daysBucket(value: number | null): string {
  if (value === null) return "未提供";
  if (value <= 3) return "3天内";
  if (value <= 7) return "4-7天";
  if (value <= 14) return "8-14天";
  return "14天以上";
}

function marginBucket(value: number | null): string {
  if (value === null) return "未提供";
  if (value <= 8) return "8%及以下";
  if (value <= 12) return "8-12%";
  if (value <= 15) return "12-15%";
  return "15%以上";
}

function bidToBudgetBucket(value: number | null): string {
  if (value === null) return "未提供";
  if (value <= 80) return "80%及以下";
  if (value <= 90) return "80-90%";
  if (value <= 100) return "90-100%";
  return "100%以上";
}

function groupStats(
  cases: ReviewCaseCard[],
  keyOf: (item: ReviewCaseCard) => string,
  limit = 8,
): GroupStat[] {
  const map = new Map<string, GroupStat>();
  for (const item of cases) {
    const key = keyOf(item) || "未提供";
    const current = map.get(key) ?? { key, success: 0, failed: 0, total: 0 };
    if (item.outcome === "SUCCESS") current.success += 1;
    else current.failed += 1;
    current.total += 1;
    map.set(key, current);
  }
  return [...map.values()]
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key))
    .slice(0, limit);
}

function buildStats(cases: ReviewCaseCard[], feedbackCount: number): ReviewStats {
  const success = cases.filter((item) => item.outcome === "SUCCESS").length;
  const failed = cases.length - success;
  return {
    overall: {
      success,
      failed,
      total: cases.length,
      feedbackCount,
      successRatePercent:
        cases.length > 0 ? round1((success / cases.length) * 100) : null,
    },
    bySource: groupStats(cases, (item) => item.source),
    byCategory: groupStats(cases, (item) => item.category ?? "未提供"),
    byRegion: groupStats(cases, (item) => item.region ?? "未提供"),
    byBudget: groupStats(cases, (item) => budgetBucket(item.budgetAmount)),
    byDaysBeforeDeadline: groupStats(cases, (item) =>
      daysBucket(item.daysBeforeDeadline),
    ),
    byDeposit: groupStats(cases, (item) =>
      item.depositRequired === null
        ? "未提供"
        : item.depositRequired
          ? "有保证金"
          : "无保证金",
    ),
    byCa: groupStats(cases, (item) =>
      item.caRequired === null ? "未提供" : item.caRequired ? "有CA要求" : "无CA要求",
    ),
    byMargin: groupStats(cases, (item) =>
      marginBucket(item.targetMarginPercent),
    ),
    byBidToBudget: groupStats(cases, (item) =>
      bidToBudgetBucket(item.bidToBudgetPercent),
    ),
    byValidQuoteCount: groupStats(cases, (item) => {
      if (item.validQuoteCount <= 0) return "无有效报价";
      if (item.validQuoteCount === 1) return "1家";
      if (item.validQuoteCount === 2) return "2家";
      return "3家及以上";
    }),
  };
}

function normalizeFinding(value: unknown, validIds: Set<string>): BatchFinding | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const evidenceIds = Array.isArray(row.evidenceIds)
    ? row.evidenceIds
        .map((item) => String(item))
        .filter((item) => validIds.has(item))
    : [];
  if (evidenceIds.length === 0) return null;
  const dimension =
    typeof row.dimension === "string" && row.dimension.trim()
      ? truncateText(row.dimension, 40)
      : "其他";
  const pattern =
    typeof row.pattern === "string" ? truncateText(row.pattern, 300) : "";
  const suggestion =
    typeof row.suggestion === "string" ? truncateText(row.suggestion, 300) : "";
  if (!pattern && !suggestion) return null;
  const outcome =
    row.outcome === "SUCCESS" || row.outcome === "FAILED" || row.outcome === "BOTH"
      ? row.outcome
      : "BOTH";
  const feedbackQuotes = Array.isArray(row.feedbackQuotes)
    ? row.feedbackQuotes
        .map((item) => truncateText(String(item), 200))
        .filter(Boolean)
        .slice(0, 3)
    : [];
  return {
    dimension,
    pattern,
    outcome,
    evidenceIds: [...new Set(evidenceIds)].slice(0, 8),
    feedbackQuotes,
    suggestion,
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const run = async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => run()),
  );
  return results;
}

function buildFallbackAdvice(
  counts: {
    success: number;
    failed: number;
    exception: number;
    feedback: number;
  },
  stats: ReviewStats,
  feedbackSamples: string[],
): string {
  const formatTop = (rows: GroupStat[]) =>
    rows
      .slice(0, 3)
      .map((row) => `${row.key}（成功${row.success}/失败${row.failed}）`)
      .join("、") || "暂无";
  const lines = [
    "## 一、近期概况",
    `最近 2 周共梳理已复盘项目 ${counts.success + counts.failed} 条：成功 ${counts.success} 条、失败 ${counts.failed} 条、异常 ${counts.exception} 条；其中包含业务反馈信息 ${counts.feedback} 条。`,
    "",
    "## 二、主要成功/失败特征",
    `- 数据来源：${formatTop(stats.bySource)}`,
    `- 品类：${formatTop(stats.byCategory)}`,
    `- 地区：${formatTop(stats.byRegion)}`,
    `- 预算区间：${formatTop(stats.byBudget)}`,
    `- 保证金：${formatTop(stats.byDeposit)}`,
    `- 目标毛利率：${formatTop(stats.byMargin)}`,
    `- 有效报价家数：${formatTop(stats.byValidQuoteCount)}`,
    feedbackSamples.length > 0
      ? `\n业务反馈摘录：\n${feedbackSamples
          .slice(0, 5)
          .map((item) => `- ${item}`)
          .join("\n")}`
      : "",
    "",
    "## 三、建议调整方向",
    "- 建议优先复核失败反馈中出现较多的原因，判断是否需要在标讯筛选或报价/毛利率建议中增加提示。",
    "- 对比成功与失败样本在来源、品类、预算、保证金、毛利率上的分布差异，对样本量达到 10 条以上的分组再做进一步评估。",
    "- 当前为规则兜底文本（模型不可用或调用失败），建议配置模型后重新生成 AI 建议。",
    "",
    "## 四、观察项与数据局限",
    "- 统计基于已录入成交反馈的复盘记录，未复盘、未开标和异常项目不计入成功/失败分析。",
    "- 单个分组的样本量较小时，分布差异可能只是偶然，请结合业务实际判断。",
  ];
  return lines.filter((line) => line !== "").join("\n");
}

async function batchAnalyze(
  cases: ReviewCaseCard[],
  periodStart: string,
  periodEnd: string,
): Promise<{ findings: BatchFinding[]; failedBatches: number }> {
  const config = getDeepSeekConfig();
  if (!config) return { findings: [], failedBatches: 0 };

  const batches: ReviewCaseCard[][] = [];
  for (let i = 0; i < cases.length; i += BATCH_SIZE) {
    batches.push(cases.slice(i, i + BATCH_SIZE));
  }
  if (batches.length === 0) return { findings: [], failedBatches: 0 };

  const results = await mapWithConcurrency(
    batches,
    BATCH_CONCURRENCY,
    async (batch, index) => {
      try {
        const result = await chatJson({
          config,
          system: REVIEW_ADVICE_BATCH_SYSTEM_PROMPT,
          user: buildReviewAdviceBatchPrompt({
            periodStart,
            periodEnd,
            cases: batch,
          }),
          timeoutMs: 60_000,
        });
        const json = result.json as { findings?: unknown };
        const validIds = new Set(batch.map((item) => item.id));
        const findings = Array.isArray(json.findings)
          ? json.findings
              .slice(0, 4)
              .map((item) => normalizeFinding(item, validIds))
              .filter((item): item is BatchFinding => item !== null)
          : [];
        return { findings, failed: false };
      } catch (error) {
        console.error(`[bid-review-advice] 批次 ${index + 1} 归因失败`, error);
        return { findings: [] as BatchFinding[], failed: true };
      }
    },
  );

  return {
    findings: results.flatMap((item) => item.findings),
    failedBatches: results.filter((item) => item.failed).length,
  };
}

async function callFinalAdvice(input: {
  periodStart: string;
  periodEnd: string;
  counts: {
    success: number;
    failed: number;
    exception: number;
    feedback: number;
    batches: number;
    failedBatches: number;
  };
  stats: ReviewStats;
  findings: BatchFinding[];
  feedbackSamples: string[];
}): Promise<{ content: string; model: string } | null> {
  const config = getDeepSeekConfig();
  if (!config) return null;
  try {
    const result = await chatJson({
      config,
      system: REVIEW_ADVICE_FINAL_SYSTEM_PROMPT,
      user: buildReviewAdviceFinalPrompt({
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        counts: input.counts,
        stats: input.stats,
        findings: input.findings,
        feedbackSamples: input.feedbackSamples,
      }),
      timeoutMs: 120_000,
    });
    const json = result.json as { content?: unknown };
    const content =
      typeof json.content === "string" ? json.content.trim() : "";
    if (!content) return null;
    return {
      content: content.slice(0, MAX_REPORT_CHARS),
      model: `deepseek:${config.model}`,
    };
  } catch (error) {
    console.error("[bid-review-advice] 汇总建议生成失败", error);
    return null;
  }
}

function mapReport(row: {
  id: number;
  periodStart: Date;
  periodEnd: Date;
  successCount: number;
  failedCount: number;
  exceptionCount: number;
  feedbackCount: number;
  content: string;
  source: string;
  model: string | null;
  generatedByName: string | null;
  createdAt: Date;
}): BidReviewAdviceReport {
  return {
    id: String(row.id),
    periodStart: toIso(row.periodStart),
    periodEnd: toIso(row.periodEnd),
    successCount: row.successCount,
    failedCount: row.failedCount,
    exceptionCount: row.exceptionCount,
    feedbackCount: row.feedbackCount,
    content: row.content,
    source: row.source === "AI" ? "AI" : "RULE",
    model: row.model,
    generatedByName: row.generatedByName,
    createdAt: toIso(row.createdAt),
  };
}

export async function getLatestBidReviewAdvice(input: {
  actorId?: unknown;
} = {}): Promise<ActionResult<BidReviewAdviceReport | null>> {
  try {
    const actor = await resolveActor(input.actorId);
    if (actor.role === "BIDDER") {
      return {
        ok: false,
        code: "FORBIDDEN",
        error: "普通业务员不可查看 AI 复盘建议",
      };
    }
    const row = await prisma.bidReviewAdvice.findFirst({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return { ok: true, data: row ? mapReport(row) : null };
  } catch (error) {
    console.error("[getLatestBidReviewAdvice] 读取复盘建议失败", error);
    return { ok: false, error: "复盘建议加载失败，请稍后重试" };
  }
}

export async function generateBidReviewAdvice(input: {
  actorId?: unknown;
} = {}): Promise<ActionResult<BidReviewAdviceReport>> {
  try {
    const actor = await resolveActor(input.actorId);
    if (actor.role === "BIDDER") {
      return {
        ok: false,
        code: "FORBIDDEN",
        error: "普通业务员不可生成 AI 复盘建议",
      };
    }
    const periodEnd = new Date();
    const periodStart = new Date(
      periodEnd.getTime() - WINDOW_DAYS * 86_400_000,
    );

    const rows = await prisma.opportunity.findMany({
      where: {
        review: {
          is: {
            updatedAt: { gte: periodStart, lte: periodEnd },
          },
        },
      },
      orderBy: [{ id: "desc" }],
      take: MAX_CASES,
      select: {
        id: true,
        title: true,
        source: true,
        purchaser: true,
        regionCode: true,
        categoryCode: true,
        budgetAmount: true,
        bidDeadline: true,
        publishAt: true,
        depositRequired: true,
        caRequired: true,
        bidResult: true,
        bidPrice: true,
        costJson: true,
        parsedJson: true,
        selectedQuoteId: true,
        quotes: {
          select: {
            id: true,
            isSelected: true,
            status: true,
            supplier: {
              select: {
                name: true,
                supplierType: true,
                province: true,
                city: true,
              },
            },
          },
        },
        review: {
          select: {
            outcome: true,
            summary: true,
            updatedAt: true,
          },
        },
      },
    });

    let exceptionCount = 0;
    let feedbackCount = 0;
    const cases: ReviewCaseCard[] = [];
    const categoryNameMap = await loadCategoryNameMap();

    for (const row of rows) {
      const review = row.review;
      if (!review) continue;
      if (review.outcome === "EXCEPTION") {
        exceptionCount += 1;
        continue;
      }
      if (review.outcome !== "SUCCESS" && review.outcome !== "FAILED") continue;

      const parsed = readParsed(row.parsedJson);
      const cost = readCostJson(row.costJson);
      const budgetAmount = decimalToNumber(row.budgetAmount);
      const bidPrice = decimalToNumber(row.bidPrice);
      const selectedQuote =
        row.quotes.find((quote) => quote.id === row.selectedQuoteId) ??
        row.quotes.find((quote) => quote.isSelected);
      const feedback = (review.summary ?? "").trim();
      if (feedback) feedbackCount += 1;

      const deadline = row.bidDeadline?.getTime() ?? null;
      const publish = row.publishAt?.getTime() ?? null;
      const daysBeforeDeadline =
        deadline !== null && publish !== null
          ? Math.round((deadline - publish) / 86_400_000)
          : null;

      cases.push({
        id: String(row.id),
        outcome: review.outcome,
        title: truncateText(row.title, 60),
        source: noticeSourceName(row.source),
        region: regionName(row.regionCode),
        category:
          (row.categoryCode ? categoryNameMap.get(row.categoryCode) : null) ??
          parsed?.fields.product ??
          null,
        purchaser: row.purchaser ? truncateText(row.purchaser, 40) : null,
        budgetAmount,
        bidPrice,
        bidToBudgetPercent:
          budgetAmount && budgetAmount > 0 && bidPrice !== null
            ? round1((bidPrice / budgetAmount) * 100)
            : null,
        targetMarginPercent: cost
          ? round1(cost.targetMargin * 100)
          : null,
        depositRequired: row.depositRequired,
        caRequired: row.caRequired,
        classification: parsed?.classification ?? null,
        daysBeforeDeadline,
        quoteCount: row.quotes.length,
        validQuoteCount: row.quotes.filter((quote) =>
          ["RECEIVED", "NORMALIZED"].includes(quote.status),
        ).length,
        selectedSupplier: selectedQuote?.supplier.name ?? null,
        supplierType: selectedQuote
          ? SUPPLIER_TYPE_LABELS[selectedQuote.supplier.supplierType] ??
            selectedQuote.supplier.supplierType
          : null,
        supplierLocation: selectedQuote
          ? [selectedQuote.supplier.province, selectedQuote.supplier.city]
              .filter(Boolean)
              .join(" ") || null
          : null,
        bidResult: row.bidResult,
        feedback: feedback ? truncateText(feedback, MAX_FEEDBACK_CHARS) : null,
      });
    }

    const successCount = cases.filter((item) => item.outcome === "SUCCESS").length;
    const failedCount = cases.length - successCount;
    if (cases.length === 0) {
      return {
        ok: false,
        code: "NO_DATA",
        error: "最近 2 周暂无已复盘的成功或失败案例，无法生成建议",
      };
    }

    const stats = buildStats(cases, feedbackCount);
    const successFeedback = cases
      .filter((item) => item.outcome === "SUCCESS" && item.feedback)
      .slice(0, 15)
      .map((item) => `成功：${truncateText(item.feedback, 260)}`);
    const failedFeedback = cases
      .filter((item) => item.outcome === "FAILED" && item.feedback)
      .slice(0, 15)
      .map((item) => `失败：${truncateText(item.feedback, 260)}`);
    const feedbackSamples = [...successFeedback, ...failedFeedback];
    const periodStartIso = periodStart.toISOString();
    const periodEndIso = periodEnd.toISOString();

    const batchResult = await batchAnalyze(cases, periodStartIso, periodEndIso);
    const batches = Math.ceil(cases.length / BATCH_SIZE);
    const counts = {
      success: successCount,
      failed: failedCount,
      exception: exceptionCount,
      feedback: feedbackCount,
    };

    const aiResult = await callFinalAdvice({
      periodStart: periodStartIso,
      periodEnd: periodEndIso,
      counts: {
        ...counts,
        batches,
        failedBatches: batchResult.failedBatches,
      },
      stats,
      findings: batchResult.findings,
      feedbackSamples,
    });

    const content = aiResult
      ? aiResult.content
      : buildFallbackAdvice(counts, stats, feedbackSamples);
    const source = aiResult ? "AI" : "RULE";
    const model = aiResult?.model ?? null;

    const saved = await prisma.bidReviewAdvice.create({
      data: {
        periodStart,
        periodEnd,
        successCount,
        failedCount,
        exceptionCount,
        feedbackCount,
        content,
        source,
        model,
        generatedBy: actor.id,
        generatedByName: actor.name,
      },
    });

    await writeLog({
      userId: actor.id,
      userName: actor.name,
      action: "bid.review.advice",
      bizType: "OPPORTUNITY",
      bizId: null,
      summary: `生成成交复盘 AI 建议：成功 ${successCount} 条 / 失败 ${failedCount} 条`,
      after: {
        adviceId: saved.id,
        periodStart: periodStartIso,
        periodEnd: periodEndIso,
        successCount,
        failedCount,
        exceptionCount,
        feedbackCount,
        source,
        model,
      },
    });

    return { ok: true, data: mapReport(saved) };
  } catch (error) {
    console.error("[generateBidReviewAdvice] 生成复盘建议失败", error);
    return { ok: false, error: "生成复盘建议失败，请稍后重试" };
  }
}
