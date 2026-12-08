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
import type { InquiryChecklist } from "@/lib/types";

interface DisplayGroup {
  title: string;
  points: string[];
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

/** 新格式优先；旧格式按条目转成单点分组。 */
function displayGroups(checklist: InquiryChecklist): DisplayGroup[] {
  if (checklist.groups && checklist.groups.length > 0) {
    return checklist.groups.map((group) => ({
      title: group.title,
      points: group.points,
    }));
  }
  return checklist.items.map((item) => ({
    title: item.title,
    points: [item.question],
  }));
}

/** 把一组内的确认点合并为一段话，避免逐条展开。 */
export function mergeGroupPoints(points: string[]): string {
  const cleaned = points
    .map((point) => point.trim().replace(/[。；;，,]+$/g, ""))
    .filter(Boolean);
  if (cleaned.length === 0) return "";
  return `${cleaned.join("；")}。`;
}

/** 生成可一键复制的纯文本清单。 */
export function buildInquiryCopyText(checklist: InquiryChecklist): string {
  const groups = displayGroups(checklist);
  const lines = ["【询价沟通清单】"];
  if (checklist.summary) lines.push(checklist.summary);
  lines.push("");

  groups.forEach((group, groupIndex) => {
    lines.push(`【${groupIndex + 1}. ${group.title}】`);
    lines.push(mergeGroupPoints(group.points));
    lines.push("");
  });

  return lines.join("\n").trim();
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
  const [copying, setCopying] = useState(false);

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
        const groups = displayGroups(result.data).length;
        const points = displayGroups(result.data).reduce(
          (sum, group) => sum + group.points.length,
          0,
        );
        show(
          `已生成 ${groups} 组 / ${points} 条确认点${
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

  const handleCopy = useCallback(async () => {
    if (!checklist) return;
    setCopying(true);
    try {
      const ok = await copyText(buildInquiryCopyText(checklist));
      show(ok ? "询价沟通清单已复制" : "复制失败，请手动选择文本", ok ? "success" : "error");
    } finally {
      setCopying(false);
    }
  }, [checklist, show]);

  const groups = useMemo(
    () => (checklist ? displayGroups(checklist) : []),
    [checklist],
  );
  const pointCount = useMemo(
    () => groups.reduce((sum, group) => sum + group.points.length, 0),
    [groups],
  );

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
              按商品/大类聚合需要和供应商确认的细节，生成可直接复制发送的清单。
            </p>
          </div>
          <Button onClick={handleGenerate} disabled={generating}>
            {generating ? "AI 梳理中…" : "AI 生成沟通清单"}
          </Button>
        </div>
      </section>
    );
  }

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
              {groups.length} 组 / {pointCount} 条 · {formatDateTime(checklist.generatedAt)}
            </span>
          </div>
          {checklist.summary ? (
            <p className="mt-1.5 max-w-3xl text-[12px] leading-5 text-ink-muted">
              {checklist.summary}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button onClick={handleCopy} disabled={copying || groups.length === 0}>
            {copying ? "复制中…" : "一键复制清单"}
          </Button>
          <Button variant="secondary" size="sm" onClick={handleGenerate} disabled={generating}>
            {generating ? "AI 梳理中…" : "重新生成"}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setOpen((value) => !value)}>
            {open ? "收起" : "展开查看"}
          </Button>
        </div>
      </div>

      <div className="px-5 py-4">
        {error ? <p className="mb-2 text-[12px] text-status-danger">{error}</p> : null}
        {!open ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="w-full rounded-lg border border-dashed border-line bg-surface/50 px-4 py-3 text-left text-[12px] leading-5 text-ink-muted hover:border-brand hover:text-ink"
          >
            共 {groups.length} 组、{pointCount} 条确认点，点击展开查看；也可直接一键复制。
          </button>
        ) : groups.length === 0 ? (
          <div className="rounded-md border border-dashed border-line px-4 py-6 text-center text-[12px] text-ink-muted">
            还没有可用的确认点，请点击「重新生成」。
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map((group, groupIndex) => (
              <div key={`${group.title}-${groupIndex}`}>
                <h3 className="text-[13px] font-medium text-ink">
                  {groupIndex + 1}. {group.title}
                </h3>
                <p className="mt-1 text-[12px] leading-5 text-ink-muted">
                  {mergeGroupPoints(group.points)}
                </p>
              </div>
            ))}
            <p className="text-[11px] leading-5 text-ink-faint">
              清单由模型基于当前标讯信息生成，发送前请结合与供应商的实际沟通情况调整。
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
