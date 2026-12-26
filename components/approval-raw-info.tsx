"use client";

import { cn } from "@/components/cn";
import { Money } from "@/components/money";
import type {
  ApprovalRawInfo,
  ApprovalRawQuote,
  ApprovalRawQuoteItem,
} from "@/lib/types";

const PARSED_FIELD_ROWS: Array<[string, string]> = [
  ["projectName", "项目名称"],
  ["projectLocation", "项目地点"],
  ["product", "采购产品"],
  ["specification", "规格要求"],
  ["unit", "计量单位"],
  ["quantity", "数量"],
  ["batch", "供货批次"],
  ["delivery", "交付时间"],
  ["shippingCycle", "供货周期"],
  ["payment", "付款方式"],
  ["paymentCycle", "付款周期"],
  ["gracePeriod", "宽限期"],
  ["completionAcceptanceMentioned", "是否提及竣工验收"],
  ["acceptance", "验收要求"],
  ["contactName", "项目联系人"],
  ["contactPhone", "联系电话"],
  ["depositMentioned", "是否提及保证金"],
  ["depositAmount", "保证金金额"],
  ["depositRequired", "是否需要保证金"],
  ["caMentioned", "是否提及CA"],
  ["caRequired", "是否需要CA"],
  ["specialNotes", "特殊情况"],
];

const BOOLEAN_FIELDS = new Set([
  "completionAcceptanceMentioned",
  "depositMentioned",
  "depositRequired",
  "caMentioned",
  "caRequired",
]);

function rawFieldDisplayValue(key: string, raw: string | undefined): string {
  if (raw === undefined || raw === null) return "";
  const value = raw.trim();
  if (!value) return "";
  if (BOOLEAN_FIELDS.has(key)) {
    if (value === "true") return "是";
    if (value === "false") return "否";
  }
  if (key === "depositAmount") {
    const amount = Number(value.replace(/,/g, ""));
    if (Number.isFinite(amount)) {
      return `${amount.toLocaleString("zh-CN")} 元`;
    }
  }
  return value;
}

const QUOTE_STATUS_LABELS: Record<string, string> = {
  DRAFT: "待录入",
  RECEIVED: "已收到",
  NORMALIZED: "已归一",
  INVALID: "无效",
};

function quoteStatusLabel(status: string): string {
  return QUOTE_STATUS_LABELS[status] ?? status;
}

