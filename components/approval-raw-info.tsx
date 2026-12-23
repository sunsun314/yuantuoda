"use client";

import { formatDateHour, formatDateTime } from "@/components/format";
import { Money } from "@/components/money";
import type { ApprovalRawInfo } from "@/lib/types";

const PARSED_FIELD_ROWS: Array<[string, string]> = [
  ["specification", "规格要求"],
  ["unit", "计量单位"],
  ["quantity", "数量"],
  ["projectLocation", "项目地点"],
  ["delivery", "交付时间"],
  ["payment", "付款方式"],
  ["paymentCycle", "付款周期"],
  ["contactName", "项目联系人"],
  ["contactPhone", "联系电话"],
  ["gracePeriod", "宽限期"],
];

export function ApprovalRawInfoPanel({ info }: { info: ApprovalRawInfo }) {
  const tender = info.tender;
  const parsedRows = PARSED_FIELD_ROWS.map(([key, label]) => ({
    label,
    value: tender.fields[key] ?? "",
  })).filter((item) => item.value);
  const basicRows = [
    { label: "采购人", value: tender.purchaser || "—" },
    { label: "招标编号", value: tender.tenderCode || "—" },
    { label: "项目编号", value: tender.projectCode || "—" },
    { label: "项目地区", value: tender.regionName || "—" },
    { label: "采购品类", value: tender.categoryName || tender.fields.product || "—" },
    { label: "发布时间", value: tender.publishAt ? formatDateTime(tender.publishAt) : "—" },
    { label: "投标截止", value: tender.bidDeadline ? formatDateHour(tender.bidDeadline) : "—" },
  ];
  const quote = info.quote;
  const price = info.price;

  return (
    <details open className="mt-3 border-t border-line pt-3">
      <summary className="cursor-pointer text-[13px] font-medium text-ink">
        原始审批信息
      </summary>
      <div className="mt-3 space-y-3">
        <section className="rounded-md border border-line bg-surface/40 px-3 py-2.5">
          <h3 className="text-[13px] font-semibold text-ink">原始招标信息</h3>
          <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1.5 text-[12px] sm:grid-cols-2 lg:grid-cols-4">
            {[...basicRows, ...parsedRows].map((row) => (
              <div key={row.label} className="min-w-0">
                <dt className="text-ink-faint">{row.label}</dt>
                <dd className="mt-0.5 break-words leading-5 text-ink">{row.value}</dd>
              </div>
            ))}
          </dl>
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
          <h3 className="text-[13px] font-semibold text-ink">报价信息</h3>
          {quote ? (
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
                <div className="mt-2 max-h-[240px] overflow-auto rounded border border-line bg-white">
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
                      {quote.items.map((item, index) => (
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

