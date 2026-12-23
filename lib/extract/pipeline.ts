/**
 * 附件抽取主流程：路由三条链路，清洗表格，选择主表。
 *
 * 三条链路只负责提取；本文件负责业务无关的清洗和排序。
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { DemoFile } from "../types";
import type {
  MaterialExtraction,
  MaterialExtractionFile,
  MaterialSourceType,
  MaterialTable,
} from "../types";
import { readStorageFile, toStorageKey } from "../storage";
import { extractDocxPath } from "./docx";
import { extractPdfPath } from "./pdf";
import { extractXlsxPath } from "./xlsx";
import { extractZipPath } from "./zip";
import type { RawFile, RawTable } from "./types";
import { extractAcceptanceMethod } from "../material-acceptance";
import { standardizeMaterialTable } from "../material-standard";

export interface ExtractionResult {
  extraction: MaterialExtraction;
  selected: MaterialTable | null;
}

function cleanHeader(value: string): string {
  return value.replace(/\s+/g, "").replace(/[（(].*?[）)]/g, "");
}

export function scoreTable(rows: string[][]): number {
  const header = (rows[0] ?? []).join(" ");
  if (!header) return -1;
  let score = 0;
  if (/序号|物资|物料|材料|名称/.test(header)) score += 2;
  if (/规格|型号/.test(header)) score += 2;
  if (/数量/.test(header)) score += 1;
  if (/单位/.test(header)) score += 1;
  if (/税率/.test(header)) score += 4;
  if (/计重|计量/.test(header)) score += 3;
  if (/交货/.test(header)) score += 2;
  if (/品牌/.test(header)) score += 3;
  if (/单价|合价/.test(header)) score += 1;
  // 只有表头或仅 1 行数据的表通常是询价书概况/汇总占位，优先选真正的明细表
  if (rows.length <= 2) score -= 5;
  return score;
}

/** 只有 1~2 行且内容为“见采购明细/详见附件”的概况表，有同文件明细表时应丢弃。 */
export function isPlaceholderMaterialTable(table: MaterialTable): boolean {
  if (table.rows.length > 2) return false;
  const content = table.rows.flat().join(" ");
  return /见(?:采购|物资|材料|产品|报价)?明细|详见|见附件|见清单|见附表|见后附/.test(content);
}

function cleanTable(
  raw: RawTable,
  score: number,
): MaterialTable | null {
  const rows = raw.rows
    .map((row) => row.map((cell) => String(cell ?? "").trim()))
    .filter((row) => row.some((cell) => cell.length > 0));
  if (rows.length < 2) return null;

  const header = rows[0];
  const data: string[][] = [];
  let summaryRow: string[] | null = null;

  for (const row of rows.slice(1)) {
    const first = row[0] ?? "";
    const joined = row.join(" ");
    if (/^序号$/.test(first) || /\d\s*=\s*\d/.test(joined)) continue;
    if (/合计|合价/.test(first)) {
      summaryRow = row;
      continue;
    }
    const nonEmpty = row.map((cell) => cell.trim()).filter(Boolean);
    const uniqueValues = new Set(nonEmpty);
    if (nonEmpty.length > 3 && uniqueValues.size === 1) continue;
    if (/^(报价总金额|报价人|法定代表人|法定代表人或|日期|签字|盖章|备注)/.test(first)) {
      continue;
    }
    data.push(row);
  }
  if (data.length === 0) return null;

  const width = Math.max(header.length, ...data.map((row) => row.length));
  const paddedHeader = Array.from({ length: width }, (_, index) => header[index] ?? "");
  const paddedData = data.map((row) =>
    Array.from({ length: width }, (_, index) => row[index] ?? ""),
  );

  const keep: number[] = [];
  for (let index = 0; index < width; index += 1) {
    const values = paddedData.map((row) => row[index] ?? "");
    if (values.every((value) => !value)) continue;
    if (index > 0 && keep.length > 0) {
      const previousIndex = keep[keep.length - 1];
      const previousValues = paddedData.map((row) => row[previousIndex] ?? "");
      if (
        values.every((value) => value.length > 0) &&
        values.every((value, rowIndex) => value === previousValues[rowIndex])
      ) {
        continue;
      }
    }
    keep.push(index);
  }
  if (keep.length < 3) return null;

  const seen = new Map<string, number>();
  const columns = keep.map((index, order) => {
    const base = paddedHeader[index]?.trim() || `列 ${order + 1}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}（${count}）`;
  });

  const project = (row: string[] | null): string[] | null => {
    if (!row) return null;
    const values = keep.map((index) => row[index] ?? "");
    if (/合计|合价/.test(values[0] ?? "")) {
      return values.map((value, index) =>
        index > 0 && value === values[0] ? "" : value,
      );
    }
    return values;
  };

  const id = `${raw.sourceFile}#${raw.tableIndex}`;
  return {
    id,
    columns,
    rows: paddedData.map((row) => keep.map((index) => row[index] ?? "")),
    summaryRow: project(summaryRow),
    sourceFile: raw.sourceFile,
    tableIndex: raw.tableIndex,
    page: raw.page,
    score,
    extractedAt: new Date().toISOString(),
  };
}

