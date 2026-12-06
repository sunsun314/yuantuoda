"use client";

import Link from "next/link";
import { Button, buttonClass } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { formatDateTime } from "@/components/format";
import { Money } from "@/components/money";
import type { QuoteRecommendationItem } from "@/components/quote-types";
import { cn } from "@/components/cn";
import type { QuoteAdvice } from "@/lib/types";

export function QuoteRecommendation({
  items,
  loading,
  error,
  opportunityId,
  adoptingId,
  onAdopt,
  advice,
  adviceLoading,
  adviceError,
  onRefreshAdvice,
}: {
  items: QuoteRecommendationItem[];
  loading: boolean;
  error: string | null;
  opportunityId: string;
  adoptingId: string | null;
  onAdopt: (quoteId: string) => void;
  advice: QuoteAdvice | null;
  adviceLoading: boolean;
  adviceError: string | null;
  onRefreshAdvice: () => void;
}) {
  const ruleRecommendedId =
    items.find((item) => item.recommended)?.id ?? null;
  const adviceRecommendedId =
    advice?.recommendedQuoteId &&
    items.some((item) => item.id === advice.recommendedQuoteId)
      ? advice.recommendedQuoteId
      : null;
  const recommendedId = adviceRecommendedId ?? ruleRecommendedId;
  const recommendedItem = items.find((item) => item.id === recommendedId) ?? null;
  const recommendedAdvice =
    advice?.items.find((item) => item.quoteId === recommendedId) ?? null;
  const isAiAdvice = advice?.source === "AI";

  return (
    <section className="space-y-4">
      <div className="card px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[14px] font-semibold text-ink">最终报价推荐</h2>
              <span className="rounded-md bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">
                规则评分
              </span>
              {advice ? (
                <span
                  className={cn(
                    "rounded-md px-2 py-0.5 text-[11px] font-medium",
                    isAiAdvice
                      ? "bg-status-ok/10 text-status-ok"
                      : "bg-status-warn/10 text-status-warn",
                  )}
                >
                  {isAiAdvice ? "AI 综合建议" : "规则兜底"}
                </span>
              ) : adviceLoading ? (
                <span className="rounded-md bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                  AI 分析中
                </span>
              ) : null}
            </div>
            <p className="mt-1 max-w-2xl text-[12px] leading-5 text-ink-muted">
              规则评分先给出候选排序，AI 再结合项目、报价、交期、资质与风险给出最终建议；确认采用后再进入成本卡。
            </p>
          </div>
          <Link
            href={`/opportunities/${opportunityId}/quotes`}
            className={buttonClass({ variant: "secondary", size: "sm" })}
          >
            查看 / 编辑报价
          </Link>
        </div>
      </div>

      {error ? (
        <div className="card px-4 py-3 text-[13px] text-status-danger">{error}</div>
      ) : null}

      {adviceLoading && !advice ? (
        <div className="card border-brand/25 bg-brand-soft/25 px-5 py-4">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-brand" />
            <span className="text-[13px] font-medium text-ink">
              AI 正在综合分析报价…
            </span>
            <span className="text-[12px] text-ink-muted">
              比较价格、交期、资质与履约风险
            </span>
          </div>
          <div className="mt-3 space-y-2">
            <div className="h-3 w-3/4 animate-pulse rounded bg-line" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-line" />
          </div>
        </div>
      ) : advice ? (
        <div className="card border-brand/25 bg-brand-soft/25 px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium leading-4",
                    isAiAdvice
                      ? "bg-status-ok/10 text-status-ok"
                      : "bg-status-warn/10 text-status-warn",
                  )}
                >
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      isAiAdvice ? "bg-status-ok" : "bg-status-warn",
                    )}
                  />
                  {isAiAdvice ? "AI 综合建议" : "规则兜底"}
                </span>
                <span className="text-[11px] text-ink-faint">
                  {formatDateTime(advice.generatedAt)}
                  {advice.model ? ` · ${advice.model}` : ""}
                </span>
              </div>
              <div className="mt-1.5 text-[13px] font-medium text-ink">
                {recommendedItem
                  ? `推荐 ${recommendedItem.supplierName} · ${
                      recommendedItem.quoteNo ?? recommendedItem.id
                    }`
                  : "暂未给出推荐"}
              </div>
              <p className="mt-1 max-w-3xl text-[12px] leading-5 text-ink-muted">
                {advice.summary}
              </p>
              {recommendedAdvice?.risk ? (
                <p className="mt-1 text-[12px] leading-5 text-status-warn">
                  风险提示：{recommendedAdvice.risk}
                </p>
              ) : null}
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={onRefreshAdvice}
              disabled={adviceLoading}
            >
              {adviceLoading ? "AI 分析中…" : "重新分析"}
            </Button>
          </div>
        </div>
      ) : adviceError ? (
        <div className="card flex flex-wrap items-center justify-between gap-3 border-status-warn/30 bg-status-warn/5 px-4 py-3">
          <div>
            <div className="text-[13px] font-medium text-ink">AI 综合建议暂不可用</div>
            <p className="mt-0.5 text-[12px] text-ink-muted">
              {adviceError}，仍可参考下方规则评分结果。
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={onRefreshAdvice}>
            重试
          </Button>
        </div>
      ) : null}

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((index) => (
            <div key={index} className="card h-[96px] animate-pulse bg-white" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="card">
          <EmptyState
            title="还没有可用于推荐的报价"
            description="先到「询价与报价」录入至少一家有效报价，系统会自动给出推荐。"
            action={
              <Link href={`/opportunities/${opportunityId}/quotes`} className={buttonClass()}>
                去录入报价
              </Link>
            }
          />
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item, index) => {
            const isRecommended = item.id === recommendedId;
            const itemAdvice =
              advice?.items.find((row) => row.quoteId === item.id) ?? null;
            const isRuleTop = item.recommended && !isRecommended;

            return (
              <div
                key={item.id}
                className={cn(
                  "card flex flex-wrap items-start justify-between gap-4 px-5 py-4",
                  isRecommended && "border-brand/40 bg-brand-soft/20",
                )}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[13px] font-semibold",
                      isRecommended
                        ? "bg-brand text-white"
                        : "bg-surface text-ink-muted",
                    )}
                  >
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-medium text-ink">
                        {item.supplierName}
                      </span>
                      {isRecommended ? (
                        <span className="rounded-md bg-brand px-2 py-0.5 text-[11px] font-medium text-white">
                          {isAiAdvice ? "AI 推荐" : "推荐"}
                        </span>
                      ) : isRuleTop ? (
                        <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] text-ink-muted">
                          规则分最高
                        </span>
                      ) : null}
                      <span className="text-[11px] text-ink-faint">
                        {item.quoteNo ?? "—"}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-muted">
                      <span>
                        落地成本 <Money value={item.finalCost} className="text-[12px] font-medium text-ink" />
                      </span>
                      <span>交期 {item.leadDays === null ? "—" : `${item.leadDays} 天`}</span>
                      <span>综合分 {item.score}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {item.reasons.map((reason) => (
                        <span
                          key={reason}
                          className="rounded bg-surface px-2 py-0.5 text-[11px] text-ink-muted"
                        >
                          {reason}
                        </span>
                      ))}
                    </div>
                    {itemAdvice ? (
                      <p className="mt-1.5 text-[12px] leading-5 text-ink-muted">
                        <span className="font-medium text-ink">AI 判断：</span>
                        {itemAdvice.reason}
                        {itemAdvice.risk ? (
                          <span className="text-status-warn">
                            {" "}
                            风险：{itemAdvice.risk}
                          </span>
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                </div>

                <Button
                  size="sm"
                  variant={isRecommended ? "primary" : "secondary"}
                  disabled={adoptingId !== null}
                  onClick={() => onAdopt(item.id)}
                >
                  {adoptingId === item.id
                    ? "采用中…"
                    : isRecommended
                      ? "采用推荐报价"
                      : "采用该报价"}
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
