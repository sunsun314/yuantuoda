/**
 * 采购文件文本提取：PDF / DOCX / XLSX / XLS / TXT / CSV。
 *
 * AI worker 解析文档时统一调用这里；不支持旧版 .doc（二进制格式）。
 */
import path from "node:path";

import AdmZip from "adm-zip";
import WordExtractor from "word-extractor";
import * as XLSX from "xlsx";

import { readStorageFile, toStorageKey } from "../../lib/storage";
import { extractPdfText } from "./pdf-text";

const SUPPORTED_EXTENSIONS = new Set([
  ".pdf",
  ".doc",
  ".docx",
  ".xlsx",
  ".xls",
  ".txt",
  ".csv",
]);

export interface DocumentTextResult {
  text: string;
  pages: number;
  kind: string;
}

export function isSupportedDocument(filePath: string): boolean {
  const extension = path.extname(filePath.split("?")[0].toLowerCase());
  return SUPPORTED_EXTENSIONS.has(extension);
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    )
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 10)),
    )
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function xmlToText(xml: string): string {
  return decodeXmlEntities(
    xml
      .replace(/<w:tab[^>]*\/>/g, "\t")
      .replace(/<w:br[^>]*\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<\/w:tr>/g, "\n")
      .replace(/<\/w:tc>/g, "\t")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractDocx(buffer: Buffer): string {
  const zip = new AdmZip(buffer);
  const entry = zip.getEntry("word/document.xml");
  if (!entry) {
    throw new Error("DOCX 中没有找到 word/document.xml");
  }
  return xmlToText(entry.getData().toString("utf8"));
}

function extractWorkbook(buffer: Buffer): string {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const parts: string[] = [];
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
    if (!csv.trim()) continue;
    parts.push(`## 工作表：${sheetName}\n${csv.trim()}`);
  }
  return parts.join("\n\n").trim();
}

/** 从 storage 中的文件 URL 提取纯文本。 */
export async function extractDocumentText(
  fileUrl: string,
): Promise<DocumentTextResult> {
  const key = toStorageKey(fileUrl);
  if (!key) throw new Error(`无法解析文件路径：${fileUrl}`);

  const extension = path.extname(key.toLowerCase());
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    throw new Error(`暂不支持解析该附件类型：${extension || "未知"}`);
  }

  if (extension === ".pdf") {
    const result = await extractPdfText(fileUrl);
    return { ...result, kind: "pdf" };
  }

  const buffer = await readStorageFile(key);
  return {
    text: await extractDocumentTextFromBuffer(buffer, extension),
    pages: 0,
    kind: extension.slice(1),
  };
}

/** 从内存 buffer 提取文本，供本地临时文件/解压后的文件复用。 */
export async function extractDocumentTextFromBuffer(
  buffer: Buffer,
  extension: string,
): Promise<string> {
  if (extension === ".doc") {
    const document = await new WordExtractor().extract(buffer);
    return document.getBody().trim();
  }
  if (extension === ".docx") {
    return extractDocx(buffer);
  }
  if (extension === ".xlsx" || extension === ".xls") {
    return extractWorkbook(buffer);
  }
  return buffer.toString("utf8").trim();
}
