import Link from "next/link";
import { BidReviewAdvicePanel } from "@/components/bid-review-advice-panel";
import { BidReviewButton } from "@/components/bid-review-dialog";
import { buttonClass, Button } from "@/components/button";
import { cn } from "@/components/cn";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { formatDateHour } from "@/components/format";
import { Money } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { StatusTag } from "@/components/status-tag";
import { bidReviewLabel } from "@/lib/bid-review";
import { listBidHistory, listHistoryPeople } from "@/lib/actions/bid-history";
import type { BidHistoryFilter, BidHistoryItem } from "@/lib/types";

const PAGE_SIZE = 20;

const STATUS_OPTIONS: Array<{ value: BidHistoryFilter; label: string }> = [
  { value: "SUBMITTED", label: "已投标" },
  { value: "ALL", label: "全部历史" },
  { value: "COMPLETED", label: "已完成投标" },
  { value: "EXPIRED", label: "已过期" },
  { value: "ABANDONED", label: "已作废" },
  { value: "FAILED", label: "流标" },
];

const DEFAULT_STATUS: BidHistoryFilter = "SUBMITTED";

const REVIEW_TONE: Record<string, string> = {
  SUCCESS: "bg-status-ok/10 text-status-ok",
  FAILED: "bg-status-danger/10 text-status-danger",
  EXCEPTION: "bg-status-warn/10 text-status-warn",
};

function firstParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function BidHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const keyword = firstParam(params.keyword);
  const status = (firstParam(params.status) || DEFAULT_STATUS) as BidHistoryFilter;
  const executorId = firstParam(params.executor);
  const reviewerId = firstParam(params.reviewer);
  const bidDate = firstParam(params.bidDate) === "today" ? "today" : "";
  const parsedPage = Number(firstParam(params.page) || "1");
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? Math.floor(parsedPage) : 1;

  const [result, people] = await Promise.all([
    listBidHistory({
      keyword: keyword || undefined,
      status,
      executorId: executorId || undefined,
      reviewerId: reviewerId || undefined,
      bidDate: bidDate === "today" ? "today" : undefined,
      page,
      pageSize: PAGE_SIZE,
    }),
    listHistoryPeople(),
  ]);

  if (!result.ok) {
    return (
      <>
        <PageHeader title="AI成交反馈" subtitle="加载失败" />
        <div className="card">
          <EmptyState
            title="AI成交反馈加载失败"
            description={result.error}
            action={
              <Link href="/history" className={buttonClass()}>
                重新加载
              </Link>
            }
          />
        </div>
      </>
    );
  }

  const { items, total } = result.data;
  const executors = people.ok ? people.data.executors : [];
  const reviewers = people.ok ? people.data.reviewers : [];
  const statusLabel =
    bidDate === "today"
      ? "今日完成投标"
      : STATUS_OPTIONS.find((option) => option.value === status)?.label ??
        "全部历史";
  const hasFilter =
    Boolean(keyword) ||
    status !== DEFAULT_STATUS ||
    Boolean(executorId) ||
    Boolean(reviewerId) ||
    Boolean(bidDate);

  const hrefForPage = (nextPage: number) => {
    const query = new URLSearchParams();
    if (keyword) query.set("keyword", keyword);
    if (status !== DEFAULT_STATUS) query.set("status", status);
    if (executorId) query.set("executor", executorId);
    if (reviewerId) query.set("reviewer", reviewerId);
    if (bidDate === "today") query.set("bidDate", "today");
    if (nextPage > 1) query.set("page", String(nextPage));
    const value = query.toString();
    return value ? `/history?${value}` : "/history";
  };

  const columns: DataTableColumn<BidHistoryItem>[] = [
    {
      key: "code",
      header: "编号",
      width: "w-[15%]",
      render: (item) => {
        const code = item.tenderCode ?? item.projectCode ?? "—";
        return (
          <span
            className="block truncate font-mono text-[12px] tabular-nums text-ink-muted"
            title={code}
          >
            {code}
          </span>
        );
      },
    },
    {
      key: "title",
      header: "项目名称",
      width: "w-[25%]",
      render: (item) => {
        const purchaser = item.purchaser ?? "—";
        const region = item.regionName ?? "—";
        return (
          <div className="min-w-0">
            <Link
              href={
                item.stage === "NEW"
                  ? `/notices/${item.id}`
                  : `/opportunities/${item.id}`
              }
              className="block truncate text-[14px] font-medium text-ink hover:text-brand"
              title={item.title}
            >
              {item.title}
            </Link>
            <div
              className="mt-0.5 truncate text-[12px] text-ink-faint"
              title={`${purchaser} · ${region}`}
            >
              {purchaser} · {region}
            </div>
          </div>
        );
      },
    },
    {
      key: "status",
      header: "状态",
      width: "w-[12%]",
      render: (item) => (
        <div className="flex min-w-0 flex-col items-start gap-1">
          <StatusTag kind="history" value={item.historyStatus} />
          <span
            className="max-w-full truncate text-[11px] text-ink-faint"
            title={`原阶段：${item.stageLabel}`}
          >
            原阶段 {item.stageLabel}
          </span>
        </div>
      ),
    },
    {
      key: "deadline",
      header: "截止",
      width: "w-[11%]",
      render: (item) => (
        <div className="min-w-0">
          <div
            className="truncate text-[12px] tabular-nums text-ink-muted"
            title={formatDateHour(item.bidDeadline)}
          >
            {formatDateHour(item.bidDeadline)}
          </div>
          <div
            className="truncate text-[11px] text-ink-faint"
            title={`执行人 ${item.ownerName ?? "未分配"} · 审核人 ${item.reviewerName ?? "未审核"}`}
          >
            {item.ownerName ?? "未分配"} / {item.reviewerName ?? "未审核"}
          </div>
        </div>
      ),
    },
    {
      key: "supplier",
      header: "供应商 / 投标价",
      width: "w-[13%]",
      render: (item) => (
        <div className="min-w-0">
          <div
            className="truncate text-[12px] text-ink-muted"
            title={item.selectedSupplierName ?? undefined}
          >
            {item.selectedSupplierName ?? "未定商"}
          </div>
          <div className="truncate text-[12px] tabular-nums text-ink">
            <Money value={item.bidPrice} className="text-[12px]" />
          </div>
        </div>
      ),
    },
    {
      key: "review",
      header: "复盘",
      width: "w-[8%]",
      render: (item) =>
        item.review ? (
          <span
            className={cn(
              "inline-flex h-5 items-center rounded px-1.5 text-[12px] font-medium",
              REVIEW_TONE[item.review.outcome] ?? "bg-surface text-ink-muted",
            )}
          >
            {bidReviewLabel(item.review.outcome)}
          </span>
        ) : (
          <span className="text-[12px] text-ink-faint">—</span>
        ),
    },
    {
      key: "actions",
      header: "操作",
      width: "w-[16%]",
      align: "right",
      render: (item) => (
        <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
          <Link
            href={item.stage === "NEW" ? `/notices/${item.id}` : `/opportunities/${item.id}`}
            className="text-[12px] text-brand hover:text-brand-dark"
          >
            查看
          </Link>
          <BidReviewButton
            opportunityId={item.id}
            title={item.title}
            review={item.review}
          />
          <Link
            href={`/logs?bizType=OPPORTUNITY&bizId=${item.id}`}
            className="text-[12px] text-ink-muted hover:text-ink"
          >
            日志
          </Link>
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="AI成交反馈"
        subtitle={`共 ${total} 个 · ${statusLabel}；正常进行中的项目不会出现`}
        actions={
          <Link href="/opportunities" className={buttonClass({ variant: "secondary" })}>
            AI投标执行
          </Link>
        }
      />

      <form method="get">
        {bidDate === "today" ? <input type="hidden" name="bidDate" value="today" /> : null}
        <FilterBar
          actions={
            <>
              <Link href="/history" className={buttonClass({ variant: "secondary" })}>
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
          <FilterField label="历史状态" className="w-[160px]">
            <select name="status" defaultValue={status} className="select w-full">
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField label="执行人" className="w-[180px]">
            <select name="executor" defaultValue={executorId} className="select w-full">
              <option value="">全部执行人</option>
              {executors.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name} · {person.roleLabel}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField label="审核人" className="w-[180px]">
            <select name="reviewer" defaultValue={reviewerId} className="select w-full">
              <option value="">全部审核人</option>
              {reviewers.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name} · {person.roleLabel}
                </option>
              ))}
            </select>
          </FilterField>
        </FilterBar>
      </form>

      <DataTable
        tableClassName="table-fixed min-w-[1280px]"
        columns={columns}
        rows={items}
        rowKey={(item) => item.id}
        empty={
          <EmptyState
            title={hasFilter ? "没有符合条件的成交记录" : "还没有已投标记录"}
            description="已投标、已过期、已作废或流标的项目会归档到这里；正常进行中的项目请到「AI投标执行」查看。"
            action={
              <Link href="/opportunities" className={buttonClass()}>
                查看 AI投标执行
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

      <div className="mt-4">
        <BidReviewAdvicePanel />
      </div>
    </>
  );
}
