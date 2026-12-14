/**
 * 供应商关键词：双向模糊。
 * - 正向：名称（等字段）包含输入，或输入的字按顺序出现在名称里；
 * - 反向：输入包含名称，或名称的字按顺序出现在输入里。
 */

function compact(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\u3000]+/g, "")
    .replace(/[^\u4e00-\u9fffa-z0-9]/g, "");
}

function isSubsequence(needle: string, haystack: string): boolean {
  if (!needle) return false;
  let index = 0;
  for (const char of haystack) {
    if (char === needle[index]) index += 1;
    if (index >= needle.length) return true;
  }
  return false;
}

/**
 * 名称类字段：连续包含、反向包含、以及隔字按顺序命中，两个方向都算。
 * 反向包含要求字段至少 2 个字，避免「市」「厂」这类碎片把结果撑满。
 */
export function fuzzyFieldScore(field: string, keyword: string): number {
  const text = compact(field);
  const query = compact(keyword);
  if (!text || !query) return 0;
  if (text === query) return 100;
  if (text.includes(query)) return 80;
  if (text.length >= 2 && query.includes(text)) return 70;
  if (query.length >= 2 && isSubsequence(query, text)) return 50;
  if (text.length >= 2 && text.length <= query.length && isSubsequence(text, query)) {
    return 40;
  }
  return 0;
}

export function supplierKeywordScore(
  names: Array<string | null | undefined>,
  keyword: string,
): number {
  let best = 0;
  for (const field of names) {
    if (!field) continue;
    best = Math.max(best, fuzzyFieldScore(field, keyword));
  }
  return best;
}
