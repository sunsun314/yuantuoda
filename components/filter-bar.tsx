import type { ReactNode } from "react";
import { cn } from "@/components/cn";

export function FilterBar({
  children,
  actions,
  className,
  nowrap = false,
}: {
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
  nowrap?: boolean;
}) {
  return (
    <div
      className={cn(
        "card mb-4 flex items-end gap-3 px-4 py-3",
        nowrap ? "flex-nowrap" : "flex-wrap",
        className,
      )}
    >
      {children}
      {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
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
