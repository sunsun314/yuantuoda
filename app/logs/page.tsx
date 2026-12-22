import Link from "next/link";
import { Button, buttonClass } from "@/components/button";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { formatDateTime } from "@/components/format";
import type { OperationLogItem } from "@/components/app-types";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { LogFieldDiff, hasScalarFieldDiff } from "@/components/log-field-diff";
import { toLogItem } from "@/components/view-adapters";
import { listLogs } from "@/lib/actions/log";

const PAGE_SIZE = 20;

const BIZ_TYPES = [
  { value: "ALL", label: "全部对象" },
  { value: "OPPORTUNITY", label: "商机 / 标讯" },
  { value: "QUOTE", label: "报价" },
  { value: "SUPPLIER", label: "供应商" },
  { value: "CATEGORY", label: "品类" },
  { value: "SKILL", label: "技能" },
  { value: "SYSTEM", label: "系统" },
];

const BIZ_LABELS: Record<string, string> = {
  OPPORTUNITY: "商机",
  QUOTE: "报价",
  SUPPLIER: "供应商",
  CATEGORY: "品类",
  USER: "用户",
  SKILL: "技能",
  SYSTEM: "系统",
};

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function Diff({ log }: { log: OperationLogItem }) {
  if (!log.beforeJson && !log.afterJson) {
    return <span className="text-[13px] text-ink-faint">—</span>;
  }

  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-[13px] text-brand hover:text-brand-dark">
        查看变更
      </summary>
      {hasScalarFieldDiff(log) ? (
        <LogFieldDiff
          log={log}
          className="mt-2 space-y-1 rounded-md bg-surface px-2 py-2 text-[12px] leading-5 text-ink-muted"
        />
      ) : (
        <div className="mt-2 grid max-w-[460px] gap-2">
          {log.beforeJson ? (
            <div>
              <div className="mb-1 text-[12px] text-ink-faint">改前</div>
              <pre className="max-h-[160px] overflow-auto whitespace-pre-wrap rounded-md bg-surface p-2 text-[12px] leading-5 text-ink-muted">
                {JSON.stringify(log.beforeJson, null, 2)}
              </pre>
            </div>
          ) : null}
          {log.afterJson ? (
            <div>
              <div className="mb-1 text-[12px] text-ink-faint">改后</div>
              <pre className="max-h-[160px] overflow-auto whitespace-pre-wrap rounded-md bg-surface p-2 text-[12px] leading-5 text-ink-muted">
                {JSON.stringify(log.afterJson, null, 2)}
              </pre>
            </div>
          ) : null}
        </div>
      )}
    </details>
  );
}

export default async function LogsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const bizType = firstParam(params.bizType) || "ALL";
  const bizId = firstParam(params.bizId);
  const keyword = firstParam(params.keyword);
  const parsedPage = Number(firstParam(params.page) || "1");
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? Math.floor(parsedPage) : 1;

  const result = await listLogs({
    bizType: bizType === "ALL" ? undefined : bizType,
    bizId: bizId || undefined,
    keyword: keyword || undefined,
    page,
    pageSize: PAGE_SIZE,
  });
  const items = result.ok ? result.data.items.map(toLogItem) : [];
  const total = result.ok ? result.data.total : 0;

  const hrefForPage = (nextPage: number) => {
    const query = new URLSearchParams();
    if (bizType && bizType !== "ALL") query.set("bizType", bizType);
    if (bizId) query.set("bizId", bizId);
    if (keyword) query.set("keyword", keyword);
    if (nextPage > 1) query.set("page", String(nextPage));
    const value = query.toString();
    return value ? `/logs?${value}` : "/logs";
  };

  const columns: DataTableColumn<OperationLogItem>[] = [
    {
      key: "createdAt",
      header: "时间",
      width: "min-w-[140px]",
      render: (log) => (
        <span className="whitespace-nowrap text-[13px] tabular-nums text-ink-muted">
          {formatDateTime(log.createdAt)}
        </span>
      ),
    },
    {
      key: "user",
      header: "操作人",
      width: "min-w-[80px]",
      render: (log) => <span className="text-[14px] text-ink">{log.userName}</span>,
    },
    {
      key: "action",
      header: "动作",
      width: "min-w-[110px]",
      render: (log) => <span className="text-[14px] text-ink">{log.actionLabel}</span>,
    },
    {
      key: "biz",
      header: "对象",
      width: "min-w-[110px]",
      render: (log) => (
        <span className="text-[13px] text-ink-muted">
          {BIZ_LABELS[log.bizType] ?? log.bizType}
          {log.bizId !== "0" ? (
            <span className="ml-1 tabular-nums text-ink-faint">#{log.bizId}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: "summary",
      header: "摘要",
      width: "min-w-[320px]",
      render: (log) => <span className="text-[14px] leading-5 text-ink">{log.summary}</span>,
    },
    {
      key: "diff",
      header: "改前 / 改后",
      width: "min-w-[100px]",
      render: (log) => <Diff log={log} />,
    },
  ];

  return (
    <>
      <PageHeader
        title="操作日志"
        subtitle={`共 ${total} 条 · 只追加不修改 · 可按对象与关键词回查`}
      />

      <form method="get" action="/logs">
        <FilterBar
          actions={
            <>
              <Link href="/logs" className={buttonClass({ variant: "secondary" })}>
                重置
              </Link>
              <Button type="submit">查询</Button>
            </>
          }
        >
          <FilterField label="对象类型" className="w-[150px]">
            <select name="bizType" defaultValue={bizType} className="select w-full">
              {BIZ_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FilterField>

          <FilterField label="对象编号（商机 ID）" className="w-[170px]">
            <input
              name="bizId"
              defaultValue={bizId}
              className="input"
              placeholder="例如 1"
              autoComplete="off"
            />
          </FilterField>

          <FilterField label="关键词" className="w-[240px]">
            <input
              name="keyword"
              defaultValue={keyword}
              className="input"
              placeholder="操作人 / 动作 / 摘要"
              autoComplete="off"
            />
          </FilterField>
        </FilterBar>
      </form>

      <DataTable
        columns={columns}
        rows={items}
        rowKey={(log) => log.id}
        empty={
          <EmptyState
            title="没有符合条件的操作日志"
            description="试试更换对象类型，或清空对象编号与关键词。"
            action={
              <Link href="/logs" className={buttonClass({ variant: "secondary" })}>
                重置筛选
              </Link>
            }
          />
        }
      />

      <Pagination page={page} total={total} pageSize={PAGE_SIZE} hrefForPage={hrefForPage} />
    </>
  );
}