function QuoteItemsTable({ items }: { items: ApprovalRawQuoteItem[] }) {
  return (
    <div className="max-h-[260px] overflow-auto rounded border border-line bg-white">
      <table className="w-full min-w-[780px] border-collapse text-left text-[12px]">
        <thead className="sticky top-0 bg-surface text-ink-muted">
          <tr>
            <th className="px-2 py-1.5 font-medium">行号</th>
            <th className="px-2 py-1.5 font-medium">产品名称</th>
            <th className="px-2 py-1.5 font-medium">规格型号</th>
            <th className="px-2 py-1.5 font-medium">单位</th>
            <th className="px-2 py-1.5 text-right font-medium">数量</th>
            <th className="px-2 py-1.5 text-right font-medium">含税出厂</th>
            <th className="px-2 py-1.5 text-right font-medium">含税运杂费</th>
            <th className="px-2 py-1.5 text-right font-medium">含税到站</th>
            <th className="px-2 py-1.5 text-left font-medium">是否含税</th>
            <th className="px-2 py-1.5 font-medium">备注</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {items.map((item, index) => (
            <tr key={`${item.lineNo}-${index}`}>
              <td className="px-2 py-1.5 tabular-nums text-ink-muted">{item.lineNo}</td>
              <td className="px-2 py-1.5 text-ink">
                {item.name}
                {item.groupName ? (
                  <span className="ml-1 text-[11px] text-ink-faint">[{item.groupName}]</span>
                ) : null}
              </td>
              <td className="px-2 py-1.5 text-ink-muted">{item.spec || "—"}</td>
              <td className="px-2 py-1.5 text-ink-muted">{item.unit || "—"}</td>
              <td className="px-2 py-1.5 text-right tabular-nums text-ink">{item.qty}</td>
              <td className="px-2 py-1.5 text-right tabular-nums text-ink">
                {(item.taxFactoryPrice ?? 0).toLocaleString("zh-CN", {
                  maximumFractionDigits: 2,
                })}
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums text-ink">
                {(item.taxFreightFee ?? 0).toLocaleString("zh-CN", {
                  maximumFractionDigits: 2,
                })}
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums text-ink">
                {(item.taxArrivalPrice ?? item.unitPrice).toLocaleString("zh-CN", {
                  maximumFractionDigits: 2,
                })}
              </td>
              <td className="px-2 py-1.5 text-ink-muted">
                {item.taxIncluded === false ? "否" : item.taxIncluded === true ? "是" : "—"}
              </td>
              <td className="max-w-[200px] break-words px-2 py-1.5 text-ink-muted">
                {item.remark || "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ApprovalRawInfoPanel({ info }: { info: ApprovalRawInfo }) {
  const tender = info.tender;
  const parsedRows = PARSED_FIELD_ROWS.map(([key, label]) => ({
    label,
    value: rawFieldDisplayValue(key, tender.fields[key]),
  })).filter((item) => item.value);
  const quote = info.quote;
  const quotes = info.quotes ?? [];
  const companyGroups = (() => {
    const sorted = [...quotes].sort(
      (a, b) =>
        a.finalCost - b.finalCost ||
        a.supplierName.localeCompare(b.supplierName, "zh"),
    );
    const groups = new Map<string, ApprovalRawQuote[]>();
    for (const item of sorted) {
      const key = item.supplierId || item.supplierName || item.id;
      const list = groups.get(key) ?? [];
      list.push(item);
      groups.set(key, list);
    }
    return [...groups.entries()];
  })();
  const price = info.price;

  return (
    <details open className="mt-3 border-t border-line pt-3">
      <summary className="cursor-pointer text-[13px] font-medium text-ink">
        原始审批信息
      </summary>
      <div className="mt-3 space-y-3">
        <section className="rounded-md border border-line bg-surface/40 px-3 py-2.5">
          <h3 className="text-[13px] font-semibold text-ink">标讯解析信息</h3>
          {parsedRows.length > 0 ? (
            <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1.5 text-[12px] sm:grid-cols-2 lg:grid-cols-4">
              {parsedRows.map((row) => (
                <div key={row.label} className="min-w-0">
                  <dt className="text-ink-faint">{row.label}</dt>
                  <dd className="mt-0.5 break-words leading-5 text-ink">{row.value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-2 text-[12px] text-ink-faint">暂无标讯解析信息。</p>
          )}
          {tender.productRows.length > 0 ? (
            <div className="mt-3">
              <div className="mb-1 text-[12px] font-medium text-ink">产品 / 需求明细</div>
              <div className="max-h-[220px] overflow-auto rounded border border-line bg-white">
                <table className="w-full min-w-[640px] border-collapse text-left text-[12px]">
                  <thead className="sticky top-0 bg-surface text-ink-muted">
                    <tr>
                      {tender.productColumns.map((column, index) => (
                        <th key={`${column}-${index}`} className="whitespace-nowrap px-2 py-1.5 font-medium">
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {tender.productRows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {tender.productColumns.map((_, columnIndex) => (
                          <td key={columnIndex} className="px-2 py-1.5 align-top text-ink-muted">
                            {row[columnIndex] ?? ""}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
          {tender.files.length > 0 ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
              <span className="text-ink-faint">原始附件：</span>
              {tender.files.map((file) => (
                <a
                  key={file.path}
                  href={file.path}
                  target="_blank"
                  rel="noreferrer"
                  className="max-w-[240px] truncate text-brand hover:underline"
                  title={file.name}
                >
                  {file.name}
                </a>
              ))}
            </div>
          ) : null}
        </section>

        <section className="rounded-md border border-line bg-surface/40 px-3 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-ink">报价信息</h3>
            {quotes.length > 0 ? (
              <span className="text-[11px] text-ink-faint">
                共 {companyGroups.length} 家公司 · {quotes.length} 条报价
              </span>
            ) : null}
          </div>
          {quotes.length > 0 ? (
            <div className="mt-2 space-y-2">
              {companyGroups.map(([companyKey, companyQuotes]) => (
                <div key={companyKey} className="space-y-2">
                  {companyQuotes.map((item) => {
                    const highlighted = item.isSelected && item.submittedForReview;
                    return (
                      <div
                        key={item.id}
                        data-quote-highlighted={highlighted ? "true" : undefined}
                        className={cn(
                          "overflow-hidden rounded border",
                          highlighted
                            ? "border-status-ok/50 bg-status-ok/5"
                            : "border-line bg-white",
                        )}
                      >
                        <div
                          className={cn(
                            "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-[12px]",
                            highlighted ? "bg-status-ok/15" : "bg-surface/60",
                          )}
                        >
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="font-medium text-ink">{item.supplierName}</span>
                            {highlighted ? (
                              <span className="rounded bg-status-ok/15 px-1.5 py-0.5 text-[11px] font-medium text-status-ok ring-1 ring-status-ok/30">
                                当前选中 · 已提交审核
                              </span>
                            ) : item.isSelected ? (
                              <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium text-brand">
                                已选中
                              </span>
                            ) : null}
                            {item.selectedGroups.length > 0 ? (
                              <span className="text-[11px] text-ink-muted">
                                选中物料组：{item.selectedGroups.join("、")}
                              </span>
                            ) : null}
                            {item.status !== "RECEIVED" && item.status !== "NORMALIZED" ? (
                              <span className="rounded bg-white px-1.5 py-0.5 text-[11px] text-ink-faint ring-1 ring-line">
                                {quoteStatusLabel(item.status)}
                              </span>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-muted">
                            <span>
                              报价总额{" "}
                              <Money
                                value={item.quotedTotal}
                                className="text-[12px] font-medium text-ink"
                              />
                            </span>
                            <span>
                              落地成本{" "}
                              <Money
                                value={item.finalCost}
                                className="text-[12px] font-medium text-ink"
                              />
                            </span>
                          </div>
                        </div>
                        <div
                          className={cn(
                            "border-t border-line px-3 py-2",
                            highlighted ? "bg-status-ok/5" : "bg-white",
                          )}
                        >
                          {item.items.length > 0 ? (
                            <QuoteItemsTable items={item.items} />
                          ) : (
                            <p className="text-[12px] text-ink-faint">暂无报价明细。</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : quote ? (
            <>
              <div className="mt-1.5 text-[12px] text-ink-muted">
                供应商：<span className="text-ink">{quote.supplierName || "—"}</span>
              </div>
              {quote.groups.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {quote.groups.map((group) => (
                    <span
                      key={group.groupName}
                      className="rounded bg-white px-2 py-1 text-[12px] text-ink-muted ring-1 ring-line"
                    >
                      {group.groupName} · {group.supplierName} ·{" "}
                      <Money value={group.amount} className="text-[12px] text-ink" />
                    </span>
                  ))}
                </div>
              ) : null}
              {quote.items.length > 0 ? (
                <div className="mt-2">
                  <QuoteItemsTable items={quote.items} />
                </div>
              ) : (
                <p className="mt-2 text-[12px] text-ink-faint">暂无报价明细。</p>
              )}
            </>
          ) : (
            <p className="mt-2 text-[12px] text-ink-faint">暂无报价信息。</p>
          )}
        </section>

        <section className="rounded-md border border-line bg-surface/40 px-3 py-2.5">
          <h3 className="text-[13px] font-semibold text-ink">详细价格信息</h3>
          {price ? (
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-[12px] sm:grid-cols-4 lg:grid-cols-7">
              {[
                { label: "货值", value: <Money value={price.goodsCost} className="text-[13px] text-ink" /> },
                { label: "运费", value: <Money value={price.freightCost} className="text-[13px] text-ink" /> },
                { label: "税费", value: <Money value={price.taxCost} className="text-[13px] text-ink" /> },
                { label: "其他费用", value: <Money value={price.otherCost} className="text-[13px] text-ink" /> },
                { label: "落地成本", value: <Money value={price.landedCost} className="text-[13px] font-medium text-ink" /> },
                {
                  label: "目标毛利率",
                  value: (
                    <span className="text-[13px] tabular-nums text-ink">
                      {Math.round(price.targetMargin * 1000) / 10}%
                    </span>
                  ),
                },
                { label: "建议报价", value: <Money value={price.suggestedPrice} className="text-[13px] font-medium text-brand" /> },
              ].map((item) => (
                <div key={item.label} className="min-w-0">
                  <dt className="text-ink-faint">{item.label}</dt>
                  <dd className="mt-0.5">{item.value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-2 text-[12px] text-ink-faint">暂无价格信息。</p>
          )}
        </section>
      </div>
    </details>
  );
}

