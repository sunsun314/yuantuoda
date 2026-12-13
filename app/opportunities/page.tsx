import Link from "next/link";
import { buttonClass, Button } from "@/components/button";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { formatDate } from "@/components/format";
import { Money } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { StatusTag } from "@/components/status-tag";
import { listActiveBids } from "@/lib/actions/active-bids";
import type { ActiveBidListItem, Stage } from "@/lib/types";

const PAGE_SIZE = 20;

const STAGE_OPTIONS: Array<{ value: Stage | "ALL"; label: string }> = [
  { value: "ALL", label: "全部阶段" },
  { value: "SHORTLISTED", label: "入围（待询价）" },
  { value: "SOURCING", label: "询价中" },
  { value: "QUOTED", label: "已报价" },
  { value: "SUPPLIER_SELECTED", label: "已定商" },
  { value: "VERIFIED", label: "已核实" },
  { value: "PRICED", label: "已定价" },
  { value: "DOC_READY", label: "文件就绪" },
];

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function ActiveBidsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const keyword = firstParam(params.keyword);
  const stage = firstParam(params.stage) || "ALL";
  const parsedPage = Number(firstParam(params.page) || "1");
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? Math.floor(parsedPage) : 1;

  const result = await listActiveBids({
    keyword: keyword || undefined,
    stage: stage === "ALL" ? "ALL" : (stage as Stage),
    page,
    pageSize: PAGE_SIZE,
  });

  if (!result.ok) {
    return (
      <>
        <PageHeader title="AI投标执行" subtitle="加载失败" />
        <div className="card">
          <EmptyState
            title="AI投标执行加载失败"
            description={result.error}
            action={
              <Link href="/opportunities" className={buttonClass()}>
                重新加载
              </Link>
            }
          />
        </div>
      </>
    );
  }

  const { items, total } = result.data;
  const hasFilter = Boolean(keyword) || stage !== "ALL";

  const hrefForPage = (nextPage: number) => {
    const query = new URLSearchParams();
    if (keyword) query.set("keyword", keyword);
    if (stage !== "ALL") query.set("stage", stage);
    if (nextPage > 1) query.set("page", String(nextPage));
    const value = query.toString();
    return value ? `/opportunities?${value}` : "/opportunities";
  };

  const columns: DataTableColumn<ActiveBidListItem>[] = [
    {
      key: "title",
      header: "项目",
      width: "min-w-[220px]",
      render: (item) => (
        <div className="min-w-0">
          <Link
            href={`/opportunities/${item.id}`}
            className="block max-w-[280px] truncate text-[13px] font-medium text-ink hover:text-brand"
            title={item.title}
          >
            {item.title}
          </Link>
          <span className="text-[11px] text-ink-faint">
            {item.projectCode ?? item.externalId ?? "—"}
          </span>
        </div>
      ),
    },
    {
      key: "purchaser",
      header: "采购人 / 地区",
      width: "min-w-[150px]",
      render: (item) => (
        <div className="min-w-0">
          <div className="max-w-[170px] truncate text-[12px] text-ink-muted">
            {item.purchaser ?? "—"}
          </div>
          <div className="text-[11px] text-ink-faint">{item.regionName ?? "—"}</div>
        </div>
      ),
    },
    {
      key: "stage",
      header: "当前阶段",
      width: "min-w-[90px]",
      render: (item) => <StatusTag kind="stage" value={item.stage} />,
    },
    {
      key: "deadline",
      header: "投标截止",
      width: "min-w-[120px]",
      render: (item) => (
        <div>
          <div className="text-[12px] tabular-nums text-ink">{formatDate(item.bidDeadline)}</div>
          <div className="text-[11px] text-status-warn">剩 {item.daysLeft} 天</div>
        </div>
      ),
    },
    {
      key: "owner",
      header: "负责人",
      width: "min-w-[70px]",
      render: (item) => (
        <span className="text-[12px] text-ink-muted">{item.ownerName ?? "未分配"}</span>
      ),
    },
    {
      key: "quotes",
      header: "报价 / 定商",
      width: "min-w-[140px]",
      render: (item) => (
        <div className="min-w-0">
          <div className="text-[12px] tabular-nums text-ink">
            {item.validQuoteCount}/{item.quoteCount} 家
          </div>
          <div className="max-w-[150px] truncate text-[11px] text-ink-faint">
            {item.selectedSupplierName ?? "未定商"}
          </div>
        </div>
      ),
    },
    {
      key: "bidPrice",
      header: "投标价",
      width: "min-w-[100px]",
      align: "right",
      render: (item) => <Money value={item.bidPrice} className="text-[12px] text-ink" />,
    },
    {
      key: "actions",
      header: "操作",
      width: "min-w-[90px]",
      align: "right",
      render: (item) => (
        <div className="flex items-center justify-end gap-3">
          <Link
            href={`/opportunities/${item.id}`}
            className="text-[12px] text-brand hover:text-brand-dark"
          >
            进入
          </Link>
          <Link
            href={`/logs?bizType=OPPORTUNITY&bizId=${item.id}`}
            className="text-[12px] text-ink-muted hover:text-ink"
          >
            日志
          </Link>
        </div>
      ),
    },
  ];;

  return (
    <>
      <PageHeader
        title="AI投标执行"
        subtitle={`共 ${total} 个 · 仅显示「入围 → 文件就绪」且投标截止未过的项目`}
        actions={
          <Link href="/notices" className={buttonClass({ variant: "secondary" })}>
            去标讯找标
          </Link>
        }
      />

      <form method="get">
        <FilterBar
          actions={
            <>
              <Link
                href="/opportunities"
                className={buttonClass({ variant: "secondary" })}
              >
                重置
              </Link>
              <Button type="submit">查询</Button>
            </>
          }
        >
          <FilterField label="关键词" className="w-[280px]">
            <input
              name="keyword"
              defaultValue={keyword}
              className="input"
              placeholder="项目名称 / 项目编号 / 采购人"
              autoComplete="off"
            />
          </FilterField>
          <FilterField label="当前阶段" className="w-[180px]">
            <select name="stage" defaultValue={stage} className="select w-full">
              {STAGE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FilterField>
        </FilterBar>
      </form>

      <DataTable
        columns={columns}
        rows={items}
        rowKey={(item) => item.id}
        empty={
          <EmptyState
            title={hasFilter ? "没有符合条件的执行项目" : "当前没有执行中的投标"}
            description="未入围（新建）、已投标、已结束或投标截止已过的项目不会出现在这里。"
            action={
              <Link href="/notices" className={buttonClass()}>
                去标讯找标
              </Link>
            }
          />
        }
      />

      <Pagination
        page={page}
        total={total}
        pageSize={PAGE_SIZE}
        hrefForPage={hrefForPage}
      />
    </>
  );
}
