/**
 * 爬虫调度时间计算（统一按 Asia/Shanghai 时区）。
 * 供配置保存（nextRunAt）与定时调度器共用，避免两处算法不一致。
 */

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function parseDailyTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

interface ShanghaiParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function shanghaiParts(ms: number): ShanghaiParts {
  const shifted = new Date(ms + 8 * 3_600_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function shanghaiDateAt(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date {
  return new Date(
    `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:00+08:00`,
  );
}

function addCalendarDays(
  parts: Pick<ShanghaiParts, "year" | "month" | "day">,
  days: number,
): Pick<ShanghaiParts, "year" | "month" | "day"> {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

export function isWithinDailyWindow(
  now: Date,
  start: string | null | undefined,
  end: string | null | undefined,
): boolean {
  const startAt = parseDailyTime(start);
  const endAt = parseDailyTime(end);
  if (startAt === null || endAt === null) return true;
  const parts = shanghaiParts(now.getTime());
  const current = parts.hour * 60 + parts.minute;
  return current >= startAt && current <= endAt;
}

export function computeNextCrawlRun(
  now: Date,
  intervalMinutes: number,
  start: string | null | undefined,
  end: string | null | undefined,
  enabled: boolean,
): Date | null {
  if (!enabled) return null;
  const candidate = new Date(now.getTime() + intervalMinutes * 60_000);
  const startAt = parseDailyTime(start);
  const endAt = parseDailyTime(end);
  if (startAt === null || endAt === null) return candidate;

  const candidateParts = shanghaiParts(candidate.getTime());
  const candidateAt = candidateParts.hour * 60 + candidateParts.minute;
  if (candidateAt >= startAt && candidateAt <= endAt) return candidate;

  const startHour = Math.floor(startAt / 60);
  const startMinute = startAt % 60;
  if (candidateAt < startAt) {
    return shanghaiDateAt(
      candidateParts.year,
      candidateParts.month,
      candidateParts.day,
      startHour,
      startMinute,
    );
  }
  const nextDay = addCalendarDays(candidateParts, 1);
  return shanghaiDateAt(
    nextDay.year,
    nextDay.month,
    nextDay.day,
    startHour,
    startMinute,
  );
}
