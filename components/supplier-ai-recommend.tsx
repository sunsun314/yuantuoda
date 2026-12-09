"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { formatDateTime } from "@/components/format";
import { useToast } from "@/components/toast";
import {
  getSupplierRecommendation,
  recommendSuppliersWithAi,
} from "@/lib/actions/supplier";
import type {
  SupplierRecommendItem,
  SupplierRecommendation,
} from "@/lib/supplier-recommend";

function RecommendRow({
  item,
  selected,
  onSelect,
}: {
  item: SupplierRecommendItem;
  selected: boolean;
  onSelect?: (item: SupplierRecommendItem) => void;
}) {
  return (
    <div className="rounded-lg border border-line bg-surface/50 px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-brand px-1.5 text-[11px] font-semibold leading-none text-white">
          {item.rank}
        </span>
        <span className="min-w-0 text-[13px] font-medium text-ink">{item.name}</span>
        {onSelect ? (
          <button
            type="button"
            onClick={() => onSelect(item)}
            disabled={selected}
            className="ml-auto rounded px-1.5 py-0.5 text-[11px] font-medium text-brand hover:bg-brand-soft disabled:cursor-default disabled:text-ink-faint"
          >
            {selected ? "已在候选" : "加入询价候选"}
          </button>
        ) : null}
      </div>

      <p className="mt-1.5 text-[12px] leading-5 text-ink-muted">{item.reason}</p>

      {item.risk ? (
        <p className="mt-1 text-[12px] leading-5 text-status-warn">风险：{item.risk}</p>
      ) : null}
    </div>
  );
}

