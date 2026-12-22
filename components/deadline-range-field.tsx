"use client";

import { useEffect, useState } from "react";

import { cn } from "@/components/cn";

/**
 * 截止日期范围：一个输入框内放开始/结束两个日期，
 * 允许只填前半段或后半段；两端都清空时提交 deadlineRange=all 表示不限日期。
 */
export function DeadlineRangeField({
  initialFrom = "",
  initialTo = "",
  label = "截止时间",
  className = "w-[320px]",
  disabled = false,
  fromName = "deadlineFrom",
  toName = "deadlineTo",
  rangeName = "deadlineRange",
}: {
  initialFrom?: string;
  initialTo?: string;
  label?: string;
  className?: string;
  disabled?: boolean;
  fromName?: string;
  toName?: string;
  /** 清空时提交的“全部”标记字段名；传空字符串表示不提交 */
  rangeName?: string;
}) {
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);

  useEffect(() => {
    setFrom(initialFrom);
    setTo(initialTo);
  }, [initialFrom, initialTo]);

  const cleared = !from && !to;

  return (
    <div
      className={cn(
        "flex flex-col gap-1",
        disabled && "opacity-60",
        className,
      )}
    >
      <span className="text-[12px] leading-4 text-ink-muted">{label}</span>
      <div
        className={cn(
          "flex h-9 w-full items-center gap-1 rounded-md border border-line px-2 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/10",
          disabled ? "bg-surface" : "bg-white",
        )}
      >
        <input
          type="date"
          name={fromName}
          value={from}
          onChange={(event) => setFrom(event.target.value)}
          max={to || undefined}
          disabled={disabled}
          aria-label={`${label}开始`}
          className="h-7 min-w-0 flex-1 border-0 bg-transparent px-0.5 text-[12px] tabular-nums text-ink focus:outline-none disabled:cursor-not-allowed"
        />
        <span className="shrink-0 text-[11px] text-ink-faint">至</span>
        <input
          type="date"
          name={toName}
          value={to}
          onChange={(event) => setTo(event.target.value)}
          min={from || undefined}
          disabled={disabled}
          aria-label={`${label}结束`}
          className="h-7 min-w-0 flex-1 border-0 bg-transparent px-0.5 text-[12px] tabular-nums text-ink focus:outline-none disabled:cursor-not-allowed"
        />
        {!disabled && (from || to) ? (
          <button
            type="button"
            onClick={() => {
              setFrom("");
              setTo("");
            }}
            title="清空日期"
            aria-label="清空日期"
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[13px] text-ink-faint hover:bg-surface hover:text-ink"
          >
            ×
          </button>
        ) : null}
      </div>
      {!disabled && cleared && rangeName ? (
        <input type="hidden" name={rangeName} value="all" />
      ) : null}
    </div>
  );
}
