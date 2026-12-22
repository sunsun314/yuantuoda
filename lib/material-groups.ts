/**
 * 产品明细分组：归一化、规则预分组、行→组映射。
 * AI 调用见 lib/extract/group-material.ts。
 */
import type { MaterialGroup, MaterialGroupsSource, MaterialTable } from "./types";

const MAX_GROUPS = 12;

function cleanLabel(value: string): string {
  return value.replace(/\s+/g, "");
}

function cellText(value: string | undefined): string {
  return (value ?? "").replace(/\r?\n/g, " ").trim();
}

export function materialNameColumnIndex(columns: string[]): number {
  const patterns = [/物资名称/, /物料名称/, /产品名称/, /品名/, /名称/];
  for (const pattern of patterns) {
    const index = columns.findIndex((column) => pattern.test(cleanLabel(column)));
    if (index >= 0) return index;
  }
  return columns.length > 0 ? 0 : -1;
}

export function normalizeMaterialGroups(
  value: unknown,
  rowCount: number,
): MaterialGroup[] {
  if (!Array.isArray(value) || rowCount <= 0) return [];
  const used = new Set<number>();
  const groups: MaterialGroup[] = [];

  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const name =
      typeof row.name === "string"
        ? row.name.trim()
        : typeof row.title === "string"
          ? row.title.trim()
          : "";
    if (!name) continue;

    const indexes = Array.isArray(row.rowIndexes)
      ? row.rowIndexes
      : Array.isArray(row.rows)
        ? row.rows
        : [];
    const rowIndexes = indexes
      .map((item) => Number(item))
      .filter(
        (index) =>
          Number.isInteger(index) &&
          index >= 0 &&
          index < rowCount &&
          !used.has(index),
      )
      .sort((a, b) => a - b);
    if (rowIndexes.length === 0) continue;

    for (const index of rowIndexes) used.add(index);
    groups.push({
      id:
        typeof row.id === "string" && row.id.trim()
          ? row.id.trim()
          : `g${groups.length + 1}`,
      name,
      rowIndexes,
    });
    if (groups.length >= MAX_GROUPS) break;
  }

  return groups;
}

export function summarizeMaterialGroups(groups: MaterialGroup[]): string {
  if (groups.length === 0) return "未分组";
  return groups
    .map((group) => `${group.name} ${group.rowIndexes.length}`)
    .join(" / ");
}

export function ungroupedRowIndexes(
  rowCount: number,
  groups: MaterialGroup[],
): number[] {
  const used = new Set(groups.flatMap((group) => group.rowIndexes));
  const result: number[] = [];
  for (let index = 0; index < rowCount; index += 1) {
    if (!used.has(index)) result.push(index);
  }
  return result;
}

export function rowGroupMap(
  groups: MaterialGroup[],
): Map<number, { group: MaterialGroup; order: number }> {
  const map = new Map<number, { group: MaterialGroup; order: number }>();
  groups.forEach((group, order) => {
    for (const index of group.rowIndexes) {
      map.set(index, { group, order });
    }
  });
  return map;
}

/** 从物料名称抽一个可聚类的短标签（规则兜底）。 */
export function materialGroupKeyFromName(name: string): string {
  const text = cellText(name)
    .replace(/[（(].*?[）)]/g, " ")
    .replace(/[\d]+(\.\d+)?/g, " ")
    .replace(/[×xX*＊]/g, " ")
    .replace(/[#＃№]/g, " ")
    .replace(/[^\u4e00-\u9fffA-Za-z]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "其他";

  const tokens = text.split(" ").filter(Boolean);
  const first = tokens[0] ?? "其他";
  if (first.length <= 8) return first;
  return first.slice(0, 6);
}

/**
 * 规则预分组：按品名关键词聚类。
 * 行很少或几乎每行一类时，合并为「全部物料」。
 */
export function ruleGroupMaterialTable(table: MaterialTable): MaterialTable {
  const rowCount = table.rows.length;
  if (rowCount === 0) {
    return {
      ...table,
      groups: [],
      groupsSource: "RULE",
      groupsSavedAt: null,
      groupsModel: null,
    };
  }

  const nameIndex = materialNameColumnIndex(table.columns);
  const buckets = new Map<string, number[]>();

  table.rows.forEach((row, index) => {
    const name = nameIndex >= 0 ? cellText(row[nameIndex]) : "";
    const key = name ? materialGroupKeyFromName(name) : "其他";
    const list = buckets.get(key) ?? [];
    list.push(index);
    buckets.set(key, list);
  });

  let groups: MaterialGroup[] = [...buckets.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "zh"))
    .slice(0, MAX_GROUPS)
    .map(([name, rowIndexes], order) => ({
      id: `g${order + 1}`,
      name,
      rowIndexes: [...rowIndexes].sort((a, b) => a - b),
    }));

  // 组数接近行数时没有拆单价值，整表一组
  if (groups.length <= 1 || groups.length >= Math.max(3, Math.ceil(rowCount * 0.7))) {
    groups = [
      {
        id: "g1",
        name: rowCount <= 3 ? "全部物料" : "主材",
        rowIndexes: table.rows.map((_, index) => index),
      },
    ];
  }

  return {
    ...table,
    groups,
    groupsSource: "RULE" as MaterialGroupsSource,
    groupsSavedAt: null,
    groupsModel: null,
  };
}

export function withMaterialGroups(
  table: MaterialTable,
  groups: MaterialGroup[],
  meta: {
    source: MaterialGroupsSource;
    savedAt?: string | null;
    model?: string | null;
  },
): MaterialTable {
  const normalized = normalizeMaterialGroups(groups, table.rows.length);
  const groupByRow = new Map<number, { id: string; name: string }>();
  for (const group of normalized) {
    for (const rowIndex of group.rowIndexes) {
      groupByRow.set(rowIndex, { id: group.id, name: group.name });
    }
  }
  const items = table.items?.map((item, index) => {
    const group = groupByRow.get(index);
    return {
      ...item,
      groupId: group?.id ?? "",
      groupName: group?.name ?? "",
    };
  });
  return {
    ...table,
    ...(items ? { items } : {}),
    groups: normalized,
    groupsSource: meta.source,
    groupsSavedAt: meta.savedAt ?? null,
    groupsModel: meta.model ?? null,
  };
}
