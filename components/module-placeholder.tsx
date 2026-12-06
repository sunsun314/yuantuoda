import type { ReactNode } from "react";

export function ModulePlaceholder({
  title,
  description,
  emptyTitle,
  emptyDescription,
  action,
}: {
  title: string;
  description: ReactNode;
  emptyTitle: string;
  emptyDescription: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          <p className="mt-1 max-w-3xl text-[13px] leading-6 text-ink-muted">{description}</p>
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>

      <div className="mt-4 rounded-card border border-dashed border-line bg-surface/60">
        <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-faint">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </span>
          <p className="mt-3 text-[14px] font-medium text-ink">{emptyTitle}</p>
          <p className="mt-1 max-w-lg text-[13px] leading-5 text-ink-muted">{emptyDescription}</p>
        </div>
      </div>
    </div>
  );
}
