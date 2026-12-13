/**
 * ZIP 条目文件名解码。
 *
 * 国内招标附件常见：Windows / 老式压缩工具用 GBK 写文件名且未打 UTF-8 标志，
 * adm-zip 默认按 UTF-8 解码会得到 U+FFFD 乱码。
 */

function decodeGb18030(raw: Buffer): string {
  try {
    return new TextDecoder("gb18030").decode(raw);
  } catch {
    try {
      return new TextDecoder("gbk").decode(raw);
    } catch {
      return "";
    }
  }
}

function scoreDecodedName(value: string): number {
  if (!value) return -1000;
  const replacement = (value.match(/\uFFFD/g) ?? []).length;
  const chinese = (value.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const ascii = (value.match(/[\x20-\x7e]/g) ?? []).length;
  const weird = value.length - chinese - ascii - replacement;
  return chinese * 4 + ascii - replacement * 8 - Math.max(0, weird) * 2;
}

/** 根据原始字节选择 UTF-8 或 GBK 文件名。 */
export function decodeZipEntryName(
  raw: Buffer,
  utf8Flag = false,
): string {
  const asUtf8 = raw.toString("utf8");
  const asGbk = decodeGb18030(raw);
  const utf8Score = scoreDecodedName(asUtf8);
  const gbkScore = scoreDecodedName(asGbk);

  if (utf8Flag && !asUtf8.includes("\uFFFD")) return asUtf8;
  if (gbkScore > utf8Score) return asGbk || asUtf8;
  if (!asUtf8.includes("\uFFFD")) return asUtf8;
  return asGbk || asUtf8;
}
