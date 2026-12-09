/**
 * AI 供应商推荐：结果归一化与规则兜底。
 *
 * 提示词见 lib/ai/prompts/supplier-recommend/。
 * 设计原则：
 * - 模型只能在候选供应商里排序，不能编造；
 * - 推荐结果缺失或非法时，回落到规则评分顺序；
 * - 不处理资质文件与图片，只使用结构化信号。
 */
import type {
  SupplierRecommendCandidate,
  SupplierRecommendContext,
} from "./ai/prompts/supplier-recommend";
import type { SupplierSourcingItem } from "./supplier-sourcing";

const MAX_ITEMS = 10;

export interface SupplierRecommendItem {
  supplierId: string;
  name: string;
  rank: number;
  reason: string;
  risk: string | null;
}

export interface SupplierRecommendation {
  opportunityId: string;
  /** 第一阶段货品来源；旧数据可能没有 */
  sourcing?: SupplierSourcingItem[];
  summary: string;
  items: SupplierRecommendItem[];
  source: "AI" | "RULE";
  model: string;
  promptVersion: string;
  generatedAt: string;
  /** 规则兜底时说明原因 */
  note: string | null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nullText(value: unknown): string | null {
  const valueText = text(value);
  return valueText || null;
}

function flagReason(candidate: SupplierRecommendCandidate): string {
  const reasons: string[] = [];
  if (candidate.sourcing) reasons.push(candidate.sourcing);
  if (candidate.coversDeliveryProvince) reasons.push("覆盖交付省份");
  if (candidate.categoryHit) reasons.push("品类匹配");
  if (candidate.hasDealHistory) reasons.push("有历史成交记录");
  if (candidate.rating !== null) reasons.push(`评分 ${candidate.rating.toFixed(1)}`);
  return reasons.length > 0 ? reasons.join("，") : "规则评分靠前";
}

function riskOf(candidate: SupplierRecommendCandidate): string | null {
  if (candidate.missing.length > 0) return candidate.missing.join("；");
  return null;
}

/** 把模型输出归一化为页面结构；没有可用条目时返回 null。 */
export function normalizeAiSupplierRecommendation(
  value: unknown,
  ctx: SupplierRecommendContext,
  opportunityId: string,
  model: string,
  promptVersion: string,
  generatedAt = new Date().toISOString(),
): SupplierRecommendation | null {
  if (!value || typeof value !== "object") return null;
  const root = value as Record<string, unknown>;
  const byId = new Map(ctx.candidates.map((candidate) => [candidate.supplierId, candidate]));

  const rawItems = Array.isArray(root.recommendations)
    ? root.recommendations
    : Array.isArray(root.items)
      ? root.items
      : [];

  const seen = new Set<string>();
  const items: SupplierRecommendItem[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const supplierId = text(row.supplierId);
    const candidate = byId.get(supplierId);
    if (!candidate || seen.has(supplierId)) continue;
    seen.add(supplierId);
    items.push({
      supplierId,
      name: candidate.name,
      rank: items.length + 1,
      reason: text(row.reason) || flagReason(candidate),
      risk: nullText(row.risk) ?? riskOf(candidate),
    });
    if (items.length >= MAX_ITEMS) break;
  }

  if (items.length === 0) return null;

  return {
    opportunityId,
    sourcing: ctx.sourcing,
    summary:
      text(root.summary) ||
      `从 ${ctx.candidates.length} 家候选中推荐 ${items.length} 家优先询价。`,
    items,
    source: "AI",
    model,
    promptVersion,
    generatedAt,
    note: null,
  };
}

/** 模型不可用时的规则兜底：按规则分顺序取前 10 家。 */
export function buildFallbackSupplierRecommendation(
  ctx: SupplierRecommendContext,
  opportunityId: string,
  note: string,
  generatedAt = new Date().toISOString(),
): SupplierRecommendation {
  const items = ctx.candidates.slice(0, MAX_ITEMS).map((candidate, index) => ({
    supplierId: candidate.supplierId,
    name: candidate.name,
    rank: index + 1,
    reason: flagReason(candidate),
    risk: riskOf(candidate),
  }));

  return {
    opportunityId,
    sourcing: ctx.sourcing,
    summary: `按规则评分从 ${ctx.candidates.length} 家候选中推荐 ${items.length} 家优先询价。`,
    items,
    source: "RULE",
    model: "rule:supplier-match",
    promptVersion: "",
    generatedAt,
    note,
  };
}
