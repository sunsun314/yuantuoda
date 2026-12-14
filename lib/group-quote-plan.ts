/**
 * 按物料组的供应商组合方案。
 * 价格由服务端根据报价行计算，模型只负责挑选组合并说明理由。
 */
import { parseJson } from "./json";
import {
  costFromSelections,
  type GroupQuoteSelection,
  type InquiryGroupSnapshot,
  type SelectionQuoteInput,
} from "./group-quote";

export interface GroupPlanOption {
  quoteId: string;
  supplierId: string;
  supplierName: string;
  amount: number;
  leadDays: number | null;
  credentialExpired: boolean;
}

export interface GroupPlanGroup {
  groupId: string;
  groupName: string;
  options: GroupPlanOption[];
}

export interface GroupPlanPick {
  groupId: string;
  quoteId: string;
  supplierName: string;
  amount: number;
}

export interface GroupQuotePlan {
  id: string;
  title: string;
  reason: string;
  risk: string | null;
  landedCost: number;
  picks: GroupPlanPick[];
}

export interface GroupQuotePlanSet {
  kind: "GROUP_PLANS";
  opportunityId: string;
  summary: string;
  source: "AI" | "RULE";
  model: string | null;
  generatedAt: string;
  groups: GroupPlanGroup[];
  plans: GroupQuotePlan[];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function signature(picks: Array<{ groupId: string; quoteId: string }>): string {
  return [...picks]
    .sort((a, b) => a.groupId.localeCompare(b.groupId))
    .map((pick) => `${pick.groupId}:${pick.quoteId}`)
    .join("|");
}

function cheapest(options: GroupPlanOption[], allowExpired = true): GroupPlanOption | null {
  const pool = allowExpired ? options : options.filter((item) => !item.credentialExpired);
  const source = pool.length > 0 ? pool : options;
  return [...source].sort((a, b) => a.amount - b.amount || a.supplierName.localeCompare(b.supplierName))[0] ?? null;
}

export function landedCostOfPicks(
  groups: InquiryGroupSnapshot[],
  picks: Array<{ groupId: string; quoteId: string }>,
  quotes: SelectionQuoteInput[],
): { landedCost: number; selections: GroupQuoteSelection[] } | null {
  const selections: GroupQuoteSelection[] = [];
  for (const group of groups) {
    const pick = picks.find((item) => item.groupId === group.groupId);
    if (!pick) return null;
    const quote = quotes.find((item) => item.id === pick.quoteId);
    if (!quote) return null;
    const amount = round2(
      quote.items
        .filter((item) => item.groupId === group.groupId)
        .reduce((sum, item) => sum + item.amount, 0),
    );
    if (amount <= 0) return null;
    selections.push({
      groupId: group.groupId,
      groupName: group.groupName,
      quoteId: quote.id,
      supplierId: quote.supplierId,
      supplierName: quote.supplierName,
      amount,
    });
  }
  const cost = costFromSelections(groups, selections, quotes);
  if (!cost) return null;
  return { landedCost: cost.landedCost, selections };
}

function toPlan(
  id: string,
  title: string,
  reason: string,
  risk: string | null,
  groups: InquiryGroupSnapshot[],
  chosen: GroupPlanOption[],
  quotes: SelectionQuoteInput[],
): GroupQuotePlan | null {
  const priced = landedCostOfPicks(
    groups,
    chosen.map((item, index) => ({
      groupId: groups[index]?.groupId ?? "",
      quoteId: item.quoteId,
    })),
    quotes,
  );
  if (!priced) return null;
  return {
    id,
    title,
    reason,
    risk,
    landedCost: priced.landedCost,
    picks: priced.selections.map((item) => ({
      groupId: item.groupId,
      quoteId: item.quoteId,
      supplierName: item.supplierName,
      amount: item.amount,
    })),
  };
}

/** 规则兜底：最低价、尽量同一家、避开过期资质。相同组合只保留一条。 */
export function buildRuleGroupPlans(
  groups: InquiryGroupSnapshot[],
  planGroups: GroupPlanGroup[],
  quotes: SelectionQuoteInput[],
): GroupQuotePlan[] {
  const byId = new Map(planGroups.map((group) => [group.groupId, group]));
  const plans: GroupQuotePlan[] = [];
  const seen = new Set<string>();
  const push = (plan: GroupQuotePlan | null) => {
    if (!plan) return;
    const key = signature(plan.picks);
    if (seen.has(key)) return;
    seen.add(key);
    plans.push({ ...plan, id: `rule-${plans.length + 1}` });
  };

  const lowest = groups.map((group) => cheapest(byId.get(group.groupId)?.options ?? []));
  if (lowest.every((item): item is GroupPlanOption => item !== null)) {
    push(
      toPlan(
        "lowest",
        "各组最低价",
        "每个物料组都选当前已录入报价里金额最低的供应商，组合落地成本最低。",
        "最低价供应商不一定覆盖交期和资质，采用前需要再确认供货能力。",
        groups,
        lowest,
        quotes,
      ),
    );
  }

  const supplierIds = new Set(
    planGroups.flatMap((group) => group.options.map((option) => option.supplierId)),
  );
  let bestSingle: { options: GroupPlanOption[]; total: number } | null = null;
  for (const supplierId of supplierIds) {
    const chosen: GroupPlanOption[] = [];
    let covered = 0;
    let total = 0;
    for (const group of groups) {
      const own = (byId.get(group.groupId)?.options ?? []).filter(
        (option) => option.supplierId === supplierId,
      );
      const pick = cheapest(own) ?? cheapest(byId.get(group.groupId)?.options ?? []);
      if (!pick) {
        covered = -1;
        break;
      }
      if (pick.supplierId === supplierId) covered += 1;
      total += pick.amount;
      chosen.push(pick);
    }
    if (covered <= 0) continue;
    const score = covered * 1_000_000 - total;
    if (!bestSingle || score > bestSingle.total) {
      bestSingle = { options: chosen, total: score };
    }
  }
  if (bestSingle) {
    const names = [...new Set(bestSingle.options.map((item) => item.supplierName))];
    push(
      toPlan(
        "single",
        names.length === 1 ? "同一家供应商" : "尽量集中供应商",
        names.length === 1
          ? `${names[0]} 能报全部物料组，减少分供和协调。`
          : `优先让同一家供应商多覆盖几个物料组，没报的组再补最低价。`,
        names.length === 1 ? null : "仍有物料组需要另一家供应商配合交货。",
        groups,
        bestSingle.options,
        quotes,
      ),
    );
  }

  const safe = groups.map((group) =>
    cheapest(byId.get(group.groupId)?.options ?? [], false),
  );
  if (safe.every((item): item is GroupPlanOption => item !== null)) {
    push(
      toPlan(
        "safe",
        "避开过期资质",
        "每个物料组优先选资质未过期、且本组金额较低的供应商。",
        null,
        groups,
        safe,
        quotes,
      ),
    );
  }

  return plans;
}

export function normalizeGroupPlans(
  value: unknown,
  groups: InquiryGroupSnapshot[],
  planGroups: GroupPlanGroup[],
  quotes: SelectionQuoteInput[],
  model: string,
  opportunityId: string,
  generatedAt: string,
): GroupQuotePlanSet | null {
  if (!value || typeof value !== "object") return null;
  const root = value as Record<string, unknown>;
  const rawPlans = Array.isArray(root.plans) ? root.plans : [];
  const optionByGroup = new Map(
    planGroups.map((group) => [
      group.groupId,
      new Map(group.options.map((option) => [option.quoteId, option])),
    ]),
  );
  const plans: GroupQuotePlan[] = [];
  const seen = new Set<string>();
  for (const raw of rawPlans) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const picksRaw = Array.isArray(row.picks) ? row.picks : [];
    const chosen: Array<{ groupId: string; quoteId: string }> = [];
    let valid = true;
    for (const group of groups) {
      const pick = picksRaw.find(
        (item) =>
          item &&
          typeof item === "object" &&
          (item as Record<string, unknown>).groupId === group.groupId,
      ) as Record<string, unknown> | undefined;
      const quoteId = typeof pick?.quoteId === "string" ? pick.quoteId : "";
      if (!optionByGroup.get(group.groupId)?.has(quoteId)) {
        valid = false;
        break;
      }
      chosen.push({ groupId: group.groupId, quoteId });
    }
    if (!valid || chosen.length !== groups.length) continue;
    const key = signature(chosen);
    if (seen.has(key)) continue;
    const priced = landedCostOfPicks(groups, chosen, quotes);
    if (!priced) continue;
    seen.add(key);
    const title = typeof row.title === "string" && row.title.trim() ? row.title.trim() : `方案 ${plans.length + 1}`;
    const reason =
      typeof row.reason === "string" && row.reason.trim()
        ? row.reason.trim()
        : "综合本组报价后给出的组合。";
    const risk =
      typeof row.risk === "string" && row.risk.trim() ? row.risk.trim() : null;
    plans.push({
      id: `ai-${plans.length + 1}`,
      title,
      reason,
      risk,
      landedCost: priced.landedCost,
      picks: priced.selections.map((item) => ({
        groupId: item.groupId,
        quoteId: item.quoteId,
        supplierName: item.supplierName,
        amount: item.amount,
      })),
    });
    if (plans.length >= 4) break;
  }
  if (plans.length === 0) return null;
  const summary =
    typeof root.summary === "string" && root.summary.trim()
      ? root.summary.trim()
      : `已给出 ${plans.length} 套供应商组合，可直接采用，也可以按组改选。`;
  return {
    kind: "GROUP_PLANS",
    opportunityId,
    summary,
    source: "AI",
    model,
    generatedAt,
    groups: planGroups,
    plans,
  };
}

