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
  SupplierRecommendGroup,
} from "./ai/prompts/supplier-recommend";
import type { SupplierSourcingItem } from "./supplier-sourcing";

const MAX_ITEMS = 10;
const OPTIONS_PER_GROUP = 15;

export interface SupplierRecommendItem {
  supplierId: string;
  name: string;
  rank: number;
  reason: string;
  risk: string | null;
}

export interface SupplierGroupOption {
  supplierId: string;
  name: string;
  ruleScore: number;
}

/** 一个物料组对应一家推荐供应商，并附带可点选的备选。 */
export interface SupplierGroupAssignment {
  groupId: string;
  groupName: string;
  rowCount: number;
  supplierId: string;
  name: string;
  reason: string;
  risk: string | null;
  ruleScore: number | null;
  options: SupplierGroupOption[];
}

export interface SupplierRecommendation {
  opportunityId: string;
  /** 第一阶段货品来源；旧数据可能没有 */
  sourcing?: SupplierSourcingItem[];
  /** 按物料组指定的供应商；旧数据可能没有 */
  groupAssignments?: SupplierGroupAssignment[];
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

function poolForGroup(
  group: SupplierRecommendGroup,
  candidates: SupplierRecommendCandidate[],
): SupplierRecommendCandidate[] {
  const matched = candidates.filter((candidate) =>
    candidate.matchedGroupIds?.includes(group.groupId),
  );
  const matchedIds = new Set(matched.map((candidate) => candidate.supplierId));
  const rest = candidates.filter((candidate) => !matchedIds.has(candidate.supplierId));
  // 品类更贴近的排在前面，其余候选补足，保证每组有多家可选。
  return [...matched, ...rest];
}

function toOption(candidate: SupplierRecommendCandidate): SupplierGroupOption {
  return {
    supplierId: candidate.supplierId,
    name: candidate.name,
    ruleScore: candidate.ruleScore,
  };
}

function assignmentFromCandidate(
  group: SupplierRecommendGroup,
  candidate: SupplierRecommendCandidate,
  options: SupplierGroupOption[],
  reason?: string,
  risk?: string | null,
): SupplierGroupAssignment {
  return {
    groupId: group.groupId,
    groupName: group.name,
    rowCount: group.rowCount,
    supplierId: candidate.supplierId,
    name: candidate.name,
    reason: reason || flagReason(candidate),
    risk: risk === undefined ? riskOf(candidate) : risk,
    ruleScore: candidate.ruleScore,
    options,
  };
}

function itemsFromAssignments(
  assignments: SupplierGroupAssignment[],
): SupplierRecommendItem[] {
  const seen = new Set<string>();
  const items: SupplierRecommendItem[] = [];
  for (const assignment of assignments) {
    if (seen.has(assignment.supplierId)) continue;
    seen.add(assignment.supplierId);
    items.push({
      supplierId: assignment.supplierId,
      name: assignment.name,
      rank: items.length + 1,
      reason: `${assignment.groupName}：${assignment.reason}`,
      risk: assignment.risk,
    });
  }
  return items;
}

export function assignSuppliersToGroups(
  groups: SupplierRecommendGroup[],
  candidates: SupplierRecommendCandidate[],
  chosen: Map<string, { supplierId: string; reason?: string; risk?: string | null }> = new Map(),
): SupplierGroupAssignment[] {
  return buildGroupAssignments(groups, candidates, chosen);
}

function buildGroupAssignments(
  groups: SupplierRecommendGroup[],
  candidates: SupplierRecommendCandidate[],
  chosen: Map<string, { supplierId: string; reason?: string; risk?: string | null }>,
): SupplierGroupAssignment[] {
  return groups.flatMap((group) => {
    const pool = poolForGroup(group, candidates);
    if (pool.length === 0) return [];
    const options = pool.slice(0, OPTIONS_PER_GROUP).map(toOption);
    const pick = chosen.get(group.groupId);
    const candidate =
      (pick && pool.find((item) => item.supplierId === pick.supplierId)) ||
      (pick && candidates.find((item) => item.supplierId === pick.supplierId)) ||
      pool[0];
    if (!candidate) return [];
    if (!options.some((option) => option.supplierId === candidate.supplierId)) {
      options.unshift(toOption(candidate));
    }
    return [
      assignmentFromCandidate(
        group,
        candidate,
        options.slice(0, OPTIONS_PER_GROUP),
        pick?.reason,
        pick?.risk,
      ),
    ];
  });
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

  const groups = ctx.groups ?? [];
  const rawAssignments = Array.isArray(root.assignments) ? root.assignments : [];
  const chosen = new Map<
    string,
    { supplierId: string; reason?: string; risk?: string | null }
  >();
  for (const raw of rawAssignments) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const groupId = text(row.groupId);
    const supplierId = text(row.supplierId);
    if (!groupId || !byId.has(supplierId) || chosen.has(groupId)) continue;
    chosen.set(groupId, {
      supplierId,
      reason: text(row.reason) || undefined,
      risk: nullText(row.risk),
    });
  }

  const groupAssignments =
    groups.length > 0
      ? buildGroupAssignments(groups, ctx.candidates, chosen)
      : [];

  if (items.length === 0 && groupAssignments.length === 0) return null;

  const assignedItems =
    groupAssignments.length > 0 ? itemsFromAssignments(groupAssignments) : items;

  return {
    opportunityId,
    sourcing: ctx.sourcing,
    groupAssignments,
    summary:
      text(root.summary) ||
      (groupAssignments.length > 0
        ? `已为 ${groupAssignments.length} 个物料组各推荐 1 家供应商。`
        : `从 ${ctx.candidates.length} 家候选中推荐 ${assignedItems.length} 家优先询价。`),
    items: assignedItems,
    source: "AI",
    model,
    promptVersion,
    generatedAt,
    note: null,
  };
}

/** 模型不可用时的规则兜底：每个物料组取规则分最高的一家。 */
export function buildFallbackSupplierRecommendation(
  ctx: SupplierRecommendContext,
  opportunityId: string,
  note: string,
  generatedAt = new Date().toISOString(),
): SupplierRecommendation {
  const groups = ctx.groups ?? [];
  const groupAssignments =
    groups.length > 0
      ? buildGroupAssignments(groups, ctx.candidates, new Map())
      : [];
  const items =
    groupAssignments.length > 0
      ? itemsFromAssignments(groupAssignments)
      : ctx.candidates.slice(0, MAX_ITEMS).map((candidate, index) => ({
          supplierId: candidate.supplierId,
          name: candidate.name,
          rank: index + 1,
          reason: flagReason(candidate),
          risk: riskOf(candidate),
        }));

  return {
    opportunityId,
    sourcing: ctx.sourcing,
    groupAssignments,
    summary:
      groupAssignments.length > 0
        ? `按规则评分为 ${groupAssignments.length} 个物料组各推荐 1 家供应商。`
        : `按规则评分从 ${ctx.candidates.length} 家候选中推荐 ${items.length} 家优先询价。`,
    items,
    source: "RULE",
    model: "rule:supplier-match",
    promptVersion: "",
    generatedAt,
    note,
  };
}
