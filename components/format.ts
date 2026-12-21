// 统一的日期/倒计时展示，避免服务端与客户端格式差异。

const pad = (value: number) => String(value).padStart(2, "0");

export function formatDate(iso?: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${formatDate(iso)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 完整日期时间，精确到秒：YYYY-MM-DD HH:mm:ss。 */
export function formatDateTimeSeconds(iso?: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${formatDate(iso)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 月-日 + 小时，不含分钟。 */
export function formatDateHour(iso?: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}时`;
}

/** 距离截止还剩几天（按自然日计算，今天到期为 0）。 */
export function daysUntil(iso?: string | null): number | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const end = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return Math.round((end - start) / 86_400_000);
}

export function remainingLabel(iso?: string | null): string {
  const days = daysUntil(iso);
  if (days === null) return "—";
  if (days < 0) return `已截止 ${Math.abs(days)} 天`;
  if (days === 0) return "今天截止";
  return `剩 ${days} 天`;
}

export function remainingToneClass(iso?: string | null): string {
  const days = daysUntil(iso);
  if (days === null) return "text-ink-faint";
  if (days <= 3) return "text-status-danger";
  if (days <= 7) return "text-status-warn";
  return "text-ink-muted";
}
