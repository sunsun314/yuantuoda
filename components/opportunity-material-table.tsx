"use client";

import { useMemo, useState } from "react";

import { formatDateTime } from "@/components/format";
import type { MaterialTable } from "@/lib/types";

function cleanLabel(value: string): string {
  return value.replace(/\s+/g, "");
}

function isNumericColumn(header: string): boolean {
  return /数量|单价|合价|金额|税率|比例/.test(cleanLabel(header));
}

function cellText(value: string | undefined): string {
  return (value ?? "").replace(/\r?\n/g, " ").trim();
}

function columnWeight(header: string): number {
  const value = cleanLabel(header);
  if (/^(序号|行号)$/.test(value)) return 4;
  if (/^单位$/.test(value)) return 4;
  if (/数量/.test(value)) return 6;
  if (/税率/.test(value)) return 4;
  if (/日期|时间|交期/.test(value)) return 8;
  if (/单价|合价|金额|总价/.test(value)) return 8;
  if (/品牌/.test(value)) return 8;
  if (/规格|型号/.test(value)) return 18;
  if (/名称|物料|物资|产品|品名/.test(value)) return 10;
  if (/备注/.test(value)) return 14;
  if (/地址|地点/.test(value)) return 14;
  return 8;
}

function columnWidths(columns: string[]): number[] {
  const weights = columns.map(columnWeight);
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  return weights.map((weight) => (weight / total) * 100);
}

function summaryTextOf(table: MaterialTable): string {
  return (
    table.summaryRow
      ?.map((cell, index) => ({
        cell: cellText(cell),
        header: table.columns[index] ?? "",
      }))
      .filter(
        (item) =>
          item.cell &&
          !/^(合计|合价)/.test(item.cell) &&
          /数量|金额|合价|总价|合计|税额|税率/.test(cleanLabel(item.header)),
      )
      .map((item) => item.cell)
      .join(" / ") ?? ""
  );
}

/**
 * 商机详情：只读展示附件解析出的物料/报价表。
 * - 多张表可切换；
 * - 大屏使用表格，小屏自动切换为逐条卡片，避免横向挤压。
 */
export function OpportunityMaterialTable({
  tables,
  selectedId,
}: {
  tables: MaterialTable[];
  selectedId?: string | null;
}) {
  const [activeId, setActiveId] = useState(selectedId ?? tables[0]?.id ?? "");
  const active = useMemo(
    () => tables.find((table) => table.id === activeId) ?? tables[0] ?? null,
    [tables, activeId],
  );

  if (!active) return null;
  const summaryText = summaryTextOf(active);
  const hasMultiple = tables.length > 1;
  const widths = columnWidths(active.columns);

  return (
    <section className="card mt-4 overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-line px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold text-ink">物料明细</h2>
            <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
              附件解析
            </span>
          </div>
          <p className="mt-1 break-all text-[11px] leading-5 text-ink-faint">
            来源：{active.sourceFile}
            {active.page ? ` · 第 ${active.page} 页` : ""} ·{" "}
            {formatDateTime(active.extractedAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasMultiple ? (
            <select
              className="select h-8 w-full text-[12px] sm:w-[280px]"
              value={active.id}
              onChange={(event) => setActiveId(event.target.value)}
            >
              {tables.map((table, index) => (
                <option key={table.id} value={table.id}>
                  表 {index + 1} · {table.sourceFile}
                  {table.page ? ` · 第 ${table.page} 页` : ""}
                </option>
              ))}
            </select>
          ) : null}
          <span className="shrink-0 text-[11px] text-ink-faint">只读展示</span>
        </div>
      </div>

      {/* 大屏：表格 */}
      <div className="hidden lg:block">
        <table className="w-full table-fixed border-collapse text-[12px]">
          <colgroup>
            {active.columns.map((column, index) => (
              <col key={`${column}-${index}`} style={{ width: `${widths[index]}%` }} />
            ))}
          </colgroup>
          <thead>
            <tr className="bg-surface text-[11px] text-ink-muted">
              {active.columns.map((column, index) => (
                <th
                  key={`${column}-${index}`}
                  className={`break-words border-b border-line px-2 py-2 align-bottom leading-5 ${
                    isNumericColumn(column) ? "text-right" : "text-left"
                  }`}
                >
                  {cleanLabel(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {active.rows.map((row, rowIndex) => (
              <tr key={rowIndex} className="align-top">
                {active.columns.map((column, columnIndex) => (
                  <td
                    key={`${rowIndex}-${columnIndex}`}
                    className={`break-words border-b border-line px-2 py-2 leading-5 ${
                      isNumericColumn(column)
                        ? "text-right tabular-nums text-ink"
                        : "text-ink-muted"
                    }`}
                  >
                    {cellText(row[columnIndex]) || "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {summaryText ? (
          <div className="border-t border-line bg-surface/40 px-4 py-2 text-right text-[12px] text-ink">
            合计：<span className="font-medium tabular-nums">{summaryText}</span>
          </div>
        ) : null}
      </div>

      {/* 小屏：逐条卡片，避免多列横向挤压 */}
      <div className="divide-y divide-line lg:hidden">
        {active.rows.map((row, rowIndex) => {
          const fields = active.columns
            .map((column, columnIndex) => ({
              label: cleanLabel(column),
              value: cellText(row[columnIndex]),
              numeric: isNumericColumn(column),
            }))
            .filter((item) => item.value);
          const title =
            fields.find((item) => /名称|物料|物资|产品|品名/.test(item.label))?.value ??
            `第 ${rowIndex + 1} 条`;
          return (
            <div key={rowIndex} className="px-4 py-3">
              <div className="mb-2 flex items-start justify-between gap-3">
                <div className="min-w-0 break-words text-[13px] font-medium text-ink">
                  {title}
                </div>
                <span className="shrink-0 text-[11px] text-ink-faint">
                  第 {rowIndex + 1} 条
                </span>
              </div>
              <div className="space-y-1">
                {fields.map((field) => (
                  <div
                    key={field.label}
                    className="grid grid-cols-[5.5rem_1fr] gap-2 text-[12px] leading-5"
                  >
                    <span className="text-ink-faint">{field.label}</span>
                    <span
                      className={
                        field.numeric
                          ? "break-words text-right tabular-nums text-ink"
                          : "break-words text-ink"
                      }
                    >
                      {field.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        {summaryText ? (
          <div className="bg-surface/40 px-4 py-2.5 text-right text-[12px] text-ink">
            合计：<span className="font-medium tabular-nums">{summaryText}</span>
          </div>
        ) : null}
      </div>
    </section>
  );
}
