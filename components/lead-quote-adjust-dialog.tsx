"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/button";
import { cn } from "@/components/cn";
import { readDemoUser } from "@/components/demo-user";
import { Money } from "@/components/money";
import {
  fetchSupplierOptions,
  listQuotes,
  type SupplierOption,
} from "@/components/quote-data";
import type { QuoteSummary } from "@/components/quote-types";
import { useToast } from "@/components/toast";
import { getOpportunity } from "@/lib/actions/opportunity";
import { applyLeadApprovalQuoteAdjustment } from "@/lib/actions/quote";
import type { MaterialTable } from "@/lib/types";

const NEW_QUOTE_TOKEN = "__NEW__";

interface InquiryGroupBrief {
  groupId: string;
  groupName: string;
  supplierIds: string[];
}

interface NewQuoteRow {
  key: string;
  lineNo: string;
  groupId: string;
  groupName: string;
  name: string;
  spec: string;
  unit: string;
  qty: string;
  taxFactoryPrice: string;
  taxFreightFee: string;
  taxArrivalPrice: string;
  taxIncluded: boolean;
  rowIndex: number | null;
}

interface QuoteOption {
  token: string;
  supplierName: string;
  amount: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function toNumber(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizedHeader(value: string): string {
  return value.replace(/\s+/g, "").replace(/[（(].*?[）)]/g, "");
}

function columnIndex(columns: string[], patterns: RegExp[]): number {
  return columns.findIndex((column) => {
    const normalized = normalizedHeader(column);
    return patterns.some((pattern) => pattern.test(normalized));
  });
}

function rowsFromMaterialTable(table: MaterialTable | null | undefined): NewQuoteRow[] {
  if (!table || table.rows.length === 0) return [];
  const columns = table.columns;
  const lineIndex = columnIndex(columns, [/序号/, /行号/]);
  const nameIndex = columnIndex(columns, [/物资名称/, /物料名称/, /名称/, /品名/]);
  const specIndex = columnIndex(columns, [
    /产品细节/,
    /规格型号/,
    /规格/,
    /型号/,
    /材质/,
    /技术标准/,
  ]);
  const unitIndex = columnIndex(columns, [/计量单位/, /^单位$/]);
  const qtyIndex = columnIndex(columns, [/数量/, /采购数量/]);
  const groupByRow = new Map<number, { id: string; name: string }>();
  for (const group of table.groups ?? []) {
    for (const rowIndex of group.rowIndexes) {
      groupByRow.set(rowIndex, { id: group.id, name: group.name });
    }
  }
  return table.rows
    .map((row, index): NewQuoteRow | null => {
      const name = (nameIndex >= 0 ? row[nameIndex] : "")?.trim() ?? "";
      if (!name) return null;
      const group = groupByRow.get(index);
      return {
        key: `material-${index}`,
        lineNo:
          (lineIndex >= 0 ? row[lineIndex] : "")?.trim() || String(index + 1),
        groupId: group?.id ?? "",
        groupName: group?.name ?? "",
        name,
        spec: (specIndex >= 0 ? row[specIndex] : "")?.trim() ?? "",
        unit: (unitIndex >= 0 ? row[unitIndex] : "")?.trim() || "批",
        qty: (qtyIndex >= 0 ? row[qtyIndex] : "")?.trim() ?? "0",
        taxFactoryPrice: "",
        taxFreightFee: "",
        taxArrivalPrice: "",
        taxIncluded: true,
        rowIndex: group ? index : null,
      };
    })
    .filter((item): item is NewQuoteRow => item !== null);
}

function rowAmount(row: NewQuoteRow): number {
  return round2(toNumber(row.qty) * toNumber(row.taxArrivalPrice));
}

function quoteGroupAmount(quote: QuoteSummary, groupId: string): number {
  return round2(
    quote.items
      .filter((item) => item.groupId === groupId)
      .reduce((sum, item) => sum + (Number(item.amount) || 0), 0),
  );
}

function isEffective(quote: QuoteSummary): boolean {
  return quote.status === "RECEIVED" || quote.status === "NORMALIZED";
}

function summaryText(amount: number): string {
  return `¥${amount.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

interface PreviewCandidate {
  id: string;
  supplierId: string;
  supplierName: string;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  items: Array<{ groupId?: string | null; amount: number }>;
}

export function LeadQuoteAdjustDialog({
  opportunityId,
  targetMargin,
  onClose,
  onApplied,
}: {
  opportunityId: string;
  targetMargin: number;
  onClose: () => void;
  onApplied: () => void;
}) {
  const { show } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [groups, setGroups] = useState<InquiryGroupBrief[]>([]);
  const [existingQuotes, setExistingQuotes] = useState<QuoteSummary[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);

  const [newSupplierId, setNewSupplierId] = useState("");
  const [rows, setRows] = useState<NewQuoteRow[]>([]);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [selectedToken, setSelectedToken] = useState("");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError(null);
    setError(null);
    Promise.all([
      getOpportunity({ id: opportunityId }),
      listQuotes({ opportunityId }),
      fetchSupplierOptions(),
    ])
      .then(([opportunityResult, quotesResult, supplierResult]) => {
        if (!alive) return;
        if (!opportunityResult.ok) {
          setLoadError(opportunityResult.error);
          return;
        }
        const detail = opportunityResult.data;
        const nextGroups = detail.inquiryGroups ?? [];
        const quotes = quotesResult.ok ? quotesResult.data : [];
        const nextSuppliers = supplierResult.ok ? supplierResult.data : [];
        setGroups(nextGroups);
        setExistingQuotes(quotes);
        setSuppliers(nextSuppliers);
        setRows(rowsFromMaterialTable(detail.materialTable));

        const initialPicks: Record<string, string> = {};
        for (const group of nextGroups) {
          const current = detail.groupSelections.find(
            (item) => item.groupId === group.groupId,
          )?.quoteId;
          initialPicks[group.groupId] = current ?? "";
        }
        setPicks(initialPicks);
        setSelectedToken(
          detail.selectedQuoteId ??
            detail.groupSelections[0]?.quoteId ??
            quotes.find((item) => item.isSelected)?.id ??
            "",
        );
        setNewSupplierId(nextSuppliers[0]?.id ?? "");
      })
      .catch(() => {
        if (alive) setLoadError("报价调整数据加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [opportunityId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const effectiveQuotes = useMemo(
    () => existingQuotes.filter(isEffective),
    [existingQuotes],
  );
  const newSupplier = suppliers.find((item) => item.id === newSupplierId) ?? null;
  const pricedRows = useMemo(
    () =>
      rows.filter(
        (row) =>
          row.name.trim().length > 0 &&
          toNumber(row.qty) > 0 &&
          toNumber(row.taxArrivalPrice) > 0,
      ),
    [rows],
  );
  const newQuoteTotal = useMemo(
    () =>
      round2(
        pricedRows.reduce((sum, row) => sum + rowAmount(row), 0),
      ),
    [pricedRows],
  );
  const newGroupAmounts = useMemo(() => {
    const result = new Map<string, number>();
    for (const row of pricedRows) {
      if (!row.groupId) continue;
      result.set(
        row.groupId,
        round2((result.get(row.groupId) ?? 0) + rowAmount(row)),
      );
    }
    return result;
  }, [pricedRows]);
  const newQuoteReady = Boolean(newSupplier && pricedRows.length > 0);

  const groupOptions = useMemo(() => {
    return groups.map((group) => {
      const options: QuoteOption[] = effectiveQuotes
        .map((quote) => ({
          token: quote.id,
          supplierName: quote.supplierName,
          amount: quoteGroupAmount(quote, group.groupId),
        }))
        .filter((option) => option.amount > 0);
      const newAmount = newGroupAmounts.get(group.groupId) ?? 0;
      if (newSupplier && newAmount > 0) {
        options.push({
          token: NEW_QUOTE_TOKEN,
          supplierName: `${newSupplier.name}（新报价）`,
          amount: newAmount,
        });
      }
      options.sort((a, b) => a.amount - b.amount);
      return { group, options };
    });
  }, [effectiveQuotes, groups, newGroupAmounts, newSupplier]);

  const flatOptions = useMemo<QuoteOption[]>(() => {
    const options: QuoteOption[] = effectiveQuotes.map((quote) => ({
      token: quote.id,
      supplierName: quote.supplierName,
      amount: round2(
        Number.isFinite(quote.quotedTotal) && quote.quotedTotal > 0
          ? quote.quotedTotal
          : quote.finalCost,
      ),
    }));
    if (newSupplier && newQuoteTotal > 0) {
      options.push({
        token: NEW_QUOTE_TOKEN,
        supplierName: `${newSupplier.name}（新报价）`,
        amount: newQuoteTotal,
      });
    }
    options.sort((a, b) => a.amount - b.amount);
    return options;
  }, [effectiveQuotes, newQuoteTotal, newSupplier]);

  // 初次选项就绪或新报价覆盖后，补全空的选择，避免遗留不存在的 quoteId。
  useEffect(() => {
    if (groups.length > 0) {
      setPicks((current) => {
        let changed = false;
        const next = { ...current };
        for (const item of groupOptions) {
          const currentValue = next[item.group.groupId] ?? "";
          if (
            !currentValue ||
            !item.options.some((option) => option.token === currentValue)
          ) {
            next[item.group.groupId] = item.options[0]?.token ?? "";
            changed = true;
          }
        }
        return changed ? next : current;
      });
    } else {
      setSelectedToken((current) => {
        if (current && flatOptions.some((option) => option.token === current)) {
          return current;
        }
        return flatOptions[0]?.token ?? "";
      });
    }
  }, [flatOptions, groupOptions, groups.length]);

  const newQuoteCoversAllGroups = useMemo(() => {
    if (!newSupplier || pricedRows.length === 0) return false;
    if (groups.length === 0) return newQuoteTotal > 0;
    return groups.every((group) => (newGroupAmounts.get(group.groupId) ?? 0) > 0);
  }, [groups, newGroupAmounts, newQuoteTotal, newSupplier, pricedRows.length]);

  const newSupplierHasExistingQuote = useMemo(
    () => existingQuotes.some((quote) => quote.supplierId === newSupplierId),
    [existingQuotes, newSupplierId],
  );

  const candidateMap = useMemo(() => {
    const map = new Map<string, PreviewCandidate>();
    for (const quote of effectiveQuotes) {
      map.set(quote.id, {
        id: quote.id,
        supplierId: quote.supplierId,
        supplierName: quote.supplierName,
        goodsCost: quote.goodsCost,
        freightCost: quote.freightCost,
        taxCost: quote.taxCost,
        otherCost: quote.otherCost,
        items: quote.items.map((item) => ({
          groupId: item.groupId ?? null,
          amount: Number(item.amount) || 0,
        })),
      });
    }
    if (newSupplier && newQuoteTotal > 0) {
      map.set(NEW_QUOTE_TOKEN, {
        id: NEW_QUOTE_TOKEN,
        supplierId: newSupplier.id,
        supplierName: `${newSupplier.name}（新报价）`,
        goodsCost: newQuoteTotal,
        freightCost: 0,
        taxCost: 0,
        otherCost: 0,
        items: pricedRows.map((row) => ({
          groupId: row.groupId || null,
          amount: rowAmount(row),
        })),
      });
    }
    return map;
  }, [effectiveQuotes, newQuoteTotal, newSupplier, pricedRows]);

  const preview = useMemo(() => {
    if (groups.length > 0) {
      let goodsCost = 0;
      let freightCost = 0;
      let taxCost = 0;
      let otherCost = 0;
      let complete = true;
      for (const group of groups) {
        const token = picks[group.groupId] ?? "";
        const candidate = candidateMap.get(token);
        if (!token || !candidate) {
          complete = false;
          break;
        }
        const groupGoods = round2(
          candidate.items
            .filter((item) => item.groupId === group.groupId)
            .reduce((sum, item) => sum + item.amount, 0),
        );
        const lineTotal = round2(
          candidate.items.reduce((sum, item) => sum + item.amount, 0),
        );
        if (groupGoods <= 0) {
          complete = false;
          break;
        }
        const base = candidate.goodsCost > 0 ? candidate.goodsCost : lineTotal;
        const ratio = lineTotal > 0 ? groupGoods / lineTotal : 0;
        goodsCost += base * ratio;
        freightCost += candidate.freightCost * ratio;
        taxCost += candidate.taxCost * ratio;
        otherCost += candidate.otherCost * ratio;
      }
      const goods = round2(goodsCost);
      const freight = round2(freightCost);
      const tax = round2(taxCost);
      const other = round2(otherCost);
      const landedCost = round2(goods + freight + tax + other);
      return {
        complete,
        goodsCost: goods,
        freightCost: freight,
        taxCost: tax,
        otherCost: other,
        landedCost,
        suggestedPrice:
          targetMargin > 0 && targetMargin < 1
            ? round2(landedCost / (1 - targetMargin))
            : 0,
      };
    }
    const candidate = candidateMap.get(selectedToken);
    if (!candidate) {
      return {
        complete: false,
        goodsCost: 0,
        freightCost: 0,
        taxCost: 0,
        otherCost: 0,
        landedCost: 0,
        suggestedPrice: 0,
      };
    }
    const goods = round2(candidate.goodsCost);
    const freight = round2(candidate.freightCost);
    const tax = round2(candidate.taxCost);
    const other = round2(candidate.otherCost);
    const landedCost = round2(goods + freight + tax + other);
    return {
      complete: landedCost > 0,
      goodsCost: goods,
      freightCost: freight,
      taxCost: tax,
      otherCost: other,
      landedCost,
      suggestedPrice:
        targetMargin > 0 && targetMargin < 1
          ? round2(landedCost / (1 - targetMargin))
          : 0,
    };
  }, [candidateMap, groups, picks, selectedToken, targetMargin]);

  const updateRow = (key: string, patch: Partial<NewQuoteRow>) => {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
    setError(null);
  };

  const applyNewQuoteToAll = () => {
    if (groups.length > 0) {
      setPicks(
        Object.fromEntries(groups.map((group) => [group.groupId, NEW_QUOTE_TOKEN])),
      );
      return;
    }
    setSelectedToken(NEW_QUOTE_TOKEN);
  };

  const handleConfirm = async () => {
    setError(null);
    if (rows.some((row) => row.taxArrivalPrice.trim() !== "" && (!Number.isFinite(Number(row.taxArrivalPrice)) || Number(row.taxArrivalPrice) < 0))) {
      setError("新报价金额必须为非负数字");
      return;
    }
    if (pricedRows.length > 0 && !newSupplierId) {
      setError("请选择新报价对应的供应商");
      return;
    }
    if (groups.length > 0) {
      const missing = groups.find(
        (group) => !picks[group.groupId] || !candidateMap.has(picks[group.groupId]),
      );
      if (missing) {
        setError(`请为「${missing.groupName}」选择一家供应商报价`);
        return;
      }
    } else if (!selectedToken || !candidateMap.has(selectedToken)) {
      setError("请选择采用的报价，或先录入新报价");
      return;
    }
    if (!preview.complete || preview.landedCost <= 0) {
      setError("所选报价组合不完整，无法计算核价金额");
      return;
    }

    const newQuote =
      pricedRows.length > 0
        ? {
            supplierId: newSupplierId,
            quotedTotal: newQuoteTotal,
            taxIncluded: pricedRows.every((row) => row.taxIncluded),
            items: pricedRows.map((row, index) => {
              const arrival = toNumber(row.taxArrivalPrice);
              const factory = row.taxFactoryPrice.trim()
                ? toNumber(row.taxFactoryPrice)
                : null;
              const freight = row.taxFreightFee.trim()
                ? toNumber(row.taxFreightFee)
                : null;
              return {
                lineNo: Number(row.lineNo) || index + 1,
                name: row.name,
                spec: row.spec,
                unit: row.unit,
                qty: toNumber(row.qty),
                unitPrice: arrival,
                taxFactoryPrice: factory,
                taxFreightFee: freight,
                taxArrivalPrice: arrival,
                taxIncluded: row.taxIncluded,
                amount: rowAmount(row),
                groupId: row.groupId || null,
                groupName: row.groupName || null,
                rowIndex: row.rowIndex,
              };
            }),
          }
        : null;

    setSaving(true);
    try {
      const result = await applyLeadApprovalQuoteAdjustment({
        opportunityId,
        actorId: readDemoUser()?.id,
        newQuote,
        ...(groups.length > 0
          ? {
              picks: groups.map((group) => ({
                groupId: group.groupId,
                quoteId: picks[group.groupId] ?? "",
              })),
            }
          : { selectedQuoteId: selectedToken }),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      show("核价报价已更新，金额已重新计算");
      onApplied();
      onClose();
    } catch {
      setError("保存报价调整失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  const allPicksNew =
    groups.length > 0 &&
    groups.every((group) => picks[group.groupId] === NEW_QUOTE_TOKEN);
  const onlyNewSelected = groups.length === 0 && selectedToken === NEW_QUOTE_TOKEN;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lead-quote-adjust-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-[1240px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
          <div className="min-w-0">
            <h2
              id="lead-quote-adjust-title"
              className="text-[15px] font-semibold text-ink"
            >
              录入新报价并重新组合
            </h2>
            <p className="truncate text-[11px] text-ink-faint">
              可录入负责人新报价并与已有报价按物料组组合，也可只采用新报价；确认后重新计算最终确认卡和待审批核价单。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink"
            aria-label="关闭"
          >
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="space-y-3">
              <div className="h-24 animate-pulse rounded bg-surface" />
              <div className="h-40 animate-pulse rounded bg-surface" />
            </div>
          ) : loadError ? (
            <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
              {loadError}
            </p>
          ) : (
            <>
              {error ? (
                <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
                  {error}
                </p>
              ) : null}

              <section className="rounded-md border border-line bg-surface/30 px-3 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[13px] font-semibold text-ink">
                    ① 录入新报价（可选）
                  </h3>
                  <span className="text-[11px] text-ink-faint">
                    仅填写含税到站的物料会计入新报价；不会覆盖询价阶段已有报价
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-[12px] text-ink-muted">
                    供应商
                    <select
                      className="select h-8 w-[260px] text-[12px]"
                      aria-label="新报价供应商"
                      value={newSupplierId}
                      onChange={(event) => {
                        setNewSupplierId(event.target.value);
                        setError(null);
                      }}
                      disabled={saving}
                    >
                      <option value="">请选择供应商</option>
                      {suppliers.map((supplier) => (
                        <option key={supplier.id} value={supplier.id}>
                          {supplier.name}
                          {supplier.supplierCode ? `（${supplier.supplierCode}）` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  {newSupplierHasExistingQuote ? (
                    <span className="text-[11px] text-ink-faint">
                      该供应商已有报价，本次保存为新增一轮报价
                    </span>
                  ) : null}
                  <span className="ml-auto text-[12px] text-ink-muted">
                    新报价合计{" "}
                    <span className="font-medium text-ink">
                      {summaryText(newQuoteTotal)}
                    </span>
                  </span>
                </div>
                {rows.length > 0 ? (
                  <div className="mt-2 max-h-[260px] overflow-auto rounded border border-line bg-white">
                    <table className="w-full min-w-[980px] border-collapse text-left text-[12px]">
                      <thead className="sticky top-0 bg-surface text-ink-muted">
                        <tr>
                          <th className="px-2 py-1.5 font-medium">物料组</th>
                          <th className="px-2 py-1.5 font-medium">行号</th>
                          <th className="px-2 py-1.5 font-medium">产品名称</th>
                          <th className="px-2 py-1.5 font-medium">规格型号</th>
                          <th className="px-2 py-1.5 font-medium">单位</th>
                          <th className="px-2 py-1.5 text-right font-medium">数量</th>
                          <th className="px-2 py-1.5 text-right font-medium">含税出厂</th>
                          <th className="px-2 py-1.5 text-right font-medium">含税运杂费</th>
                          <th className="px-2 py-1.5 text-right font-medium">含税到站</th>
                          <th className="px-2 py-1.5 text-right font-medium">小计</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {rows.map((row) => (
                          <tr key={row.key}>
                            <td className="px-2 py-1.5 text-ink-muted">
                              {row.groupName || "整单"}
                            </td>
                            <td className="px-2 py-1.5 tabular-nums text-ink-muted">
                              {row.lineNo}
                            </td>
                            <td className="px-2 py-1.5 text-ink">{row.name}</td>
                            <td className="px-2 py-1.5 text-ink-muted">
                              {row.spec || "—"}
                            </td>
                            <td className="px-2 py-1.5 text-ink-muted">
                              {row.unit || "—"}
                            </td>
                            <td className="px-2 py-1.5 text-right tabular-nums text-ink">
                              {row.qty}
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                className="input h-7 w-[92px] px-2 text-right text-[12px] tabular-nums"
                                aria-label={`${row.name} 含税出厂`}
                                value={row.taxFactoryPrice}
                                onChange={(event) =>
                                  updateRow(row.key, {
                                    taxFactoryPrice: event.target.value,
                                  })
                                }
                                disabled={saving}
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                className="input h-7 w-[92px] px-2 text-right text-[12px] tabular-nums"
                                aria-label={`${row.name} 含税运杂费`}
                                value={row.taxFreightFee}
                                onChange={(event) =>
                                  updateRow(row.key, {
                                    taxFreightFee: event.target.value,
                                  })
                                }
                                disabled={saving}
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                className="input h-7 w-[100px] px-2 text-right text-[12px] tabular-nums"
                                aria-label={`${row.name} 含税到站`}
                                value={row.taxArrivalPrice}
                                onChange={(event) =>
                                  updateRow(row.key, {
                                    taxArrivalPrice: event.target.value,
                                  })
                                }
                                disabled={saving}
                              />
                            </td>
                            <td className="px-2 py-1.5 text-right tabular-nums text-ink">
                              {summaryText(rowAmount(row))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="mt-2 text-[12px] text-ink-faint">
                    当前商机没有可用的物料/需求明细，暂不能录入新报价；仍可选择已有报价组合。
                  </p>
                )}
              </section>

              <section className="rounded-md border border-line bg-surface/30 px-3 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[13px] font-semibold text-ink">
                    ② 核价采用的报价 / 组合
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    {groups.length > 0 ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={applyNewQuoteToAll}
                        disabled={!newQuoteCoversAllGroups || saving}
                        title={
                          newQuoteCoversAllGroups
                            ? "全部物料组都采用负责人新报价"
                            : "新报价需覆盖所有物料组后才能全部采用"
                        }
                      >
                        仅采用新报价
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={applyNewQuoteToAll}
                        disabled={!newQuoteReady || saving}
                      >
                        仅采用新报价
                      </Button>
                    )}
                    {allPicksNew || onlyNewSelected ? (
                      <span className="text-[11px] font-medium text-status-ok">
                        已选择仅采用新报价
                      </span>
                    ) : null}
                  </div>
                </div>

                {groups.length > 0 ? (
                  <div className="mt-2 divide-y divide-line rounded border border-line bg-white">
                    {groupOptions.map(({ group, options }) => {
                      const selected = picks[group.groupId] ?? "";
                      return (
                        <label
                          key={group.groupId}
                          className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-[12px]"
                        >
                          <span className="font-medium text-ink">
                            {group.groupName}
                          </span>
                          <select
                            className="select h-8 min-w-[320px] max-w-full text-[12px]"
                            aria-label={`${group.groupName} 供应商报价`}
                            value={selected}
                            onChange={(event) => {
                              setPicks((current) => ({
                                ...current,
                                [group.groupId]: event.target.value,
                              }));
                              setError(null);
                            }}
                            disabled={saving}
                          >
                            <option value="">请选择报价</option>
                            {options.map((option) => (
                              <option key={option.token} value={option.token}>
                                {option.supplierName} · {summaryText(option.amount)}
                              </option>
                            ))}
                          </select>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mt-2 rounded border border-line bg-white px-3 py-2">
                    <label className="flex flex-wrap items-center justify-between gap-3 text-[12px]">
                      <span className="font-medium text-ink">整单采用报价</span>
                      <select
                        className="select h-8 min-w-[360px] max-w-full text-[12px]"
                        aria-label="整单采用报价"
                        value={selectedToken}
                        onChange={(event) => {
                          setSelectedToken(event.target.value);
                          setError(null);
                        }}
                        disabled={saving}
                      >
                        <option value="">请选择报价</option>
                        {flatOptions.map((option) => (
                          <option key={option.token} value={option.token}>
                            {option.supplierName} · {summaryText(option.amount)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}

                <div className="mt-3 grid grid-cols-2 gap-3 rounded-card border border-line bg-white px-4 py-3 text-[12px] sm:grid-cols-4 lg:grid-cols-7">
                  <div>
                    <div className="text-ink-faint">货值</div>
                    <Money
                      value={preview.goodsCost}
                      className="mt-1 block text-[13px] font-medium text-ink"
                    />
                  </div>
                  <div>
                    <div className="text-ink-faint">含税运杂费</div>
                    <Money
                      value={preview.freightCost}
                      className="mt-1 block text-[13px] font-medium text-ink"
                    />
                  </div>
                  <div>
                    <div className="text-ink-faint">税费</div>
                    <Money
                      value={preview.taxCost}
                      className="mt-1 block text-[13px] font-medium text-ink"
                    />
                  </div>
                  <div>
                    <div className="text-ink-faint">其他费用</div>
                    <Money
                      value={preview.otherCost}
                      className="mt-1 block text-[13px] font-medium text-ink"
                    />
                  </div>
                  <div>
                    <div className="text-ink-faint">落地成本</div>
                    <Money
                      value={preview.landedCost}
                      className="mt-1 block text-[13px] font-semibold text-ink"
                    />
                  </div>
                  <div>
                    <div className="text-ink-faint">目标毛利率</div>
                    <div className="mt-1 text-[13px] font-medium tabular-nums text-ink">
                      {Math.round(targetMargin * 1000) / 10}%
                    </div>
                  </div>
                  <div>
                    <div className="text-ink-faint">建议报价</div>
                    <Money
                      value={preview.suggestedPrice}
                      className="mt-1 block text-[13px] font-semibold text-brand"
                    />
                  </div>
                </div>
                {!preview.complete ? (
                  <p className="mt-2 text-[11px] text-status-warn">
                    请为每个物料组/整单选择有效报价，且所选报价必须有金额，才能确认。
                  </p>
                ) : null}
              </section>
            </>
          )}
        </div>

        <div className="flex h-14 shrink-0 items-center justify-end gap-2 border-t border-line px-5">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button
            onClick={() => void handleConfirm()}
            disabled={loading || Boolean(loadError) || saving}
          >
            {saving ? "保存并计算中…" : "确认并重新计算"}
          </Button>
        </div>
      </div>
    </div>
  );
}
