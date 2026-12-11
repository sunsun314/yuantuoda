import { formatDateTime } from "@/components/format";
import type { MaterialTable } from "@/lib/types";

function isNumericColumn(header: string): boolean {
  return /数量|单价|合价|金额|税率|比例/.test(header);
}

/**
 * 商机详情：只读展示招标附件中的物料/报价表。
 * 不做编辑、不读取供应商报价。
 */
export function OpportunityMaterialTable({ table }: { table: MaterialTable }) {
  const summaryText =
    table.summaryRow
      ?.filter((cell) => cell && !/^(合计|合价)/.test(cell))
      .join(" / ") ?? "";

  return (
    <section className="card mt-4 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold text-ink">物料明细</h2>
            <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
              附件解析
            </span>
          </div>
          <p className="mt-1 text-[11px] text-ink-faint">
            来源：{table.sourceFile} · {formatDateTime(table.extractedAt)}
          </p>
        </div>
        <span className="text-[11px] text-ink-faint">只读展示</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] border-collapse text-[12px]">
          <thead>
            <tr className="bg-surface text-[11px] text-ink-muted">
              {table.columns.map((column, index) => (
                <th
                  key={`${column}-${index}`}
                  className={`whitespace-nowrap border-b border-line px-3 py-2 ${
                    isNumericColumn(column) ? "text-right" : "text-left"
                  }`}
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, rowIndex) => (
              <tr key={rowIndex} className="align-top">
                {table.columns.map((column, columnIndex) => (
                  <td
                    key={`${rowIndex}-${columnIndex}`}
                    className={`border-b border-line px-3 py-2 ${
                      isNumericColumn(column)
                        ? "text-right tabular-nums text-ink"
                        : "text-ink-muted"
                    }`}
                  >
                    {row[columnIndex] || "—"}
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
    </section>
  );
}
