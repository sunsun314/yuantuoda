/**
 * 招标附件表格：读取与类型归一化（纯函数，服务端/客户端都可引用）。
 */
import { parseJson } from "./json";
import { normalizeMaterialGroups } from "./material-groups";
import { standardizeMaterialTable } from "./material-standard";
import type {
  MaterialExtraction,
  MaterialGroupsSource,
  MaterialTable,
} from "./types";

function readGroupsSource(value: unknown): MaterialGroupsSource | null {
  if (value === "AI" || value === "RULE" || value === "USER") return value;
  return null;
}

export function readMaterialTable(
  raw: string | null | undefined,
): MaterialTable | null {
  const value = parseJson<Partial<MaterialTable> | null>(raw, null);
  const hasColumns = Array.isArray(value?.columns) && (value.columns?.length ?? 0) > 0;
  const hasRows = Array.isArray(value?.rows);
  const hasItems = Array.isArray(value?.items) && (value.items?.length ?? 0) > 0;
  if (!value || (!hasItems && !(hasColumns && hasRows))) {
    return null;
  }
  const rows = Array.isArray(value.rows)
    ? value.rows.map((row) =>
        Array.isArray(row) ? row.map((item) => String(item ?? "")) : [],
      )
    : [];
  const rowCount = hasItems ? value.items!.length : rows.length;
  const groups = normalizeMaterialGroups(value.groups, rowCount);
  const base = {
    id:
      typeof value.id === "string"
        ? value.id
        : `${value.sourceFile ?? "附件"}#${value.tableIndex ?? 0}`,
    items: hasItems ? value.items : undefined,
    tableIndex: Number(value.tableIndex ?? 0) || 0,
    page:
      value.page === null || value.page === undefined
        ? null
        : Number(value.page) || null,
    score: Number(value.score ?? 0) || 0,
    columns: Array.isArray(value.columns) ? value.columns.map((item) => String(item)) : [],
    rows,
    summaryRow: Array.isArray(value.summaryRow)
      ? value.summaryRow.map((item) => String(item ?? ""))
      : null,
    sourceFile:
      typeof value.sourceFile === "string" ? value.sourceFile : "招标附件",
    extractedAt:
      typeof value.extractedAt === "string"
        ? value.extractedAt
        : new Date().toISOString(),
    acceptanceMethod:
      typeof value.acceptanceMethod === "string" && value.acceptanceMethod.trim()
        ? value.acceptanceMethod.trim().slice(0, 500)
        : null,
    groups: groups.length > 0 ? groups : undefined,
    groupsSource: readGroupsSource(value.groupsSource),
    groupsSavedAt:
      typeof value.groupsSavedAt === "string" ? value.groupsSavedAt : null,
    groupsModel:
      typeof value.groupsModel === "string" ? value.groupsModel : null,
  };
  return standardizeMaterialTable(base as never);
}


export function readMaterialExtraction(
  raw: string | null | undefined,
): MaterialExtraction | null {
  const value = parseJson<Partial<MaterialExtraction> | null>(raw, null);
  if (!value || !Array.isArray(value.tables)) return null;
  const tables = value.tables
    .map((item) => readMaterialTable(JSON.stringify(item)))
    .filter((item): item is MaterialTable => Boolean(item));
  return {
    sourceType: value.sourceType ?? "mixed",
    files: Array.isArray(value.files) ? value.files : [],
    tables,
    selectedTableId:
      typeof value.selectedTableId === "string" ? value.selectedTableId : null,
    warnings: Array.isArray(value.warnings) ? value.warnings.map(String) : [],
    extractedAt:
      typeof value.extractedAt === "string"
        ? value.extractedAt
        : new Date().toISOString(),
    reconciledAt:
      typeof value.reconciledAt === "string" ? value.reconciledAt : null,
    reconcileModel:
      typeof value.reconcileModel === "string" ? value.reconcileModel : null,
    reconcileConfidence:
      typeof value.reconcileConfidence === "number"
        ? value.reconcileConfidence
        : null,
    conflicts: Array.isArray(value.conflicts)
      ? value.conflicts.map(String)
      : [],
  };
}
