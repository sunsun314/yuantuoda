"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/button";
import {
  canViewBidReviewAdvice,
  readDemoUser,
} from "@/components/demo-user";
import { formatDate, formatDateTime } from "@/components/format";
import { MarkdownContent } from "@/components/markdown-content";
import { useToast } from "@/components/toast";
import { useDemoUser } from "@/components/use-demo-user";
import {
  generateBidReviewAdvice,
  getLatestBidReviewAdvice,
} from "@/lib/actions/bid-review-advice";
import type { BidReviewAdviceReport } from "@/lib/types";

export function BidReviewAdvicePanel() {
  const { show } = useToast();
  const user = useDemoUser();
  const canView = canViewBidReviewAdvice(user?.role);
  const [report, setReport] = useState<BidReviewAdviceReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [copying, setCopying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canView) return;
    let alive = true;
    setLoading(true);
    getLatestBidReviewAdvice({ actorId: readDemoUser()?.id })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          setReport(result.data);
        } else if (result.code !== "FORBIDDEN") {
          setError(result.error);
        }
      })
      .catch(() => {
        if (alive) setError("复盘建议加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [canView]);

  if (!canView) return null;

  const generate = async () => {
    setGenerating(true);
    setError(null);
    try {
      const currentUser = readDemoUser();
      const result = await generateBidReviewAdvice({ actorId: currentUser?.id });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setReport(result.data);
      show(
        result.data.source === "AI"
          ? "AI 复盘建议已生成"
          : "已生成规则兜底建议",
      );
    } catch {
      setError("生成复盘建议失败，请稍后重试");
    } finally {
      setGenerating(false);
    }
  };

  const copy = async () => {
    if (!report) return;
    setCopying(true);
    try {
      await navigator.clipboard.writeText(report.content);
      show("建议已复制");
    } catch {
      show("复制失败，请手动选择文本复制", "error");
    } finally {
      setCopying(false);
    }
  };

  return (
    <section className="card mb-4 px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold text-ink">AI 复盘建议</h2>
            {report ? (
              <span className="inline-flex h-5 items-center rounded bg-surface px-2 text-[10px] font-medium text-ink-muted">
                {report.source === "AI" ? "AI 生成" : "规则兜底"}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">
            基于最近 2 周已复盘的成功/失败案例及成交反馈信息自动生成，仅供人工参考，不会修改 Skill 规则。
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {report ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={copy}
              disabled={copying || generating}
            >
              {copying ? "复制中…" : "复制建议"}
            </Button>
          ) : null}
          <Button size="sm" onClick={generate} disabled={generating || loading}>
            {generating
              ? "分析中…"
              : report
                ? "重新生成"
                : "生成建议"}
          </Button>
        </div>
      </div>

      {error ? (
        <p className="mt-3 rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
          {error}
        </p>
      ) : null}

      {report ? (
        <div className="mt-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-faint">
            <span>
              分析区间：{formatDate(report.periodStart)} ~ {formatDate(report.periodEnd)}
            </span>
            <span>
              成功 {report.successCount} 条 · 失败 {report.failedCount} 条 · 异常{" "}
              {report.exceptionCount} 条
            </span>
            <span>含反馈信息 {report.feedbackCount} 条</span>
            <span>生成于 {formatDateTime(report.createdAt)}</span>
            {report.generatedByName ? <span>生成人 {report.generatedByName}</span> : null}
          </div>
          <div className="mt-3 rounded-md border border-line bg-surface/40 px-4 py-3">
            <MarkdownContent content={report.content} />
          </div>
        </div>
      ) : (
        <p className="mt-3 rounded-md border border-dashed border-line bg-surface/60 px-3 py-3 text-[12px] text-ink-muted">
          {loading
            ? "正在加载复盘建议…"
            : "还没有生成复盘建议。点击右上角「生成建议」，系统会读取最近 2 周的成交反馈并生成一段文本建议。"}
        </p>
      )}
    </section>
  );
}
