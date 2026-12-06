"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { useToast } from "@/components/toast";
import { BID_REVIEW_OPTIONS } from "@/lib/bid-review";
import { saveBidReview } from "@/lib/actions/bid-review";
import type { BidReviewOutcome, BidReviewSummary } from "@/lib/types";

export function BidReviewButton({
  opportunityId,
  title,
  review,
}: {
  opportunityId: string;
  title: string;
  review: BidReviewSummary | null;
}) {
  const router = useRouter();
  const { show } = useToast();
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<BidReviewOutcome | "">(
    review?.outcome ?? "",
  );
  const [summary, setSummary] = useState(review?.summary ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setOutcome(review?.outcome ?? "");
    setSummary(review?.summary ?? "");
    setError(null);
  }, [open, review]);

  const save = async () => {
    if (!outcome) {
      setError("请选择是否中标");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const user = readDemoUser();
      const result = await saveBidReview({
        opportunityId,
        outcome,
        summary,
        actorId: user?.id,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      show("成交复盘已保存");
      setOpen(false);
      router.refresh();
    } catch {
      setError("保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="whitespace-nowrap text-[11px] text-brand hover:text-brand-dark"
        onClick={() => setOpen(true)}
      >
        {review ? "编辑复盘" : "复盘"}
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bid-review-title"
        >
          <div className="flex w-full max-w-[560px] flex-col overflow-hidden rounded-lg bg-white text-left shadow-card">
            <div className="flex h-14 items-center justify-between border-b border-line px-5">
              <div className="min-w-0">
                <h2
                  id="bid-review-title"
                  className="text-[15px] font-semibold text-ink"
                >
                  成交复盘
                </h2>
                <p className="mt-0.5 max-w-[420px] truncate text-[11px] text-ink-faint">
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

            <div className="space-y-4 px-5 py-4">
              {error ? (
                <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
                  {error}
                </p>
              ) : null}

              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-ink">
                  是否中标
                </span>
                <select
                  className="select w-full"
                  value={outcome}
                  onChange={(event) =>
                    setOutcome(event.target.value as BidReviewOutcome | "")
                  }
                >
                  <option value="">请选择</option>
                  {BID_REVIEW_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-ink">
                  经验总结
                </span>
                <textarea
                  className="min-h-[120px] w-full resize-y rounded-md border border-line bg-white px-3 py-2 text-[13px] leading-5 text-ink placeholder:text-ink-faint focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/10"
                  rows={5}
                  maxLength={2000}
                  value={summary}
                  onChange={(event) => setSummary(event.target.value)}
                  placeholder="记录本项目的投标过程、问题、可复用的经验..."
                />
                <span className="text-right text-[10px] text-ink-faint">
                  {summary.length}/2000
                </span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
              <Button
                variant="secondary"
                onClick={() => setOpen(false)}
                disabled={saving}
              >
                取消
              </Button>
              <Button onClick={save} disabled={saving}>
                {saving ? "保存中…" : "保存"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
