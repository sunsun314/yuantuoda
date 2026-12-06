import type { ReactNode } from "react";
import { cn } from "@/components/cn";

export function FilterBar({
  children,
  actions,
  className,
}: {
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("card mb-4 flex flex-wrap items-end gap-3 px-4 py-3", className)}>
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
      <span className="text-[12px] leading-4 text-ink-muted">{label}</span>
      {children}
    </label>
  );
}
