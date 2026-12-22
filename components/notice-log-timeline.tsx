"use client";

import { useState } from "react";

import { Button } from "@/components/button";
import { formatDateTime } from "@/components/format";
import { LogFieldDiff } from "@/components/log-field-diff";
import type { OperationLogItem } from "@/components/app-types";
import { toLogItem } from "@/components/view-adapters";
import { listLogs } from "@/lib/actions/log";

function screeningValue(value: unknown): string {
  if (value === "PASSED") return "通过";
  if (value === "FAILED") return "未通过";
  if (value === "UNKNOWN") return "未识别";
  return "未识别";
}

function classificationValue(value: unknown): string {
  if (value === "SIMPLE") return "简单";
  if (value === "COMPLEX") return "复杂";
  if (value === "UNKNOWN") return "未知";
  return String(value ?? "—");
}

function AiStatusDiff({ log }: { log: OperationLogItem }) {
  const before = log.beforeJson ?? {};
  const after = log.afterJson ?? {};
  return (
    <div className="mt-2 grid gap-1 rounded-md bg-surface px-3 py-2 text-[11px] leading-5 text-ink-muted">
      <div>
        AI筛选：{screeningValue(before.aiScreening)} →{" "}
        {screeningValue(after.aiScreening)}
      </div>
      <div>
        AI分类：{classificationValue(before.classification)} →{" "}
        {classificationValue(after.classification)}
      </div>
    </div>
  );
}

export function NoticeLogButton({
  noticeId,
  title,
  appearance = "button",
}: {
  noticeId: string;
  title: string;
  appearance?: "button" | "link";
}) {
  const [open, setOpen] = useState(false);
  const [logs, setLogs] = useState<OperationLogItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openDialog = async () => {
    setOpen(true);
    setLoading(true);
    setError(null);
    try {
      const result = await listLogs({
        bizType: "OPPORTUNITY",
        bizId: noticeId,
        pageSize: 100,
      });
      if (!result.ok) {
        setError(result.error);
        setLogs([]);
        return;
      }
      // 接口按时间倒序返回，时间线按从早到晚展示
      setLogs(result.data.items.map(toLogItem).reverse());
    } catch {
      setError("操作记录加载失败，请稍后重试");
      setLogs([]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {appearance === "link" ? (
        <button
          type="button"
          className="text-[12px] text-brand hover:text-brand-dark"
          onClick={openDialog}
        >
          日志
        </button>
      ) : (
        <Button variant="secondary" onClick={openDialog}>
          操作记录
        </Button>
      )}

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="notice-log-title"
        >
          <div className="flex max-h-[80vh] w-full max-w-[620px] flex-col overflow-hidden rounded-lg bg-white text-left shadow-card">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
              <div className="min-w-0">
                <h2
                  id="notice-log-title"
                  className="text-[15px] font-semibold text-ink"
                >
                  操作记录
                </h2>
                <p className="mt-0.5 max-w-[460px] truncate text-[11px] text-ink-faint">
                  {title}
                </p>
              </div>
              <button
                type="button"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface"
                onClick={() => setOpen(false)}
                aria-label="关闭"
              >
                ✕
              </button>
            </div>

            <div className="min-h-[180px] overflow-y-auto px-5 py-4">
              {loading ? (
                <div className="space-y-4">
                  {[0, 1, 2].map((index) => (
                    <div key={index} className="h-14 animate-pulse rounded bg-surface" />
                  ))}
                </div>
              ) : error ? (
                <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
                  {error}
                </p>
              ) : logs && logs.length > 0 ? (
                <div className="relative space-y-5">
                  <div className="absolute bottom-2 left-[7px] top-2 w-px bg-line" />
                  {logs.map((log) => (
                    <div key={log.id} className="relative pl-6">
                      <span className="absolute left-0 top-1.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-brand shadow" />
                      <div className="text-[11px] text-ink-faint">
                        {formatDateTime(log.createdAt)} · {log.userName}
                      </div>
                      <div className="mt-0.5 text-[13px] font-medium text-ink">
                        {log.actionLabel}
                      </div>
                      <div className="mt-0.5 text-[12px] leading-5 text-ink-muted">
                        {log.summary}
                      </div>
                      {log.action === "notice.update_ai_status" ? (
                        <AiStatusDiff log={log} />
                      ) : log.action === "notice.update" ? (
                        <LogFieldDiff log={log} />
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex h-40 items-center justify-center rounded-md border border-dashed border-line bg-surface/50 text-[12px] text-ink-faint">
                  暂无操作记录
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-end border-t border-line px-5 py-3">
              <Button variant="secondary" onClick={() => setOpen(false)}>
                关闭
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
