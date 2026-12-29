import type { ReactNode } from "react";
import { cn } from "@/components/cn";

export function FilterBar({
  children,
  secondRow,
  actions,
  className,
  gapClassName,
  nowrap = false,
}: {
  children: ReactNode;
  /** 放在筛选栏第二行（例如时间范围筛选） */
  secondRow?: ReactNode;
  actions?: ReactNode;
  className?: string;
  /** 筛选字段之间的间距，按页面需要调整 */
  gapClassName?: string;
  nowrap?: boolean;
}) {
  return (
    <div className={cn("card mb-4 px-4 py-3", className)}>
      <div
        className={cn(
          "flex items-end",
          nowrap ? "flex-nowrap" : "flex-wrap",
          gapClassName ?? "gap-3",
        )}
      >
        {children}
        {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
      </div>
      {secondRow ? (
        <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-line pt-3">
          {secondRow}
        </div>
      ) : null}
    </div>
  );
}

export function FilterField({
  label,
  children,
  className,
}: {
  label: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("flex flex-col gap-1", className)}>
      <span className="text-[13px] leading-5 text-ink-muted">{label}</span>
      {children}
    </label>
  );
}
