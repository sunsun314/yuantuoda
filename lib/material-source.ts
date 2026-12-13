/**
 * 物料来源文件名展示：识别并兜底 ZIP 内 GBK 误读乱码。
 * 纯字符串处理，服务端 / 客户端都可引用。
 */

/** 判断展示用文件名是否已是 ZIP 内 GBK 误读乱码。 */
export function looksGarbledFileName(name: string): boolean {
  if (!name) return false;
  if (name.includes("\uFFFD")) return true;

  const normalized = name.replace(/\\/g, "/");
  const parts = normalized.split("/");
  if (parts.length < 2) return false;
  const leaf = parts[parts.length - 1] ?? "";
  const parent = parts.slice(0, -1).join("/");
  const leafCn = (leaf.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const parentCn = (parent.match(/[\u4e00-\u9fff]/g) ?? []).length;
  // 外层 ZIP 中文正常，内层长文件名几乎没有汉字 → 多半是编码坏了
  return (
    parentCn >= 4 &&
    leaf.length >= 12 &&
    leafCn <= 2 &&
    /\.(docx?|pdf)$/i.test(leaf)
  );
}

/** 乱码来源的展示兜底：保留外层 ZIP 名，内层改为「内嵌文件.ext」。 */
export function formatMaterialSourceLabel(sourceFile: string): string {
  if (!looksGarbledFileName(sourceFile)) return sourceFile;
  const normalized = sourceFile.replace(/\\/g, "/");
  const parts = normalized.split("/");
  const leaf = parts[parts.length - 1] ?? "";
  const extMatch = leaf.match(/\.[A-Za-z0-9]+$/);
  const ext = extMatch?.[0] ?? "";
  const parent = parts.slice(0, -1).join("/");
  if (parent) return `${parent}/内嵌文件${ext}`;
  return `内嵌文件${ext}` || sourceFile;
}
