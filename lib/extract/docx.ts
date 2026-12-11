/**
 * DOC / DOCX 链路：文本 + python-docx 表格。
 *
 * .doc 先通过 LibreOffice 转 .docx；.docx 直接读取。
 * 只输出原始表格，不做清洗和选择。
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { readFile } from "node:fs/promises";

import { extractDocumentTextFromBuffer } from "../../scripts/ai/document-text";
import {
  resolvePython,
  resolveSoffice,
  runCommand,
} from "../docx-template";
import type { RawFile, RawTable } from "./types";

const TIMEOUT_MS = 120_000;

interface PythonTable {
  rows: string[][];
}

async function extractTables(
  python: string,
  docxPath: string,
  tempDir: string,
): Promise<PythonTable[]> {
  const script = path.join(
    process.cwd(),
    "scripts",
    "document",
    "extract_docx_tables.py",
  );
  const result = await runCommand(python, [script, docxPath], TIMEOUT_MS);
  const parsed = JSON.parse(result.stdout.trim().split("\n").pop() || "{}") as {
    ok?: boolean;
    tables?: PythonTable[];
  };
  if (!parsed.ok || !Array.isArray(parsed.tables)) {
    throw new Error("DOCX 表格解析失败");
  }
  return parsed.tables;
}

export async function extractDocxPath(
  filePath: string,
  name: string,
): Promise<RawFile> {
  const extension = path.extname(name).toLowerCase();
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "bidops-docx-"));
  const warnings: string[] = [];
  try {
    const python = await resolvePython();
    if (!python) throw new Error("未找到 python-docx 运行时");

    let docxPath = filePath;
    if (extension === ".doc") {
      const soffice = await resolveSoffice();
      if (!soffice) throw new Error("未找到 LibreOffice，无法转换 .doc");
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
          filePath,
        ],
        TIMEOUT_MS,
      );
      docxPath = path.join(
        tempDir,
        `${path.basename(filePath, path.extname(filePath))}.docx`,
      );
      warnings.push(".doc 已转换为 .docx 后解析");
    }

    const [text, tables] = await Promise.all([
      readFile(filePath)
        .then((buffer) => extractDocumentTextFromBuffer(buffer, extension))
        .catch(() => ""),
      extractTables(python, docxPath, tempDir),
    ]);

    const rawTables: RawTable[] = tables
      .map((table, index) => ({
        rows: table.rows,
        sourceFile: name,
        tableIndex: index,
        page: null,
      }))
      .filter((table) => table.rows.length > 0);

    return {
      name,
      type: extension.replace(".", ""),
      pages: 0,
      text,
      tables: rawTables,
      warnings,
    };
  } catch (error) {
    return {
      name,
      type: extension.replace(".", "") || "docx",
      pages: 0,
      text: "",
      tables: [],
      warnings,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
