"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/button";
import { useToast } from "@/components/toast";
import { getNoticeDebug } from "@/lib/actions/notice-debug";

export function NoticeDebugAction({
  noticeId,
  title,
}: {
  noticeId: string;
  title: string;
}) {
  const { show } = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const openDialog = async () => {
    setOpen(true);
    setLoading(true);
    setError(null);
    setData(null);
    try {
      const result = await getNoticeDebug({ id: noticeId });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setData(result.data);
    } catch {
      setError("标讯调试信息加载失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  };

  const json = data ? JSON.stringify(data, null, 2) : "";

  const handleCopy = async () => {
    if (!json) return;
    try {
      await navigator.clipboard.writeText(json);
      show("已复制 JSON");
    } catch {
      show("复制失败，请手动选择文本复制", "error");
    }
  };

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        onClick={openDialog}
        title="查看该标讯在数据库中的全部字段（JSON）"
      >
        调试
      </Button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="notice-debug-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <div className="flex max-h-[88vh] w-full max-w-[920px] flex-col overflow-hidden rounded-lg bg-white text-left shadow-card">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
              <div className="min-w-0">
                <h2
                  id="notice-debug-title"
                  className="text-[15px] font-semibold text-ink"
                >
                  调试信息 · 数据库原始字段
                </h2>
                <p className="mt-0.5 truncate text-[11px] text-ink-faint">
                  {title}
                </p>
              </div>
              <button
                type="button"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface"
                onClick={() => setOpen(false)}
                aria-label="关闭调试信息"
              >
                ✕
              </button>
            </div>

            <div className="min-h-[220px] flex-1 overflow-auto bg-surface/40 px-5 py-4">
              {loading ? (
                <div className="space-y-2">
                  {[0, 1, 2, 3, 4].map((index) => (
                    <div
                      key={index}
                      className="h-5 animate-pulse rounded bg-line"
                      style={{ width: `${55 + ((index * 13) % 35)}%` }}
                    />
                  ))}
                </div>
              ) : error ? (
                <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
                  {error}
                </p>
              ) : (
                <pre className="whitespace-pre-wrap break-all font-mono text-[12px] leading-5 text-ink">
                  {json}
                </pre>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3">
              <Button
                variant="secondary"
                onClick={handleCopy}
                disabled={!json || loading}
              >
                复制 JSON
              </Button>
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
