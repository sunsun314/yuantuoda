"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { Money } from "@/components/money";
import { useToast } from "@/components/toast";
import { reopenFinalPriceApproval } from "@/lib/actions/approval";

/** 撤回已通过的最终核价审批：仅投标负责人/部门负责人使用，原因必填，历史写入操作日志。 */
export function ReopenApprovalDialog({
  opportunityId,
  title,
  cost,
  onClose,
  onApplied,
}: {
  opportunityId: string;
  title: string;
  cost: {
    landedCost: number;
    targetMargin: number;
    suggestedPrice: number;
  } | null;
  onClose: () => void;
  onApplied: () => void;
}) {
  const { show } = useToast();
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const handleConfirm = async () => {
    const trimmed = reason.trim();
    if (!trimmed) {
      setError("请填写修改审批结果的原因");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await reopenFinalPriceApproval({
        opportunityId,
        reason: trimmed,
        actorId: readDemoUser()?.id,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      show("已撤回审批通过，可重新修改并审批");
      onApplied();
      onClose();
    } catch {
      setError("修改审批结果失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reopen-approval-title"
    >
      <div className="flex w-full max-w-[560px] flex-col overflow-hidden rounded-lg bg-white text-left shadow-card">
        <div className="flex h-14 items-center justify-between border-b border-line px-5">
          <div className="min-w-0">
            <h2 id="reopen-approval-title" className="text-[15px] font-semibold text-ink">
              修改审批结果
            </h2>
            <p className="mt-0.5 truncate text-[11px] text-ink-faint">{title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="关闭"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-50"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          <p className="text-[12px] leading-5 text-ink-muted">
            确认后会撤回当前“审批通过”结果：最终确认卡解除签署、已生成的报价文件会被清空，项目回到核实阶段；重新修改并审批通过后，需重新生成报价文件再完成投递。
          </p>

          {cost ? (
            <div className="grid grid-cols-3 gap-2 rounded-md border border-line bg-surface/60 px-3 py-2.5 text-[12px]">
              <div>
                <div className="text-ink-faint">当前落地成本</div>
                <Money
                  value={cost.landedCost}
                  className="mt-0.5 block text-[13px] font-medium text-ink"
                />
              </div>
              <div>
                <div className="text-ink-faint">目标毛利率</div>
                <div className="mt-0.5 text-[13px] font-medium tabular-nums text-ink">
                  {Math.round(cost.targetMargin * 1000) / 10}%
                </div>
              </div>
              <div>
                <div className="text-ink-faint">建议报价</div>
                <Money
                  value={cost.suggestedPrice}
                  className="mt-0.5 block text-[13px] font-medium text-brand"
                />
              </div>
            </div>
          ) : null}

          {error ? (
            <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
              {error}
            </p>
          ) : null}

          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-ink">
              修改原因 <span className="text-status-danger">*</span>
            </span>
            <textarea
              className="input min-h-[84px] py-2 text-[13px]"
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                setError(null);
              }}
              placeholder="请填写需要修改审批结果的原因"
              disabled={saving}
              autoFocus
            />
          </label>
        </div>

        <div className="flex h-14 items-center justify-end gap-2 border-t border-line px-5">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button onClick={() => void handleConfirm()} disabled={saving}>
            {saving ? "处理中…" : "确认修改审批结果"}
          </Button>
        </div>
      </div>
    </div>
  );
}
