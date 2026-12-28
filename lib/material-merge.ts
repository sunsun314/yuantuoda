/**
 * 多文件 / 多表格物料明细合并去重。
 *
 * 输入为已清洗标准化的 MaterialTable 列表，输出一张合并后的标准表：
 * - 附件表优先，爬虫网页兜底表最后补充；
 * - 按「名称 + 规格型号 + 单位」去重，避免同名不同规格被误合并；
 * - 重复行保留主表记录，补齐空的验收方式/备注；
 * - 数量等信息冲突时不静默覆盖，写入 warnings。
 */
import { standardizeMaterialTable } from "./material-standard";
import type { MaterialTable, MaterialTableItem } from "./types";

const WEB_FALLBACK_SOURCE_FILES = new Set([
  "大企汇网页采购清单",
  "铁建云链详情页明细",
  "鲁班网标的明细",
]);

function normalizeKey(value: string): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/[，,。.;；、]/g, "")
    .toLowerCase();
}

function cell(value: unknown): string {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isWebFallback(
  table: MaterialTable,
  webTableId?: string | null,
): boolean {
  return (
    (webTableId && table.id === webTableId) ||
    WEB_FALLBACK_SOURCE_FILES.has(table.sourceFile) ||
    table.id.startsWith("crawler:")
  );
}

function productItems(table: MaterialTable): MaterialTableItem[] {
  const standardized = standardizeMaterialTable(table);
  return (standardized.items ?? []).filter(
    (item) => item.name.trim().length > 0 || item.detail.trim().length > 0,
  );
}

function primaryKey(item: MaterialTableItem): string {
  return [
    normalizeKey(item.name),
    normalizeKey(item.detail),
    normalizeKey(item.unit),
  ].join("||");
}

function identityKey(item: MaterialTableItem): string {
  return [normalizeKey(item.name), normalizeKey(item.detail)].join("||");
}

export interface MergeMaterialTablesResult {
  table: MaterialTable;
  warnings: string[];
  conflicts: string[];
  mergedTableCount: number;
  duplicateRowCount: number;
}

export function mergeMaterialTables(
  tables: MaterialTable[],
  options: { webTableId?: string | null } = {},
): MergeMaterialTablesResult | null {
  if (tables.length === 0) return null;

  const candidatesWithItems = tables
    .map((table, index) => ({
      table,
      index,
      items: productItems(table),
      standardized: standardizeMaterialTable(table),
    }))
    .filter((entry) => entry.items.length > 0);

  if (candidatesWithItems.length === 0) return null;

  // 附件优先、高评分优先、网页兜底放最后
  const sorted = [...candidatesWithItems].sort((a, b) => {
    const aWeb = isWebFallback(a.table, options.webTableId) ? 1 : 0;
    const bWeb = isWebFallback(b.table, options.webTableId) ? 1 : 0;
    if (aWeb !== bWeb) return aWeb - bWeb;
    if (b.table.score !== a.table.score) return b.table.score - a.table.score;
    return a.index - b.index;
  });

  const primary = sorted[0]!.standardized;
  if (sorted.length === 1) {
    return {
      table: primary,
      warnings: [],
      conflicts: [],
      mergedTableCount: 1,
      duplicateRowCount: 0,
    };
  }

  const mergedItems: MaterialTableItem[] = [];
  const seenPrimary = new Map<string, number>();
  const seenIdentity = new Map<string, number[]>();
  const originByIndex = new Map<number, string>();
  const conflicts: string[] = [];
  let duplicateRowCount = 0;

  for (const entry of sorted) {
    const sourceLabel = entry.table.sourceFile || entry.table.id;
    for (const item of entry.items) {
      const key = primaryKey(item);
      if (!key.replace(/\|/g, "")) continue;

      let existingIndex = seenPrimary.get(key);
      // 单位一侧为空时，允许按名称+规格合并，并补齐单位；单位都非空且不同则视为不同物料保留
      if (existingIndex === undefined) {
        const identity = identityKey(item);
        const indexes = seenIdentity.get(identity) ?? [];
        for (const candidateIndex of indexes) {
          const candidate = mergedItems[candidateIndex];
          if (!candidate) continue;
          const candidateUnit = normalizeKey(candidate.unit);
          const itemUnit = normalizeKey(item.unit);
          if (!candidateUnit || !itemUnit) {
            existingIndex = candidateIndex;
            break;
          }
        }
      }

      if (existingIndex !== undefined) {
        duplicateRowCount += 1;
        const existing = mergedItems[existingIndex]!;
        const existingOrigin = originByIndex.get(existingIndex) ?? "主表";

        if (!existing.acceptanceMethod && item.acceptanceMethod) {
          existing.acceptanceMethod = item.acceptanceMethod;
        }
        if (!existing.remark && item.remark) {
          existing.remark = item.remark;
        }
        if (!existing.unit && item.unit) {
          existing.unit = item.unit;
        }
        if (!existing.qty && item.qty) {
          existing.qty = item.qty;
        }
        // 重复行补齐单位后登记新的完整去重键，避免后续同单位重复行漏合并
        const updatedKey = primaryKey(existing);
        if (updatedKey) seenPrimary.set(updatedKey, existingIndex);
        if (
          existing.qty &&
          item.qty &&
          cell(existing.qty) !== cell(item.qty) &&
          cell(existing.qty) !== "0" &&
          cell(item.qty) !== "0"
        ) {
          conflicts.push(
            `重复物料「${existing.name || existing.detail}」数量不一致：${existingOrigin}=${existing.qty}，${sourceLabel}=${item.qty}，已保留主表记录`,
          );
        }
        continue;
      }

      const nextIndex = mergedItems.length;
      mergedItems.push({
        ...item,
        groupId: "",
        groupName: "",
        lineNo: String(nextIndex + 1),
      });
      originByIndex.set(nextIndex, sourceLabel);
      seenPrimary.set(key, nextIndex);
      const identity = identityKey(item);
      const identityIndexes = seenIdentity.get(identity) ?? [];
      identityIndexes.push(nextIndex);
      seenIdentity.set(identity, identityIndexes);
    }
  }

  if (mergedItems.length === 0) {
    return {
      table: primary,
      warnings: [],
      conflicts,
      mergedTableCount: sorted.length,
      duplicateRowCount,
    };
  }

  const merged = standardizeMaterialTable({
    ...primary,
    id: primary.id,
    items: mergedItems,
    columns: [...primary.columns],
    rows: [],
    summaryRow:
      primary.summaryRow ??
      sorted.find((entry) => entry.standardized.summaryRow)?.standardized
        .summaryRow ??
      null,
    acceptanceMethod:
      primary.acceptanceMethod ??
      sorted.find((entry) => entry.standardized.acceptanceMethod)?.standardized
        .acceptanceMethod ??
      null,
    groups: undefined,
    groupsSource: null,
    groupsSavedAt: null,
    groupsModel: null,
  });

  const warnings: string[] = [];
  if (duplicateRowCount > 0) {
    warnings.push(
      `已合并 ${sorted.length} 张物料表，去重 ${duplicateRowCount} 行重复物料`,
    );
  } else if (sorted.length > 1) {
    warnings.push(`已合并 ${sorted.length} 张物料表`);
  }

  return {
    table: merged,
    warnings,
    conflicts,
    mergedTableCount: sorted.length,
    duplicateRowCount,
  };
}

/** 兼容旧调用：大企汇多表合并（网页兜底最后）。 */
export function mergeDaqihuiMaterialTables(
  tables: MaterialTable[],
  webTableId?: string | null,
): MaterialTable | null {
  return mergeMaterialTables(tables, { webTableId })?.table ?? null;
}
