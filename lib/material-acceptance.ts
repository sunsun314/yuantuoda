/**
 * 从招标文件/公告文本中识别「验收方式」。
 * 只做保守提取：优先识别明确标签，提取不到返回 null，由业务员在页面手动填写。
 */
function cleanAcceptanceValue(raw: string): string | null {
  let value = raw
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[：:，,、\-\s]+/, "")
    .trim();
  if (!value) return null;

  // 避免把同一句里的付款/保证金等后续条款带进验收方式。
  value = value.split(/[。；;\n\r]/)[0] ?? "";
  const parts = value.split(/[，,]/);
  const kept: string[] = [];
  for (const part of parts) {
    if (kept.length > 0 && /付款|支付|质保金|质保期|保证金/.test(part)) break;
    kept.push(part.trim());
  }
  value = kept.filter(Boolean).join("，").trim();
  if (/^(无|暂无|未提及|未识别|—|-)$/.test(value)) return null;
  if (value.length < 2) return null;
  return value.slice(0, 120);
}

function stripHtml(value: string): string {
  return value
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(p|div|li|tr|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

export function extractAcceptanceMethod(
  text: string | null | undefined,
): string | null {
  if (!text || !text.trim()) return null;
  const plain = stripHtml(text).replace(/\r/g, "\n");

  const labelled = [
    /(?:验收方式|验收标准|验收要求|验收方法|质量验收标准|验收条款)\s*[：:]\s*([^\n\r]{2,180})/gi,
    /(?:验收方式|验收标准|验收要求|验收方法)\s*(?:为|是)\s*([^\n\r。；;]{2,120})/gi,
  ];
  for (const pattern of labelled) {
    for (const match of plain.matchAll(pattern)) {
      const value = cleanAcceptanceValue(match[1] ?? "");
      if (value) return value;
    }
  }

  // 兜底：没有明确标签时，只在包含验收描述且不属于付款/保证金条款的短句中提取。
  for (const rawLine of plain.split(/\n+/)) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line || !/验收/.test(line)) continue;
    if (/付款|支付|质保金|质保期|保证金|投标截止|开标|报名/.test(line)) continue;
    if (line.length > 160) continue;
    const value = cleanAcceptanceValue(line);
    if (value) return value;
  }

  return null;
}