export function SupplierAiRecommendPanel({
  opportunityId,
  selectedIds,
  onSelect,
}: {
  opportunityId: string;
  selectedIds?: Set<string>;
  onSelect?: (item: SupplierRecommendItem) => void;
}) {
  const { show } = useToast();
  const [recommendation, setRecommendation] = useState<SupplierRecommendation | null>(null);
  const [generating, setGenerating] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoadingSaved(true);
    getSupplierRecommendation({ opportunityId })
      .then((result) => {
        if (!alive) return;
        if (result.ok && result.data) {
          setRecommendation(result.data);
          setOpen(true);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setLoadingSaved(false);
      });
    return () => {
      alive = false;
    };
  }, [opportunityId]);

  const handleGenerate = useCallback(async () => {
    setGenerating(true);
    setError(null);
    try {
      const user = readDemoUser();
      const result = await recommendSuppliersWithAi({
        opportunityId,
        actorId: user?.id,
      });
      if (result.ok) {
        setRecommendation(result.data);
        setOpen(true);
        show(
          `已推荐 ${result.data.items.length} 家供应商${
            result.data.source === "AI" ? "" : "（规则兜底）"
          }`,
        );
      } else {
        setError(result.error);
        show(result.error, "error");
      }
    } catch {
      setError("供应商推荐失败，请稍后重试");
      show("供应商推荐失败，请稍后重试", "error");
    } finally {
      setGenerating(false);
    }
  }, [opportunityId, show]);

  const handleSelect = useCallback(
    (item: SupplierRecommendItem) => {
      onSelect?.(item);
    },
    [onSelect],
  );

  const sourceBadge = recommendation ? (
    recommendation.source === "AI" ? (
      <span className="inline-flex items-center gap-1 rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium leading-4 text-brand">
        <span className="h-1.5 w-1.5 rounded-full bg-brand" />
        AI 推荐
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 rounded bg-status-warn/10 px-1.5 py-0.5 text-[11px] font-medium leading-4 text-status-warn">
        <span className="h-1.5 w-1.5 rounded-full bg-status-warn" />
        规则兜底
      </span>
    )
  ) : null;

  if (loadingSaved) {
    return (
      <section className="card mb-4 px-5 py-4">
        <div className="h-4 w-52 animate-pulse rounded bg-line" />
        <div className="mt-3 grid gap-2 lg:grid-cols-2">
          {[0, 1].map((index) => (
            <div key={index} className="h-24 animate-pulse rounded-lg bg-surface" />
          ))}
        </div>
      </section>
    );
  }

  if (!recommendation) {
    return (
      <section className="card mb-4 border-dashed px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-brand-soft text-brand">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="m12 3 1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Z"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                  />
                  <path d="m18 15 .9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9L18 15Z" fill="currentColor" />
                </svg>
              </span>
              <span className="text-[14px] font-medium text-ink">AI 供应商推荐</span>
            </div>
            <p className="mt-2 max-w-2xl text-[12px] leading-5 text-ink-muted">
              先根据「供应商选择依据」确定每个商品的货品来源（优先附近集散地，其次产地），
              再按来源地查询供应商并推荐。只使用结构化信号，不读取资质文件和图片内容。
            </p>
            {error ? <p className="mt-1.5 text-[12px] text-status-danger">{error}</p> : null}
          </div>
          <Button onClick={handleGenerate} disabled={generating}>
            {generating ? "AI 推荐中…" : "AI 推荐供应商"}
          </Button>
        </div>
      </section>
    );
  }

  const items = open ? recommendation.items : recommendation.items.slice(0, 3);

  return (
    <section className="card mb-4 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-brand-soft text-brand">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="m12 3 1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Z"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
                <path d="m18 15 .9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9L18 15Z" fill="currentColor" />
              </svg>
            </span>
            <h2 className="text-[14px] font-semibold text-ink">AI 供应商推荐</h2>
            {sourceBadge}
            <span className="text-[12px] text-ink-muted">
              {recommendation.items.length} 家 · {formatDateTime(recommendation.generatedAt)}
            </span>
          </div>
          <p className="mt-1.5 max-w-3xl text-[12px] leading-5 text-ink-muted">
            {recommendation.summary}
          </p>
          {recommendation.sourcing && recommendation.sourcing.length > 0 ? (
            <div className="mt-2 rounded-md border border-line bg-surface/50 px-3 py-2">
              <div className="text-[11px] font-medium text-ink-faint">
                阶段 1 · 货品来源（固定规则）
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {recommendation.sourcing.map((item) => (
                  <span
                    key={`${item.product}-${item.location ?? item.typeLabel}`}
                    className="inline-flex max-w-full items-center gap-1 rounded bg-white px-2 py-1 text-[11px] leading-4 text-ink-muted ring-1 ring-line"
                    title={item.reason}
                  >
                    <span className="font-medium text-ink">{item.product}</span>
                    <span className="text-ink-faint">→</span>
                    <span>{item.typeLabel}</span>
                    {item.location ? (
                      <span className="truncate">：{item.location}</span>
                    ) : null}
                  </span>
                ))}
              </div>
              <div className="mt-1 text-[10px] leading-4 text-ink-faint">
                阶段 1 使用固定规则；阶段 2 的推荐规则由「供应商匹配」Skill 管理。
              </div>
            </div>
          ) : null}
          {recommendation.note ? (
            <p className="mt-1 text-[11px] leading-4 text-ink-faint">
              {recommendation.note}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={handleGenerate} disabled={generating}>
            {generating ? "AI 推荐中…" : "重新推荐"}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setOpen((value) => !value)}>
            {open ? "收起" : "展开查看"}
          </Button>
        </div>      </div>

      <div className="px-5 py-4">
        {error ? <p className="mb-2 text-[12px] text-status-danger">{error}</p> : null}
        <div className="grid gap-2 lg:grid-cols-2">
          {items.map((item) => (
            <RecommendRow
              key={item.supplierId}
              item={item}
              selected={selectedIds?.has(item.supplierId) ?? false}
              onSelect={onSelect ? handleSelect : undefined}
            />
          ))}
        </div>
        {recommendation.items.length > 3 && !open ? (
          <div className="mt-3 flex justify-center">
            <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
              展开全部 {recommendation.items.length} 家
            </Button>
          </div>
        ) : null}
        <p className="mt-3 text-[11px] leading-5 text-ink-faint">
          推荐基于结构化信号生成，未读取资质文件与图片，也不使用营业执照有效期；采用前请人工核验交付能力。
        </p>
      </div>
    </section>
  );
}
