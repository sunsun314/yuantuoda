"use client";

import { Button } from "@/components/button";
import type { MarginAdvice } from "@/lib/margin-advice";

export function MarginAdviceCard({
  advice,
  loading,
  locked,
  onApply,
  onRefresh,
}: {
  advice: MarginAdvice | null;
  loading: boolean;
  locked: boolean;
  onApply: (percent: number) => void;
  onRefresh: () => void;
}) {
  return (
    <aside className="rounded-card border border-line bg-surface/70 px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-medium text-ink">毛利率推荐</p>
        {advice ? (
          <span
            className={
              advice.source === "AI"
                ? "rounded-md bg-status-ok/10 px-2 py-0.5 text-[11px] font-medium text-status-ok"
                : "rounded-md bg-status-warn/10 px-2 py-0.5 text-[11px] font-medium text-status-warn"
            }
          >
            {advice.source === "AI" ? "AI 推荐" : "规则基准"}
          </span>
        ) : null}
      </div>
      {loading && !advice ? (
        <p className="mt-2 text-[12px] leading-5 text-ink-muted">
          正在根据招标方、付款周期、商品、地点、供应商和毛利率规则推荐…
        </p>
      ) : advice ? (
        <>
          <p className="mt-2 text-[20px] font-semibold tabular-nums text-ink">
            {advice.marginPercent.toFixed(1)}%
          </p>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">{advice.reason}</p>
          <div className="mt-3 flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={locked || loading}
              onClick={() => onApply(advice.marginPercent)}
            >
              填入
            </Button>
            <Button size="sm" variant="secondary" disabled={loading} onClick={onRefresh}>
              {loading ? "推荐中…" : "重新推荐"}
            </Button>
          </div>
        </>
      ) : (
        <p className="mt-2 text-[12px] leading-5 text-ink-muted">暂时没有毛利率推荐。</p>
      )}
    </aside>
  );
}
