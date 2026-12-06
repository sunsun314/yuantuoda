"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { formatDateTime } from "@/components/format";
import { useToast } from "@/components/toast";
import {
  generateInquiryChecklist,
  getInquiryChecklist,
} from "@/lib/actions/inquiry";
import type {
  InquiryChecklist,
  InquiryChecklistItem,
  InquiryChecklistPriority,
} from "@/lib/types";

const PRIORITY_META: Record<
  InquiryChecklistPriority,
  { label: string; className: string }
> = {
  HIGH: { label: "优先确认", className: "bg-status-danger/10 text-status-danger" },
  MEDIUM: { label: "建议确认", className: "bg-status-warn/10 text-status-warn" },
  LOW: { label: "可选确认", className: "bg-line text-ink-muted" },
};

function priorityMeta(priority: InquiryChecklistPriority) {
  return PRIORITY_META[priority] ?? PRIORITY_META.MEDIUM;
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(textarea);
      return copied;
    } catch {
      return false;
    }
  }
}

function buildCopyAll(checklist: InquiryChecklist): string {
  const lines = checklist.items.map(
    (item, index) => `${index + 1}. ${item.title}\n${item.question}`,
  );
  return [
    "【询价沟通清单】",
    checklist.summary ?? "",
    "",
    ...lines,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function ItemCard({
  item,
  index,
  onCopy,
}: {
  item: InquiryChecklistItem;
  index: number;
  onCopy: (item: InquiryChecklistItem) => void;
}) {
  const meta = priorityMeta(item.priority);
  return (
    <div className="rounded-lg border border-line bg-surface/50 px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-4 ${meta.className}`}
        >
          {meta.label}
        </span>
        <span className="inline-flex items-center rounded bg-brand-soft px-1.5 py-0.5 text-[11px] leading-4 text-brand">
          {item.category}
        </span>
        <span className="min-w-0 text-[13px] font-medium text-ink">
          {index + 1}. {item.title}
        </span>
      </div>

      <p className="mt-1.5 text-[12px] leading-5 text-ink-muted">{item.detail}</p>

      <div className="mt-2 rounded-md border border-line bg-white px-3 py-2">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium tracking-wide text-ink-faint">
            询问话术
          </span>
          <button
            type="button"
            onClick={() => onCopy(item)}
            className="rounded px-1.5 py-0.5 text-[11px] font-medium text-brand hover:bg-brand-soft"
          >
            复制话术
          </button>
        </div>
        <p className="text-[12px] leading-5 text-ink">{item.question}</p>
      </div>
    </div>
  );
}

export function InquiryChecklistPanel({
  opportunityId,
  compact = false,
}: {
  opportunityId: string;
  compact?: boolean;
}) {
  const { show } = useToast();
  const [checklist, setChecklist] = useState<InquiryChecklist | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [open, setOpen] = useState(!compact);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);

    getInquiryChecklist({ opportunityId })
      .then((result) => {
        if (!alive) return;
        if (result.ok) setChecklist(result.data);
        else setError(result.error);
      })
      .catch(() => {
        if (alive) setError("询价沟通清单加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [opportunityId, reloadToken]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const handleGenerate = useCallback(async () => {
    setGenerating(true);
    setError(null);
    try {
      const user = readDemoUser();
      const result = await generateInquiryChecklist({
        opportunityId,
        actorId: user?.id,
      });
      if (result.ok) {
        setChecklist(result.data);
        setOpen(true);
        show(
          `已生成 ${result.data.items.length} 项询价确认要点${
            result.data.source === "AI" ? "" : "（规则兜底）"
          }`,
        );
      } else {
        setError(result.error);
        show(result.error, "error");
      }
    } catch {
      setError("询价沟通清单生成失败，请稍后重试");
      show("询价沟通清单生成失败，请稍后重试", "error");
    } finally {
      setGenerating(false);
    }
  }, [opportunityId, show]);

  const handleCopyOne = useCallback(
    async (item: InquiryChecklistItem) => {
      const ok = await copyText(item.question);
      show(ok ? "话术已复制" : "复制失败，请手动选择文本", ok ? "success" : "error");
    },
    [show],
  );

  const handleCopyAll = useCallback(async () => {
    if (!checklist) return;
    const ok = await copyText(buildCopyAll(checklist));
    show(ok ? "全部话术已复制" : "复制失败，请手动选择文本", ok ? "success" : "error");
  }, [checklist, show]);

  const sourceBadge = useMemo(() => {
    if (!checklist) return null;
    if (checklist.source === "AI") {
      return (
        <span className="inline-flex items-center gap-1 rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium leading-4 text-brand">
          <span className="h-1.5 w-1.5 rounded-full bg-brand" />
          AI 生成
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded bg-status-warn/10 px-1.5 py-0.5 text-[11px] font-medium leading-4 text-status-warn">
        <span className="h-1.5 w-1.5 rounded-full bg-status-warn" />
        规则兜底
      </span>
    );
  }, [checklist]);

  if (loading) {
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

  if (error && !checklist) {
    return (
      <section className="card mb-4 flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div>
          <div className="text-[13px] font-medium text-ink">询价沟通清单</div>
          <p className="mt-1 text-[12px] text-status-danger">{error}</p>
        </div>
        <Button size="sm" variant="secondary" onClick={reload}>
          重试
        </Button>
      </section>
    );
  }

  if (!checklist) {
    return (
      <section className="card mb-4 border-dashed px-5 py-5">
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
              <span className="text-[14px] font-medium text-ink">AI 询价沟通清单</span>
            </div>
            <p className="mt-2 max-w-2xl text-[12px] leading-5 text-ink-muted">
              发送询价前，让大模型根据标讯解析结果和采购清单，梳理需要和供应商确认的规格、数量、交期、验收、税费等细节，并生成可直接复制的话术。
            </p>
          </div>
          <Button onClick={handleGenerate} disabled={generating}>
            {generating ? "AI 梳理中…" : "AI 生成沟通清单"}
          </Button>
        </div>
      </section>
    );
  }

  const visibleItems = open
    ? showAll
      ? checklist.items
      : checklist.items.slice(0, 4)
    : checklist.items.slice(0, 1);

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
            <h2 className="text-[14px] font-semibold text-ink">AI 询价沟通清单</h2>
            {sourceBadge}
            <span className="text-[12px] text-ink-muted">
              {checklist.items.length} 项 · {formatDateTime(checklist.generatedAt)}
            </span>
          </div>
          {checklist.summary ? (
            <p className="mt-1.5 max-w-3xl text-[12px] leading-5 text-ink-muted">
              {checklist.summary}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {checklist.items.length > 0 ? (
            <Button variant="secondary" size="sm" onClick={handleCopyAll}>
              复制全部话术
            </Button>
          ) : null}
          <Button variant="secondary" size="sm" onClick={handleGenerate} disabled={generating}>
            {generating ? "AI 梳理中…" : "重新生成"}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setOpen((value) => !value)}>
            {open ? "收起" : "展开查看"}
          </Button>
        </div>
      </div>

      <div className="px-5 py-4">
        {!open ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="w-full rounded-lg border border-dashed border-line bg-surface/50 px-4 py-3 text-left text-[12px] leading-5 text-ink-muted hover:border-brand hover:text-ink"
          >
            已梳理 {checklist.items.length} 项需要和供应商确认的细节，点击展开查看话术。
            {checklist.items[0] ? ` 首项：${checklist.items[0].title}` : ""}
          </button>
        ) : (
          <>
            {error ? (
              <p className="mb-2 text-[12px] text-status-danger">{error}</p>
            ) : null}
            <div className="grid gap-2 lg:grid-cols-2">
              {visibleItems.map((item, index) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  index={index}
                  onCopy={handleCopyOne}
                />
              ))}
            </div>
            {checklist.items.length > 4 ? (
              <div className="mt-3 flex justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAll((value) => !value)}
                >
                  {showAll
                    ? "收起，只看前 4 项"
                    : `展开全部 ${checklist.items.length} 项`}
                </Button>
              </div>
            ) : null}
            <p className="mt-3 text-[11px] leading-5 text-ink-faint">
              话术由模型基于当前标讯信息生成，发送前请结合与供应商的实际沟通情况调整；报价口径仍以采购文件和最终合同为准。
            </p>
          </>
        )}
      </div>
    </section>
  );
}
