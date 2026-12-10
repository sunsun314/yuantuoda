import { readStorageFile, toStorageKey } from "../../lib/storage";

/** 部分 PDF 每行会重复两遍（版式文字层），这里做一次保守去重。 */
function normalizeText(raw: string): string {
  const lines = raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed.length >= 8 && trimmed.length % 2 === 0) {
        const half = trimmed.length / 2;
        if (trimmed.slice(0, half) === trimmed.slice(half)) {
          return trimmed.slice(0, half);
        }
      }
      return trimmed;
    });

  const result: string[] = [];
  for (const line of lines) {
    if (!line && result[result.length - 1] === "") continue;
    result.push(line);
  }
  return result.join("\n").trim();
}

export interface PdfTextResult {
  text: string;
  pages: number;
}

/** 从 DTO 中的文件 URL 直接读取共享存储里的 PDF。 */
export async function extractPdfText(fileUrl: string): Promise<PdfTextResult> {
  const key = toStorageKey(fileUrl);
  if (!key) throw new Error(`无法解析文件路径：${fileUrl}`);
  const buffer = await readStorageFile(key);
  // 直接引用 lib 入口，避免 pdf-parse/index.js 在模块加载时读取测试 PDF。
  const module = await import("pdf-parse/lib/pdf-parse.js");
  const pdf = (module.default ?? module) as (data: Buffer) => Promise<{
    text?: string;
    numpages?: number;
  }>;
  const parsed = await pdf(buffer);
  return {
    text: normalizeText(parsed.text || ""),
    pages: parsed.numpages ?? 0,
  };
}
