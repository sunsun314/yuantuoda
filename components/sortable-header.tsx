import Link from "next/link";

import { cn } from "@/components/cn";

export type SortDirection = "asc" | "desc";

/** 可点击排序的列表表头：上下箭头显示当前方向，点击切换排序。 */
export function SortableHeader({
  label,
  href,
  direction,
  className,
}: {
  label: string;
  href: string;
  direction: SortDirection | null;
  className?: string;
}) {
  const nextLabel =
    direction === "asc"
      ? "点击按截止时间降序"
      : direction === "desc"
        ? "点击按截止时间升序"
        : "点击按截止时间升序";
  return (
    <Link
      href={href}
      title={nextLabel}
      aria-label={`${label}，${nextLabel}`}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap transition-colors hover:text-ink",
        direction ? "text-ink" : "text-ink-muted",
        className,
      )}
    >
      <span>{label}</span>
      <span
        aria-hidden="true"
        className="inline-flex flex-col items-center justify-center leading-none"
      >
        <span
          className={cn(
            "text-[8px] leading-[8px]",
            direction === "asc" ? "text-brand" : "text-ink-faint/60",
          )}
        >
          ▲
        </span>
        <span
          className={cn(
            "-mt-[1px] text-[8px] leading-[8px]",
            direction === "desc" ? "text-brand" : "text-ink-faint/60",
          )}
        >
          ▼
        </span>
      </span>
    </Link>
  );
}
