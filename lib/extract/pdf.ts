/**
 * 文字型 PDF 链路：pdfplumber 提取文本和表格。
 *
 * - 扫描型 PDF 没有文本层时只返回警告，不做 OCR；
 * - 表格按页返回，后续由 pipeline 统一清洗。
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { resolvePython, runCommand } from "../docx-template";
import { extractDocumentText } from "../../scripts/ai/document-text";
import type { RawFile, RawTable } from "./types";

const TIMEOUT_MS = 120_000;

interface PdfTable {
  page: number;
  tableIndex: number;
  rows: string[][];
}

export async function extractPdfPath(
  filePath: string,
  name: string,
): Promise<RawFile> {
  const warnings: string[] = [];
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "bidops-pdf-"));
  try {
    const python = await resolvePython();
    if (!python) throw new Error("未找到 pdfplumber 运行时");

    const script = path.join(
      process.cwd(),
      "scripts",
      "document",
      "extract_pdf_tables.py",
    );
    const result = await runCommand(python, [script, filePath], TIMEOUT_MS);
    const parsed = JSON.parse(result.stdout.trim().split("\n").pop() || "{}") as {
      ok?: boolean;
      pages?: number;
      text?: string;
      tables?: PdfTable[];
      error?: string;
    };

    if (!parsed.ok) {
      throw new Error(parsed.error || "PDF 解析失败");
    }

    const text = parsed.text ?? "";
    if (text.trim().length < 40) {
      warnings.push("PDF 文本层为空或过短，可能是扫描件，暂不支持 OCR");
    }

    const tables: RawTable[] = (parsed.tables ?? [])
      .filter((table) => Array.isArray(table.rows) && table.rows.length > 0)
      .map((table) => ({
        rows: table.rows,
        sourceFile: name,
        tableIndex: table.tableIndex,
        page: table.page,
      }));

    return {
      name,
      type: "pdf",
      pages: parsed.pages ?? 0,
      text,
      tables,
      warnings,
    };
  } catch (error) {
    // pdfplumber 失败时仍尝试保留文本，至少给 AI 提供内容。
    let fallbackText = "";
    let fallbackPages = 0;
    try {
      const fallback = await extractDocumentText(filePath);
      fallbackText = fallback.text;
      fallbackPages = fallback.pages;
    } catch {
      // ignore
    }
    warnings.push("PDF 表格解析失败，仅提取文本");
    return {
      name,
      type: "pdf",
      pages: fallbackPages,
      text: fallbackText,
      tables: [],
      warnings,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
