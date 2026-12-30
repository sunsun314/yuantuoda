/**
 * 从平台页面文本中解析中文日期时间，统一按 Asia/Shanghai 时区落库。
 * 支持：
 *   2026年12月22日 17:43
 *   2026-12-16 17:34
 *   2026/12/14 17:02
 *   2026-12-22
 */
export function parseChineseDateTime(raw: string | null | undefined): Date | null {
  const text = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const match = text.match(
    /(20\d{2})\s*[年\-\/]\s*(\d{1,2})\s*[月\-\/]\s*(\d{1,2})\s*日?(?:\s*(\d{1,2})\s*[:：时]\s*(\d{1,2}))?/,
  );
  if (!match) return null;
  const [, year, month, day, hour = "0", minute = "0"] = match;
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T${hour.padStart(2, "0")}:${minute.padStart(2, "0")}:00+08:00`;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** 先从指定标签（默认「发布时间」）附近解析日期，兼容列表卡片文本。 */
export function parsePublishedAtFromText(
  text: string | null | undefined,
  labels: string[] = ["发布时间", "公告发布时间", "发布日期"],
): Date | null {
  const normalized = (text ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  for (const label of labels) {
    const index = normalized.indexOf(label);
    if (index < 0) continue;
    const after = normalized.slice(index + label.length, index + label.length + 80);
    const parsed = parseChineseDateTime(after);
    if (parsed) return parsed;
  }
  return null;
}

/** 从铁建云链详情页字段解析「响应截止时间」等截止时间。 */
export function parseResponseDeadlineFromText(
  text: string | null | undefined,
): Date | null {
  return parsePublishedAtFromText(text, [
    "响应截止时间",
    "响应文件递交截止时间",
    "文件递交截止时间",
    "投标截止时间",
    "报价截止时间",
    "递交截止时间",
  ]);
}
