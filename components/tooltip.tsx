import type { ReactNode } from "react";
import { cn } from "@/components/cn";

/**
 * 轻量提示：悬停显示说明。
 * 用于置灰按钮（正式版支持 / 门禁缺项），鼠标事件挂在包裹层，不依赖 disabled 元素。
 */
export function Tooltip({
  content,
  children,
  className,
}: {
  content: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn("group relative inline-flex", className)}
      title={typeof content === "string" ? content : undefined}
    >
      {children}
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 hidden w-max max-w-[260px] -translate-x-1/2 rounded-md bg-ink px-2 py-1 text-[12px] leading-5 text-white shadow-card group-hover:block"
      >
        {content}
      </span>
    </span>
  );
}
