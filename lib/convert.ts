import type { Prisma } from "@prisma/client";

/** 主键入参统一入口：页面传来 string / number 都可能。 */
export function toIntId(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "bigint") {
    const num = Number(value);
    return Number.isSafeInteger(num) ? num : null;
  }
  if (typeof value === "number") {
    return Number.isSafeInteger(Math.trunc(value)) ? Math.trunc(value) : null;
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (!/^\d+$/.test(text)) return null;
    const num = Number(text);
    return Number.isSafeInteger(num) ? num : null;
  }
  return null;
}

/** 从对象或裸值里取 id（契约用 { id }，脚本/内部调用可能直接传值）。 */
export function pickId(input: unknown, key: string): number | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "object" && !(input instanceof Date)) {
    return toIntId((input as Record<string, unknown>)[key]);
  }
  return toIntId(input);
}

export function idToString(
  value: number | bigint | string | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

type DecimalLike = Prisma.Decimal | number | string | null | undefined;

/** Decimal / number / string → 展示用 number；null 保留。 */
export function decimalToNumber(value: DecimalLike): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
  const num = Number(value.toString());
  return Number.isFinite(num) ? num : null;
}

export function toIso(value: Date | null | undefined): string | null {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/** 距截止天数：向上取整，已截止为负数。 */
export function daysLeft(
  deadline: Date | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!deadline) return null;
  return Math.ceil((deadline.getTime() - now.getTime()) / 86_400_000);
}

/** 平铺业务编号：SUP-001 / BG-001 / QUOTE-001 */
export function padCode(prefix: string, index: number, width = 3): string {
  return `${prefix}-${String(index).padStart(width, "0")}`;
}

/** Asia/Shanghai 的 YYYYMMDD，用于 caseNo。 */
export function shanghaiYmd(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${pick("year")}${pick("month")}${pick("day")}`;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

export function addHours(date: Date, hours: number): Date {
  return new Date(date.getTime() + hours * 3_600_000);
}
