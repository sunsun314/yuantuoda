"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { Money } from "@/components/money";
import { useToast } from "@/components/toast";
import { approveApproval } from "@/lib/actions/approval";

export function ApprovalCorrectionButton({
  approvalId,
  title,
  cost,
  onSuccess,
}: {
  approvalId: string;
  title: string;
  cost: {
    goodsCost: number;
    freightCost: number;
    taxCost: number;
    otherCost: number;
    targetMargin: number;
  };
  onSuccess: () => void;
}) {
  const { show } = useToast();
  const [open, setOpen] = useState(false);
  const [goodsCost, setGoodsCost] = useState(String(cost.goodsCost));
  const [freightCost, setFreightCost] = useState(String(cost.freightCost));
  const [taxCost, setTaxCost] = useState(String(cost.taxCost));
  const [otherCost, setOtherCost] = useState(String(cost.otherCost));
  const [marginPercent, setMarginPercent] = useState(
    String(Math.round(cost.targetMargin * 10000) / 100),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setGoodsCost(String(cost.goodsCost));
    setFreightCost(String(cost.freightCost));
    setTaxCost(String(cost.taxCost));
    setOtherCost(String(cost.otherCost));
    setMarginPercent(
      String(Math.round(cost.targetMargin * 10000) / 100),
    );
    setError(null);
  }, [cost, open]);

  const toNumber = (value: string) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  };

  const landed =
    toNumber(goodsCost) +
    toNumber(freightCost) +
    toNumber(taxCost) +
    toNumber(otherCost);
  const marginPct = Math.min(Math.max(Number(marginPercent) || 0, 0), 90);
  const margin = marginPct / 100;
  const suggested =
    landed > 0 ? landed / (1 - margin) : 0;

  const submit = async () => {
    const user = readDemoUser();
    if (!user) {
      setError("请先登录后再操作");
      return;
    }
    const rawMargin = Number(marginPercent);
    if (!Number.isFinite(rawMargin) || rawMargin < 0 || rawMargin > 90) {
      setError("目标毛利率需在 0–90% 之间");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const result = await approveApproval({
        approvalId,
        actorId: user.id,
        cost: {
          goodsCost: toNumber(goodsCost),
          freightCost: toNumber(freightCost),
          taxCost: toNumber(taxCost),
          otherCost: toNumber(otherCost),
          targetMargin: margin,
        },
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      show("已更正核价并通过");
      setOpen(false);
      onSuccess();
    } catch {
      setError("更正失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        更正数据
      </Button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="approval-correction-title"
        >
          <div className="flex max-h-[90vh] w-full max-w-[600px] flex-col overflow-hidden rounded-lg bg-white text-left shadow-card">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
              <div className="min-w-0">
                <h2
                  id="approval-correction-title"
                  className="text-[15px] font-semibold text-ink"
                >
                  更正核价
                </h2>
                <p className="mt-0.5 max-w-[480px] truncate text-[11px] text-ink-faint">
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

            <div className="overflow-y-auto px-5 py-4">
              <p className="text-[12px] leading-5 text-ink-muted">
                填写负责人更正后的成本数据，提交后将直接通过审批、锁定投标价并推进为「已定价」。
              </p>

              {error ? (
                <p className="mt-3 rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
                  {error}
                </p>
              ) : null}

              <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-ink">货值</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    className="input tabular-nums"
                    value={goodsCost}
                    onChange={(event) => setGoodsCost(event.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-ink">运费</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    className="input tabular-nums"
                    value={freightCost}
                    onChange={(event) => setFreightCost(event.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-ink">税费</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    className="input tabular-nums"
                    value={taxCost}
                    onChange={(event) => setTaxCost(event.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-ink">其他费用</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    className="input tabular-nums"
                    value={otherCost}
                    onChange={(event) => setOtherCost(event.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-ink">
                    目标毛利率（%）
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    step="0.1"
                    className="input tabular-nums"
                    value={marginPercent}
                    onChange={(event) => setMarginPercent(event.target.value)}
                  />
                </label>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 rounded-card border border-line bg-surface/60 px-4 py-3">
                <div>
                  <p className="text-[12px] text-ink-muted">更正后落地成本</p>
                  <Money
                    value={landed}
                    className="mt-1 block text-[18px] font-semibold text-ink"
                  />
                </div>
                <div>
                  <p className="text-[12px] text-ink-muted">更正后建议报价</p>
                  <Money
                    value={suggested}
                    className="mt-1 block text-[18px] font-semibold text-brand"
                  />
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3">
              <Button
                variant="secondary"
                onClick={() => setOpen(false)}
                disabled={saving}
              >
                取消
              </Button>
              <Button onClick={submit} disabled={saving}>
                {saving ? "提交中…" : "更正通过"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
