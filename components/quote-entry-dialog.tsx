"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/button";
import { useToast } from "@/components/toast";
import type { SupplierOption } from "@/components/quote-data";
import { saveQuote } from "@/components/quote-data";
import type { QuoteSummary } from "@/components/quote-types";

interface QuoteEntryDialogProps {
  mode: "create" | "edit";
  opportunityId: string;
  initial?: QuoteSummary | null;
  suppliers: SupplierOption[];
  onClose: () => void;
  onSaved: () => void;
}

function toDateInput(value: string | null | undefined): string {
  if (!value) return "";
  return value.slice(0, 10);
}

function toNumber(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function QuoteEntryDialog({
  mode,
  opportunityId,
  initial,
  suppliers,
  onClose,
  onSaved,
}: QuoteEntryDialogProps) {
  const { show } = useToast();
  const isDraft = initial?.status === "DRAFT";
  const [supplierId, setSupplierId] = useState(
    initial?.supplierId ?? suppliers[0]?.id ?? "",
  );
  const [goods, setGoods] = useState(
    isDraft ? "" : initial ? String(initial.goodsCost) : "",
  );
  const [freight, setFreight] = useState(
    isDraft ? "" : initial ? String(initial.freightCost) : "",
  );
  const [tax, setTax] = useState(
    isDraft ? "" : initial ? String(initial.taxCost) : "",
  );
  const [other, setOther] = useState(
    isDraft ? "" : initial ? String(initial.otherCost) : "",
  );
  const [leadDays, setLeadDays] = useState(
    initial?.leadDays === null || initial?.leadDays === undefined
      ? ""
      : String(initial.leadDays),
  );
  const [validUntil, setValidUntil] = useState(toDateInput(initial?.validUntil));
  const [paymentTerms, setPaymentTerms] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const finalCost = toNumber(goods) + toNumber(freight) + toNumber(tax) + toNumber(other);
  const supplier = suppliers.find((item) => item.id === supplierId);

  const handleSave = async () => {
    if (!supplierId) {
      setError("请选择供应商");
      return;
    }
    for (const [label, value] of [
      ["货值", goods],
      ["运费", freight],
      ["税费", tax],
      ["其他费用", other],
    ]) {
      if (value.trim() !== "" && toNumber(value) < 0) {
        setError(`${label}必须是非负数字`);
        return;
      }
    }

    setSaving(true);
    setError(null);
    try {
      const result = await saveQuote({
        opportunityId,
        supplierId,
        goodsCost: toNumber(goods),
        freightCost: toNumber(freight),
        taxCost: toNumber(tax),
        otherCost: toNumber(other),
        leadDays: leadDays.trim() === "" ? null : toNumber(leadDays),
        validUntil: validUntil ? new Date(`${validUntil}T00:00:00`).toISOString() : null,
        paymentTerms: paymentTerms.trim() || null,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      show(mode === "create" || isDraft ? "报价已录入" : "报价已更新");
      onSaved();
    } catch {
      setError("报价保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6">
      <div className="flex w-full max-w-[680px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
        <div className="flex h-14 items-center justify-between border-b border-line px-5">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">
              {mode === "create" || isDraft ? "录入报价" : "编辑报价"}
            </h2>
            <p className="text-[11px] text-ink-faint">
              落地成本 = 货值 + 运费 + 税费 + 其他；按总成本比价。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink"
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

          <div className="grid grid-cols-2 gap-4">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">供应商</span>
              <select
                className="select w-full"
                value={supplierId}
                disabled={mode === "edit"}
                onChange={(event) => setSupplierId(event.target.value)}
              >
                <option value="">请选择供应商</option>
                {suppliers.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {item.supplierCode ? `（${item.supplierCode}）` : ""}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">报价单号</span>
              <input
                className="input bg-surface"
                value={initial?.quoteNo ?? "保存后自动生成"}
                readOnly
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">货值（元）</span>
              <input
                className="input"
                inputMode="decimal"
                value={goods}
                onChange={(event) => setGoods(event.target.value)}
                placeholder="例如 98000"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">运费（元）</span>
              <input
                className="input"
                inputMode="decimal"
                value={freight}
                onChange={(event) => setFreight(event.target.value)}
                placeholder="例如 4000"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">税费（元）</span>
              <input
                className="input"
                inputMode="decimal"
                value={tax}
                onChange={(event) => setTax(event.target.value)}
                placeholder="例如 16000"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">其他费用（元）</span>
              <input
                className="input"
                inputMode="decimal"
                value={other}
                onChange={(event) => setOther(event.target.value)}
                placeholder="例如 0"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">交期（天）</span>
              <input
                className="input"
                inputMode="numeric"
                value={leadDays}
                onChange={(event) => setLeadDays(event.target.value)}
                placeholder="例如 7"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">报价有效期</span>
              <input
                type="date"
                className="input"
                value={validUntil}
                onChange={(event) => setValidUntil(event.target.value)}
              />
            </label>
            <label className="col-span-2 flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">付款方式</span>
              <input
                className="input"
                value={paymentTerms}
                onChange={(event) => setPaymentTerms(event.target.value)}
                placeholder="例如 验收后 30 日付款"
              />
            </label>
          </div>

          <div className="flex items-center justify-between rounded-md bg-brand-soft px-4 py-3">
            <span className="text-[13px] text-ink">
              落地成本
              <span className="ml-2 text-[11px] text-ink-muted">
                {supplier?.name ?? "未选择供应商"}
              </span>
            </span>
            <span className="text-[20px] font-semibold tabular-nums text-brand">
              ¥ {finalCost.toLocaleString("zh-CN", { minimumFractionDigits: 2 })}
            </span>
          </div>
        </div>

        <div className="flex h-14 items-center justify-end gap-2 border-t border-line px-5">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? "保存中…" : "保存报价"}
          </Button>
        </div>
      </div>
    </div>
  );
}
