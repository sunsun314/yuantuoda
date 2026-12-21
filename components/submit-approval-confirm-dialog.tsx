"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/button";
import { Money } from "@/components/money";

/**
 * 业务员提交核价审批前的两步确认。
 * 使用一个弹窗里的连续两个按钮，避免多次系统确认框打断操作。
 */
export function SubmitApprovalConfirmDialog({
  open,
  supplierName,
  landedCost,
  suggestedPrice,
  submitting = false,
  onClose,
  onConfirm,
}: {
  open: boolean;
  supplierName?: string | null;
  landedCost?: number | null;
  suggestedPrice?: number | null;
  submitting?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const [step, setStep] = useState<0 | 1 | 2>(0);

  useEffect(() => {
    if (open) setStep(0);
  }, [open]);

  if (!open) return null;

  const supplierReady = step >= 1;
  const productReady = step >= 2;
  const hasSummary =
    Boolean(supplierName) ||
    (typeof landedCost === "number" && Number.isFinite(landedCost)) ||
    (typeof suggestedPrice === "number" && Number.isFinite(suggestedPrice));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="submit-approval-confirm-title"
    >
      <div className="flex w-full max-w-[560px] flex-col overflow-hidden rounded-lg bg-white text-left shadow-card">
        <div className="flex h-14 items-center justify-between border-b border-line px-5">
          <div>
            <h2
              id="submit-approval-confirm-title"
              className="text-[15px] font-semibold text-ink"
            >
              提交核价审批前确认
            </h2>
            <p className="mt-0.5 text-[11px] text-ink-faint">
              请依次确认以下两项，再提交给投标负责人审批。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="关闭"
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-50"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          {hasSummary ? (
            <div className="grid gap-2 rounded-md border border-line bg-surface/60 px-3.5 py-3 text-[12px] sm:grid-cols-3">
              {supplierName ? (
                <div className="min-w-0 sm:col-span-3">
                  <div className="text-ink-faint">供应商</div>
                  <div className="mt-0.5 break-words text-[13px] font-medium text-ink">
                    {supplierName}
                  </div>
                </div>
              ) : null}
              {typeof landedCost === "number" && Number.isFinite(landedCost) ? (
                <div>
                  <div className="text-ink-faint">落地成本</div>
                  <Money value={landedCost} className="mt-0.5 block text-[13px] font-medium text-ink" />
                </div>
              ) : null}
              {typeof suggestedPrice === "number" && Number.isFinite(suggestedPrice) ? (
                <div>
                  <div className="text-ink-faint">建议报价</div>
                  <Money value={suggestedPrice} className="mt-0.5 block text-[13px] font-medium text-brand" />
                </div>
              ) : null}
            </div>
          ) : null}

          <button
            type="button"
            disabled={submitting || supplierReady}
            onClick={() => setStep(1)}
            className={`flex w-full items-start gap-3 rounded-md border px-3.5 py-3 text-left transition-colors disabled:cursor-default ${
              supplierReady
                ? "border-status-ok/35 bg-status-ok/5"
                : "border-line bg-white hover:border-brand"
            }`}
          >
            <span
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                supplierReady
                  ? "bg-status-ok text-white"
                  : "bg-brand text-white"
              }`}
            >
              {supplierReady ? "✓" : "1"}
            </span>
            <span className="min-w-0">
              <span
                className={`block text-[13px] font-medium ${
                  supplierReady ? "text-status-ok" : "text-ink"
                }`}
              >
                {supplierReady ? "✓ 供应商靠谱" : "供应商靠谱"}
              </span>
              <span className="mt-0.5 block text-[12px] leading-5 text-ink-muted">
                确认所选供应商的资质、报价和供货能力匹配本单。
              </span>
            </span>
          </button>

          <button
            type="button"
            disabled={submitting || !supplierReady || productReady}
            onClick={() => setStep(2)}
            className={`flex w-full items-start gap-3 rounded-md border px-3.5 py-3 text-left transition-colors disabled:cursor-default ${
              productReady
                ? "border-status-ok/35 bg-status-ok/5"
                : supplierReady
                  ? "border-line bg-white hover:border-brand"
                  : "border-line bg-surface/60 opacity-60"
            }`}
          >
            <span
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                productReady
                  ? "bg-status-ok text-white"
                  : supplierReady
                    ? "bg-brand text-white"
                    : "bg-line text-white"
              }`}
            >
              {productReady ? "✓" : "2"}
            </span>
            <span className="min-w-0">
              <span
                className={`block text-[13px] font-medium ${
                  productReady ? "text-status-ok" : "text-ink"
                }`}
              >
                {productReady ? "✓ 产品明细一致" : "产品明细一致"}
              </span>
              <span className="mt-0.5 block text-[12px] leading-5 text-ink-muted">
                确认产品名称、规格、数量、单价与产品明细表、报价内容一致。
              </span>
            </span>
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            取消
          </Button>
          <Button disabled={!productReady || submitting} onClick={onConfirm}>
            {submitting ? "提交中…" : "确认提交核价审批"}
          </Button>
        </div>
      </div>
    </div>
  );
}
