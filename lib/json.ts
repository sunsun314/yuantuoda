/**
 * MySQL 下 JSON 字段以 String/Text 存储，统一在这里 parse / stringify，
 * 避免每个 Action 里各写一套 try/catch。
 */

/** 解析 JSON 字符串；空值或非法内容返回 fallback，不抛异常。 */
export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (value === null || value === undefined || value === "") return fallback;
  try {
    const parsed = JSON.parse(value);
    return (parsed === null ? fallback : parsed) as T;
  } catch {
    return fallback;
  }
}

/** 解析 JSON 数组；非数组一律返回 []。 */
export function parseJsonArray<T>(value: string | null | undefined): T[] {
  const parsed = parseJson<unknown>(value, []);
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

/** 序列化为 JSON 字符串，用于写入 String 字段。 */
export function stringifyJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

/** 写库前把任意值规范成 JSON 字符串；undefined 返回 null（用于可空字段）。 */
export function toJsonColumn(value: unknown): string | null {
  if (value === undefined) return null;
  if (value === null) return null;
  return JSON.stringify(value);
}