export function rulePlanSet(
  groups: InquiryGroupSnapshot[],
  planGroups: GroupPlanGroup[],
  quotes: SelectionQuoteInput[],
  opportunityId: string,
  generatedAt: string,
): GroupQuotePlanSet {
  const plans = buildRuleGroupPlans(groups, planGroups, quotes);
  return {
    kind: "GROUP_PLANS",
    opportunityId,
    summary:
      plans.length > 0
        ? `按已录入报价整理了 ${plans.length} 套组合。模型不可用时使用规则方案，仍可以按组自行调整。`
        : "还没有足够的分组报价来生成组合。",
    source: "RULE",
    model: null,
    generatedAt,
    groups: planGroups,
    plans,
  };
}

export function readGroupQuotePlans(
  raw: string | null | undefined,
  opportunityId: string,
): GroupQuotePlanSet | null {
  const value = parseJson<Partial<GroupQuotePlanSet> | null>(raw, null);
  if (!value || value.kind !== "GROUP_PLANS" || !Array.isArray(value.plans)) return null;
  if (value.opportunityId && value.opportunityId !== opportunityId) return null;
  const groups = Array.isArray(value.groups) ? value.groups : [];
  const plans = value.plans.filter(
    (plan) =>
      plan &&
      typeof plan === "object" &&
      typeof plan.id === "string" &&
      typeof plan.title === "string" &&
      Array.isArray(plan.picks),
  );
  return {
    kind: "GROUP_PLANS",
    opportunityId,
    summary: typeof value.summary === "string" ? value.summary : "",
    source: value.source === "AI" ? "AI" : "RULE",
    model: typeof value.model === "string" ? value.model : null,
    generatedAt: typeof value.generatedAt === "string" ? value.generatedAt : "",
    groups: groups as GroupPlanGroup[],
    plans: plans as GroupQuotePlan[],
  };
}
