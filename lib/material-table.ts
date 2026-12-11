/**
 * 招标附件表格：读取与类型归一化（纯函数，服务端/客户端都可引用）。
 */
import { parseJson } from "./json";
import type { MaterialTable } from "./types";

export function readMaterialTable(
  raw: string | null | undefined,
): MaterialTable | null {
  const value = parseJson<Partial<MaterialTable> | null>(raw, null);
  if (
    !value ||
    !Array.isArray(value.columns) ||
    !Array.isArray(value.rows) ||
    value.columns.length === 0
  ) {
    return null;
  }
  return {
    columns: value.columns.map((item) => String(item)),
    rows: value.rows.map((row) =>
      Array.isArray(row) ? row.map((item) => String(item ?? "")) : [],
    ),
    summaryRow: Array.isArray(value.summaryRow)
      ? value.summaryRow.map((item) => String(item ?? ""))
      : null,
    sourceFile:
      typeof value.sourceFile === "string" ? value.sourceFile : "招标附件",
    extractedAt:
      typeof value.extractedAt === "string"
        ? value.extractedAt
        : new Date().toISOString(),
  };
}

