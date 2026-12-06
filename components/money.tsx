import { cn } from "@/components/cn";
import { formatDate } from "@/components/format";

export function Money({
  value,
  currency = "CNY",
  className,
}: {
  value: number | string | null | undefined;
  currency?: string;
  className?: string;
}) {
  const numeric = typeof value === "string" ? Number(value) : value;

  if (numeric === null || numeric === undefined || Number.isNaN(Number(numeric))) {
    return <span className="text-ink-faint">—</span>;
  }

  const formatted = new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(Number(numeric));

  return <span className={cn("tabular-nums", className)}>{formatted}</span>;
}

/** 大额预算的紧凑展示（如 150 万），仅用于统计卡等空间有限处。 */
export function MoneyCompact({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return <span className="text-ink-faint">—</span>;
  }
  if (value >= 100_000_000) return <span>{Math.round(value / 1_000_000) / 100} 亿</span>;
  if (value >= 10_000) return <span>{Math.round(value / 10_000)} 万</span>;
  return <Money value={value} />;
}

export function DateText({ value, className }: { value?: string | null; className?: string }) {
  return <span className={cn("tabular-nums", className)}>{formatDate(value)}</span>;
}
