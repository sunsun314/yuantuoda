import Link from "next/link";
import { buttonClass, Button } from "@/components/button";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { DeadlineRangeField } from "@/components/deadline-range-field";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { formatDateHour, formatDateTime } from "@/components/format";
import { Money } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { SortableHeader } from "@/components/sortable-header";
import { StatusTag } from "@/components/status-tag";
import { listActiveBidOwners, listActiveBids } from "@/lib/actions/active-bids";
import { defaultDeadlineDayRange } from "@/lib/convert";
import type { ActiveBidListItem, Stage } from "@/lib/types";

const PAGE_SIZE = 20;

const STAGE_OPTIONS: Array<{ value: Stage | "ALL"; label: string }> = [
  { value: "ALL", label: "全部阶段" },
  { value: "SHORTLISTED", label: "供应商匹配" },
  { value: "SOURCING", label: "询价" },
  { value: "SUPPLIER_SELECTED", label: "定商" },
  { value: "VERIFIED", label: "核实" },
  { value: "PRICED", label: "投递" },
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
  const rawStage = firstParam(params.stage) || "ALL";
  // 兼容旧链接：QUOTED 为历史兼容阶段，筛选统一合并到「定商」
  const stage = rawStage === "QUOTED" ? "SUPPLIER_SELECTED" : rawStage;
  const owner = firstParam(params.owner);
  const deadlineRange = firstParam(params.deadlineRange);
  const deadlineFromParam = firstParam(params.deadlineFrom);
  const deadlineToParam = firstParam(params.deadlineTo);
  const publishFrom = firstParam(params.publishFrom);
  const publishTo = firstParam(params.publishTo);
  const rawSort = firstParam(params.sort);
  const deadlineSort =
    rawSort === "deadline_desc" ? "deadline_desc" : "deadline_asc";
  const defaultRange = defaultDeadlineDayRange();
  const hasExplicitDeadlineDates = Boolean(deadlineFromParam || deadlineToParam);
  const useDefaultDeadlineRange =
    !hasExplicitDeadlineDates && deadlineRange !== "all";
  const deadlineFrom = useDefaultDeadlineRange
    ? defaultRange.from
    : hasExplicitDeadlineDates
      ? deadlineFromParam
      : "";
  const deadlineTo = useDefaultDeadlineRange
    ? defaultRange.to
    : hasExplicitDeadlineDates
      ? deadlineToParam
      : "";
  const parsedPage = Number(firstParam(params.page) || "1");
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? Math.floor(parsedPage) : 1;

  const [result, ownersResult] = await Promise.all([
    listActiveBids({
      keyword: keyword || undefined,
      stage: stage === "ALL" ? "ALL" : (stage as Stage),
      ownerId: owner || undefined,
      deadlineFrom: deadlineFrom || undefined,
      deadlineTo: deadlineTo || undefined,
      publishFrom: publishFrom || undefined,
      publishTo: publishTo || undefined,
      sort: deadlineSort,
      page,
      pageSize: PAGE_SIZE,
    }),
    listActiveBidOwners(),
  ]);
  const owners = ownersResult.ok ? ownersResult.data : [];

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
  const hasFilter =
    Boolean(keyword) ||
    stage !== "ALL" ||
    Boolean(owner) ||
    useDefaultDeadlineRange ||
    Boolean(deadlineFromParam || deadlineToParam) ||
    Boolean(publishFrom || publishTo);

  const buildHref = (options: { nextPage?: number; sort?: string } = {}) => {
    const query = new URLSearchParams();
    if (keyword) query.set("keyword", keyword);
    if (stage !== "ALL") query.set("stage", stage);
    if (owner) query.set("owner", owner);
    if (deadlineRange === "all" && !hasExplicitDeadlineDates) {
      query.set("deadlineRange", "all");
    } else {
      if (deadlineFromParam) query.set("deadlineFrom", deadlineFromParam);
      if (deadlineToParam) query.set("deadlineTo", deadlineToParam);
    }
    if (publishFrom) query.set("publishFrom", publishFrom);
    if (publishTo) query.set("publishTo", publishTo);
    const nextSort = options.sort ?? deadlineSort;
    if (nextSort === "deadline_desc") query.set("sort", "deadline_desc");
    const nextPage = options.nextPage ?? page;
    if (nextPage > 1) query.set("page", String(nextPage));
    const value = query.toString();
    return value ? `/opportunities?${value}` : "/opportunities";
  };
  const hrefForPage = (nextPage: number) => buildHref({ nextPage });
  const deadlineSortHref = () =>
    buildHref({
      nextPage: 1,
      sort: deadlineSort === "deadline_desc" ? "deadline_asc" : "deadline_desc",
    });

  const columns: DataTableColumn<ActiveBidListItem>[] = [
    {
      key: "code",
      header: "编号",
      width: "w-[11%]",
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
      width: "w-[20%]",
      render: (item) => (
        <Link
          href={`/opportunities/${item.id}`}
          className="block truncate text-[14px] font-medium text-ink hover:text-brand"
          title={item.title}
        >
          {item.title}
        </Link>
      ),
    },
    {
      key: "purchaser",
      header: "采购人",
      width: "w-[11%]",
      render: (item) => (
        <div
          className="truncate text-[13px] text-ink-muted"
          title={item.purchaser ?? "—"}
        >
          {item.purchaser ?? "—"}
        </div>
      ),
    },
    {
      key: "publishAt",
      header: "发布时间",
      width: "w-[10%]",
      render: (item) => {
        const publishText = formatDateTime(item.publishAt);
        return (
          <span
            className="block truncate text-[12px] tabular-nums text-ink-muted"
            title={publishText}
          >
            {publishText}
          </span>
        );
      },
    },
    {
      key: "deadline",
      header: (
        <SortableHeader
          label="截止时间"
          href={deadlineSortHref()}
          direction={deadlineSort === "deadline_desc" ? "desc" : "asc"}
        />
      ),
      width: "w-[10%]",
      render: (item) => {
        const deadlineText = formatDateTime(item.bidDeadline);
        return (
          <div className="min-w-0">
            <div
              className="truncate text-[12px] tabular-nums text-ink"
              title={deadlineText}
            >
              {deadlineText}
            </div>
            <div className="truncate text-[11px] text-status-warn">
              {item.daysLeft !== null && item.daysLeft !== undefined
                ? item.daysLeft < 0
                  ? `已截止 ${Math.abs(item.daysLeft)} 天`
                  : item.daysLeft === 0
                    ? "今天截止"
                    : `剩 ${item.daysLeft} 天`
                : "—"}
            </div>
          </div>
        );
      },
    },
    {
      key: "stage",
      header: "当前阶段",
      width: "w-[8%]",
      render: (item) => <StatusTag kind="stage" value={item.stage} />,
    },
    {
      key: "owner",
      header: "当前跟进人",
      width: "w-[8%]",
      render: (item) => (
        <span className="block truncate text-[13px] text-ink-muted">
          {item.ownerName ?? "未分配"}
        </span>
      ),
    },
    {
      key: "quotes",
      header: "报价/定商",
      width: "w-[8%]",
      render: (item) => (
        <div className="min-w-0">
          <div className="truncate text-[13px] tabular-nums text-ink">
            {item.validQuoteCount}/{item.quoteCount} 家
          </div>
          <div
            className="truncate text-[12px] text-ink-faint"
            title={item.selectedSupplierName ?? "未定商"}
          >
            {item.selectedSupplierName ?? "未定商"}
          </div>
        </div>
      ),
    },
    {
      key: "bidPrice",
      header: "投标价",
      width: "w-[7%]",
      align: "right",
      render: (item) => (
        <Money value={item.bidPrice} className="block truncate text-[13px] text-ink" />
      ),
    },
    {
      key: "actions",
      header: "操作",
      width: "w-[7%]",
      align: "right",
      render: (item) => (
        <div className="flex items-center justify-end gap-3 whitespace-nowrap">
          <Link
            href={`/opportunities/${item.id}`}
            className="text-[13px] text-brand hover:text-brand-dark"
          >
            进入
          </Link>
          <Link
            href={`/logs?bizType=OPPORTUNITY&bizId=${item.id}`}
            className="text-[13px] text-ink-muted hover:text-ink"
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
        title="AI投标执行"
        subtitle={`共 ${total} 个 · 显示供应商匹配到投递的项目，完成后离开本列表`}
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
          <FilterField label="当前跟进人" className="w-[180px]">
            <select name="owner" defaultValue={owner} className="select w-full">
              <option value="">全部跟进人</option>
              <option value="UNASSIGNED">未分配</option>
              {owners.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name} · {person.roleLabel}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField label="排序" className="w-[150px]">
            <select name="sort" defaultValue={deadlineSort} className="select w-full">
              <option value="deadline_asc">截止时间升序</option>
              <option value="deadline_desc">截止时间降序</option>
            </select>
          </FilterField>
          <DeadlineRangeField
            key={`deadline-${deadlineFrom}-${deadlineTo}`}
            label="截止时间区间"
            initialFrom={deadlineFrom}
            initialTo={deadlineTo}
          />
          <DeadlineRangeField
            key={`publish-${publishFrom}-${publishTo}`}
            label="发布时间"
            initialFrom={publishFrom}
            initialTo={publishTo}
            fromName="publishFrom"
            toName="publishTo"
            rangeName=""
            className="w-[280px]"
          />
        </FilterBar>
      </form>

      <DataTable
        tableClassName="table-fixed min-w-[1360px]"
        columns={columns}
        rows={items}
        rowKey={(item) => item.id}
        empty={
          <EmptyState
            title={hasFilter ? "没有符合条件的执行项目" : "当前没有执行中的投标"}
            description="还在立项、已经完成，或投标截止已过的项目不会出现在这里。"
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
