/**
 * 从招标附件（DOCX/DOC）中提取物料/报价表，缓存到 opportunity。
 *
 * - 只做表格解析和只读展示，不参与报价录入；
 * - 优先选择包含「税率 / 计重 / 品牌 / 数量 / 规格」的表；
 * - 去掉全空列、合并单元格造成的重复列和公式表头。
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { prisma } from "../db";
import { pickId } from "../convert";
import { parseJson, stringifyJson } from "../json";
import { readFiles } from "../mappers";
import { readStorageFile, toStorageKey } from "../storage";
import type { ActionResult, IdInput, MaterialTable } from "../types";
import { readMaterialTable } from "../material-table";
import {
  resolvePython,
  resolveSoffice,
  runCommand,
} from "../docx-template";

const TIMEOUT_MS = 120_000;

interface RawTable {
  rows: string[][];
}

function cleanHeader(value: string): string {
  return value.replace(/\s+/g, "").replace(/[（(].*?[）)]/g, "");
}

function scoreTable(table: RawTable): number {
  const header = (table.rows[0] ?? []).join(" ");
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
  if (table.rows.length < 2) score -= 5;
  return score;
}

function cleanTable(raw: RawTable, sourceFile: string): MaterialTable | null {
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
    // 合计行常因合并单元格把「合计」重复到前几列，只保留第一列。
    if (/合计|合价/.test(values[0] ?? "")) {
      return values.map((value, index) =>
        index > 0 && value === values[0] ? "" : value,
      );
    }
    return values;
  };

  return {
    columns,
    rows: paddedData.map((row) => keep.map((index) => row[index] ?? "")),
    summaryRow: project(summaryRow),
    sourceFile,
    extractedAt: new Date().toISOString(),
  };
}

async function extractTablesFromFile(filePath: string): Promise<RawTable[]> {
  const [soffice, python] = await Promise.all([resolveSoffice(), resolvePython()]);
  if (!soffice || !python) {
    throw new Error("缺少 LibreOffice 或 python-docx，无法解析附件表格");
  }

  const key = toStorageKey(filePath);
  if (!key) throw new Error(`无法识别附件路径：${filePath}`);

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "bidops-table-"));
  try {
    const extension = path.extname(key).toLowerCase();
    if (extension !== ".doc" && extension !== ".docx") {
      return [];
    }
    const sourceCopy = path.join(tempDir, `source${extension}`);
    await writeFile(sourceCopy, await readStorageFile(key));

    let docxPath = sourceCopy;
    if (extension === ".doc") {
      await runCommand(
        soffice,
        [
          "--headless",
          "--norestore",
          `-env:UserInstallation=file://${path.join(tempDir, "lo-profile")}`,
          "--convert-to",
          "docx",
          "--outdir",
          tempDir,
          sourceCopy,
        ],
        TIMEOUT_MS,
      );
      docxPath = path.join(tempDir, "source.docx");
    }

    const script = path.join(
      process.cwd(),
      "scripts",
      "document",
      "extract_docx_tables.py",
    );
    const result = await runCommand(python, [script, docxPath], TIMEOUT_MS);
    const parsed = JSON.parse(result.stdout.trim().split("\n").pop() || "{}") as {
      ok?: boolean;
      tables?: RawTable[];
    };
    if (!parsed.ok || !Array.isArray(parsed.tables)) return [];
    return parsed.tables;
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function ensureOpportunityMaterialTable(input: {
  opportunityId: IdInput;
}): Promise<ActionResult<MaterialTable | null>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const opportunity = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: { id: true, files: true, materialTableJson: true },
    });
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const cached = readMaterialTable(opportunity.materialTableJson);
    if (cached) return { ok: true, data: cached };

    const files = readFiles(opportunity.files);
    const source =
      files.find(
        (file) =>
          file.type === "TENDER" && /\.docx?$/i.test(file.path),
      ) ?? files.find((file) => /\.docx?$/i.test(file.path));
    if (!source) return { ok: true, data: null };

    const tables = await extractTablesFromFile(source.path);
    const best = tables
      .map((table) => ({ table, score: scoreTable(table) }))
      .sort((a, b) => b.score - a.score)[0];
    const cleaned = best ? cleanTable(best.table, source.name) : null;

    await prisma.opportunity.update({
      where: { id: opportunity.id },
      data: {
        // 解析不到也写入 null，避免每次打开页面重复转换附件。
        materialTableJson: cleaned ? stringifyJson(cleaned) : "null",
        materialTableAt: new Date(),
      },
    });

    return { ok: true, data: cleaned };
  } catch (error) {
    console.warn("[ensureOpportunityMaterialTable] 解析失败", error);
    return { ok: true, data: null };
  }
}

export async function getOpportunityMaterialTable(input: {
  opportunityId: IdInput;
}): Promise<ActionResult<MaterialTable | null>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  try {
    const row = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: { materialTableJson: true },
    });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }
    return { ok: true, data: readMaterialTable(row.materialTableJson) };
  } catch (error) {
    console.error("[getOpportunityMaterialTable] 读取失败", error);
    return { ok: false, error: "物料表读取失败，请稍后重试" };
  }
}