function collectPriceOverrides(files: RawFile[]): Map<string, string> {
  const overrides = new Map<string, string>();
  const patterns = [
    /原[^。；\n]{0,120}?([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:元|万元)?[^。；\n]{0,80}?变更为\s*([0-9][0-9,]*(?:\.[0-9]+)?)/g,
    /由\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:元|万元)?\s*(?:变更|调整|修改)?为\s*([0-9][0-9,]*(?:\.[0-9]+)?)/g,
  ];
  for (const file of files) {
    for (const pattern of patterns) {
      for (const match of file.text.matchAll(pattern)) {
        const oldValue = match[1]?.replace(/,/g, "");
        const newValue = match[2]?.replace(/,/g, "");
        if (oldValue && newValue && oldValue !== newValue) {
          overrides.set(oldValue, newValue);
        }
      }
    }
  }
  return overrides;
}

function applyOverrides(tables: RawTable[], overrides: Map<string, string>): void {
  if (overrides.size === 0) return;
  for (const table of tables) {
    for (const row of table.rows) {
      for (let index = 0; index < row.length; index += 1) {
        const normalized = String(row[index] ?? "").replace(/,/g, "").trim();
        const replacement = overrides.get(normalized);
        if (replacement) row[index] = replacement;
      }
    }
  }
}

function detectSourceType(files: RawFile[]): MaterialSourceType {
  const types = new Set(files.map((file) => file.type));
  if (types.size > 1) return "mixed";
  const only = files[0]?.type;
  if (
    only === "doc" ||
    only === "docx" ||
    only === "pdf" ||
    only === "xls" ||
    only === "xlsx" ||
    only === "zip"
  ) {
    return only;
  }
  return "mixed";
}

export async function extractMaterialBundle(
  files: DemoFile[],
): Promise<ExtractionResult> {
  const tenderFiles = files.filter((file) => file.type === "TENDER");
  const sources = tenderFiles.length > 0 ? tenderFiles : files;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "bidops-extract-"));
  const rawFiles: RawFile[] = [];
  let hasZip = false;

  try {
    for (const file of sources) {
      const key = toStorageKey(file.path);
      if (!key) continue;
      const extension = path.extname(key).toLowerCase();
      if (![".doc", ".docx", ".pdf", ".xls", ".xlsx", ".zip"].includes(extension)) {
        continue;
      }

      const localPath = path.join(
        tempDir,
        `${rawFiles.length}-${path.basename(key).replace(/[^\w.\-]+/g, "_")}`,
      );
      try {
        await writeFile(localPath, await readStorageFile(key));
        if (extension === ".pdf") {
          rawFiles.push(await extractPdfPath(localPath, file.name));
        } else if (extension === ".xls" || extension === ".xlsx") {
          rawFiles.push(await extractXlsxPath(localPath, file.name));
        } else if (extension === ".zip") {
          hasZip = true;
          rawFiles.push(...(await extractZipPath(localPath, file.name)));
        } else {
          rawFiles.push(await extractDocxPath(localPath, file.name));
        }
      } catch (error) {
        rawFiles.push({
          name: file.name,
          type: extension.replace(".", "") || "unknown",
          pages: 0,
          text: "",
          tables: [],
          warnings: [],
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }

  const supplements = rawFiles.filter((file) =>
    /补遗|澄清|变更|更正|答疑/.test(file.name),
  );
  const overrides = collectPriceOverrides(supplements);
  const allTables = rawFiles.flatMap((file) => file.tables);
  applyOverrides(allTables, overrides);

  const acceptanceMethod = extractAcceptanceMethod(
    rawFiles
      .map((file) => file.text)
      .filter(Boolean)
      .join("\n\n"),
  );
  const tables: MaterialTable[] = [];
  for (const file of rawFiles) {
    for (const table of file.tables) {
      const score = scoreTable(table.rows);
      const cleaned = cleanTable(table, score);
      if (cleaned) {
        const standardized = standardizeMaterialTable({
          ...cleaned,
          acceptanceMethod: cleaned.acceptanceMethod ?? acceptanceMethod,
        });
        tables.push(standardized);
      }
    }
  }
  // 同一来源文件同时存在概况占位表和明细表时，丢弃概况占位表，避免同一附件重复出现在表选择中
  const tablesBySource = new Map<string, MaterialTable[]>();
  for (const table of tables) {
    const list = tablesBySource.get(table.sourceFile) ?? [];
    list.push(table);
    tablesBySource.set(table.sourceFile, list);
  }
  const dedupedTables = tables.filter((table) => {
    if (!isPlaceholderMaterialTable(table)) return true;
    const siblings = tablesBySource.get(table.sourceFile) ?? [];
    return !siblings.some(
      (other) => other.id !== table.id && other.rows.length > table.rows.length,
    );
  });
  tables.sort((a, b) => b.score - a.score);
  dedupedTables.sort((a, b) => b.score - a.score);

  const selected = dedupedTables[0] ?? null;
  const warnings: string[] = [];
  if (supplements.length > 0) {
    warnings.push(`已应用补遗/澄清文件 ${supplements.length} 个`);
  }
  if (tables.length === 0) {
    warnings.push("没有识别到可用的物料/报价表");
  }

  const fileSummaries: MaterialExtractionFile[] = rawFiles.map((file) => ({
    name: file.name,
    type: file.type,
    pages: file.pages,
    tables: file.tables.length,
    textLength: file.text.length,
    textPreview: file.text.slice(0, 4000),
    warnings: file.warnings,
    error: file.error ?? null,
  }));

  return {
    extraction: {
      sourceType: hasZip ? "zip" : detectSourceType(rawFiles),
      files: fileSummaries,
      tables: dedupedTables,
      selectedTableId: selected?.id ?? null,
      warnings,
      extractedAt: new Date().toISOString(),
    },
    selected,
  };
}
