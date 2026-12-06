import type { ReactNode } from "react";
import { cn } from "@/components/cn";

export interface SummaryItem {
  label: ReactNode;
  value: ReactNode;
}

export function SummaryGrid({
  items,
  columns = 4,
  className,
}: {
  items: SummaryItem[];
  columns?: 2 | 3 | 4;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "card grid gap-x-6 gap-y-4 px-5 py-4",
        columns === 4 ? "grid-cols-4" : columns === 3 ? "grid-cols-3" : "grid-cols-2",
        className,
      )}
    >
      {items.map((item, index) => (
        <div key={index} className="min-w-0">
          <div className="text-[12px] leading-4 text-ink-muted">{item.label}</div>
          <div className="mt-1 truncate text-[14px] leading-6 text-ink">{item.value}</div>
        </div>
      ))}
    </div>
  );
}
