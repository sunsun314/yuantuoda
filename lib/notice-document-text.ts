/**
 * 读取标讯附件的招标文件文本。
 *
 * 标讯列表里的 rawText 通常只是公告页面的栏目文字，保证金、CA 等关键要求
 * 往往在附件里。重新筛选 / 重新分类时，如果调用方没有直接传入附件文本，
 * 就按这里从文件重新提取。
 */
import { extractDocumentText, isSupportedDocument } from "../scripts/ai/document-text";
import { readFiles } from "./mappers";
import type { DemoFile } from "./types";

const MAX_CHARS = 200_000;

export async function loadNoticeDocumentText(
  files: DemoFile[],
): Promise<string> {
  const supported = files.filter((file) => isSupportedDocument(file.path));
  const tenderFiles = supported.filter((file) => file.type === "TENDER");
  const documents = tenderFiles.length > 0 ? tenderFiles : supported;
  if (documents.length === 0) return "";

  const parts: string[] = [];
  for (const document of documents) {
    try {
      const extracted = await extractDocumentText(document.path);
      if (extracted.text.trim().length < 20) continue;
      parts.push(`## 文件：${document.name}\n${extracted.text}`);
    } catch (error) {
      console.warn(
        `[notice-document-text] 附件提取失败：${document.name}`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return parts.join("\n\n").slice(0, MAX_CHARS);
}

export async function loadNoticeDocumentTextByRawFiles(
  rawFiles: string | null | undefined,
): Promise<string> {
  return loadNoticeDocumentText(readFiles(rawFiles));
}
