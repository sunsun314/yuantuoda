/**
 * 鲁班网标的明细解析：优先使用「物资需求一览表」，其次「询价采购文件」，
 * 最后才回落到正文页面提取。
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { DemoFile } from "../../lib/types";
import { readStorageFile, toStorageKey } from "../../lib/storage";
import { requirementsFromText } from "../../lib/crawler-material";
import { extractDocumentTextFromBuffer } from "../ai/document-text";
import { extractDocxPath } from "../../lib/extract/docx";
import { extractPdfPath } from "../../lib/extract/pdf";
import { extractXlsxPath } from "../../lib/extract/xlsx";
import {
  parseExtractedItemsFromTables,
  type ExtractedItem,
} from "./extract";

export interface ParsedAttachment {
  file: DemoFile;
  tables: string[][][];
  text: string;
}

function normalize(value: string): string {
  return value.replace(/\s+/g, "").toLowerCase();
}

function itemsFromText(text: string): ExtractedItem[] {
  if (!text.trim()) return [];
  const requirements = requirementsFromText(text);
  return requirements.map((row) => ({
    lineNo: row.lineNo,
    name: row.name,
    spec: row.spec,
    unit: row.unit || "批",
    qty: row.qty,
    ...(row.remark ? { remark: row.remark } : {}),
  }));
}

async function parseOne(file: DemoFile): Promise<ParsedAttachment | null> {
  const key = toStorageKey(file.path);
  if (!key) return null;
  const extension = path.extname(key).toLowerCase();
  if (![".doc", ".docx", ".xls", ".xlsx", ".pdf"].includes(extension)) {
    return null;
  }
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "bidops-crecgec-file-"));
  const localPath = path.join(tempDir, `file${extension}`);
  try {
    const buffer = await readStorageFile(key);
    await writeFile(localPath, buffer);
    const raw =
      extension === ".pdf"
        ? await extractPdfPath(localPath, file.name)
        : extension === ".xls" || extension === ".xlsx"
          ? await extractXlsxPath(localPath, file.name)
          : await extractDocxPath(localPath, file.name);
    let text = raw.text || "";
    if (!text && extension !== ".pdf") {
      text = await extractDocumentTextFromBuffer(buffer, extension).catch(() => "");
    }
    return {
      file,
      tables: raw.tables.map((table) => table.rows),
      text,
    };
  } catch (error) {
    console.warn(
      `[crawler:crecgec] 解析标的附件失败：${file.name}`,
      error instanceof Error ? error.message : error,
    );
    return null;
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function parseAttachmentFiles(
  files: DemoFile[],
): Promise<ParsedAttachment[]> {
  const parsed: ParsedAttachment[] = [];
  for (const file of files) {
    if (parsed.length >= 20) break;
    const item = await parseOne(file);
    if (item) parsed.push(item);
  }
  return parsed;
}

/** 按标题关键词从附件文件中提取标的明细；优先匹配文件名，其次匹配文件正文。 */
export function extractItemsFromParsedAttachments(
  attachments: ParsedAttachment[],
  keyword: string,
): ExtractedItem[] {
  const target = normalize(keyword);
  const matched = attachments.filter((item) =>
    normalize(item.file.name).includes(target) ||
    normalize(item.text).includes(target),
  );
  const ordered = [
    ...matched.filter((item) => normalize(item.file.name).includes(target)),
    ...matched.filter((item) => !normalize(item.file.name).includes(target)),
  ];
  for (const attachment of ordered) {
    const items = parseExtractedItemsFromTables(attachment.tables);
    if (items.length > 0) return items;
    const fromText = itemsFromText(attachment.text);
    if (fromText.length > 0) return fromText;
  }
  return [];
}
