import type { ReactNode } from "react";
import { cn } from "@/components/cn";
import type { ComplianceItem } from "@/components/cost-types";

/**
 * 合规自检清单：通过绿色、失败红色并展示 hint。
 * 形状对齐 `docs/demo-contracts.md` 第 7 节 ComplianceList。
 */
export function ComplianceList({
  items,
  empty,
  className,
}: {
  items: Array<Pick<ComplianceItem, "key" | "label" | "pass" | "hint">>;
  empty?: ReactNode;
  className?: string;
}) {
  if (items.length === 0) {
    return (
      <p className={cn("text-[12px] leading-5 text-ink-muted", className)}>
        {empty ?? "尚未执行自检"}
      </p>
    );
  }

  const failed = items.filter((item) => !item.pass).length;

  return (
    <ul className={cn("space-y-2", className)}>
      {items.map((item) => (
        <li
          key={item.key}
          className={cn(
            "flex items-start gap-2 rounded-md border px-3 py-2",
            item.pass
              ? "border-status-ok/25 bg-status-ok/5"
              : "border-status-danger/30 bg-status-danger/5",
          )}
        >
          <span
            className={cn(
              "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-white",
              item.pass ? "bg-status-ok" : "bg-status-danger",
            )}
            aria-hidden="true"
          >
            {item.pass ? (
              <svg width="9" height="9" viewBox="0 0 12 12" fill="none">
                <path
                  d="m2.5 6.2 2.2 2.2 4.8-5"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <svg width="8" height="8" viewBox="0 0 12 12" fill="none">
                <path d="m3 3 6 6M9 3 3 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            )}
          </span>
          <div className="min-w-0">
            <p className={cn("text-[13px] leading-5", item.pass ? "text-ink" : "font-medium text-ink")}>
              {item.label}
              <span className={cn("ml-2 text-[11px]", item.pass ? "text-status-ok" : "text-status-danger")}>
                {item.pass ? "通过" : "未通过"}
              </span>
            </p>
            {!item.pass && item.hint ? (
              <p className="mt-0.5 text-[11px] leading-4 text-status-danger">{item.hint}</p>
            ) : null}
          </div>
        </li>
      ))}
      {failed === 0 ? (
        <li className="text-[11px] leading-4 text-status-ok">全部 {items.length} 项自检通过，可标记文件就绪。</li>
      ) : (
        <li className="text-[11px] leading-4 text-status-danger">
          还有 {failed} 项未通过，需处理后重新自检。
        </li>
      )}
    </ul>
  );
}
