import type { ReactNode } from "react";
import { cn, type ClassValue } from "@/components/cn";

export interface DataTableColumn<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  /** Tailwind 宽度类，例如 "w-[280px]" / "min-w-[160px]" */
  width?: string;
  align?: "left" | "center" | "right";
  className?: string;
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  empty?: ReactNode;
  loading?: boolean;
  loadingRows?: number;
  className?: string;
  /** 表格本体样式，例如 table-fixed 配合百分比列宽 */
  tableClassName?: string;
  /** 行级样式（多选高亮、已选定高亮等），不影响默认样式 */
  rowClassName?: (row: T) => ClassValue;
}

const ALIGN: Record<"left" | "center" | "right", string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  empty,
  loading = false,
  loadingRows = 3,
  className,
  tableClassName,
  rowClassName,
}: DataTableProps<T>) {
  const showEmpty = !loading && rows.length === 0;

  return (
    <div className={cn("card overflow-hidden", className)}>
      <div className="overflow-x-auto">
        <table
          className={cn(
            "w-full min-w-full border-collapse text-table text-ink",
            tableClassName,
          )}
        >
          <thead>
            <tr className="border-b border-line bg-surface/70">
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cn(
                    "h-10 whitespace-nowrap px-3 text-[12px] font-medium text-ink-muted",
                    ALIGN[column.align ?? "left"],
                    column.width,
                    column.className,
                  )}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading
              ? Array.from({ length: loadingRows }).map((_, rowIndex) => (
                  <tr key={`skeleton-${rowIndex}`} className="h-11 border-b border-line last:border-0">
                    {columns.map((column, columnIndex) => (
                      <td key={column.key} className="px-3">
                        <span
                          className={cn(
                            "block h-3 animate-pulse rounded bg-line",
                            columnIndex === 0 ? "w-3/4" : "w-1/2",
                          )}
                        />
                      </td>
                    ))}
                  </tr>
                ))
              : rows.map((row) => (
                  <tr
                    key={rowKey(row)}
                    className={cn(
                      "h-11 border-b border-line transition-colors last:border-0 hover:bg-brand-soft/40",
                      rowClassName?.(row),
                    )}
                  >
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        className={cn(
                          "px-3 align-middle",
                          ALIGN[column.align ?? "left"],
                          column.className,
                        )}
                      >
                        {column.render(row)}
                      </td>
                    ))}
                  </tr>
                ))}

            {showEmpty ? (
              <tr>
                <td colSpan={columns.length} className="p-0">
                  {empty ?? <div className="py-10 text-center text-[13px] text-ink-muted">暂无数据</div>}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
