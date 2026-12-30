"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, useTransition, type FormEvent } from "react";
import { Button, buttonClass } from "@/components/button";
import { cn } from "@/components/cn";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { DeadlineRangeField } from "@/components/deadline-range-field";
import { readDemoUser } from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, FilterField } from "@/components/filter-bar";
import {
  formatDateHour,
  formatDateTime,
  formatDateTimeSeconds,
  remainingLabel,
  remainingToneClass,
} from "@/components/format";
import type { Classification, NoticeListItem } from "@/components/app-types";
import { CRAWLER_SOURCE_OPTIONS } from "@/lib/dictionaries";
import {
  SCREENING_STATUS_LABELS,
  screeningStatusLabel,
} from "@/lib/notice-display";
import { NoticeAiStatusField } from "@/components/notice-ai-status";
import { NoticeLogButton } from "@/components/notice-log-timeline";
import { NoticeRestoreAction } from "@/components/notice-restore-action";
import { NoticeVoidAction } from "@/components/notice-void-action";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { SortableHeader } from "@/components/sortable-header";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";
import { toNoticeListItem } from "@/components/view-adapters";
import { listNotices, updateNoticeAiStatus } from "@/lib/actions/notice";
import { defaultDeadlineDayRange } from "@/lib/convert";

const PAGE_SIZE = 20;

const SOURCE_FILTER_OPTIONS = [
  ...CRAWLER_SOURCE_OPTIONS,
  { code: "manual", name: "手工录入" },
];

const CLASSIFICATION_OPTIONS = [
  { value: "ALL", label: "全部 AI 分类" },
  { value: "SIMPLE", label: "简单" },
  { value: "COMPLEX", label: "复杂" },
  { value: "UNKNOWN", label: "未知" },
];

const SCREENING_OPTIONS = [
  { value: "ALL", label: "全部 AI 筛选" },
  { value: "PASSED", label: SCREENING_STATUS_LABELS.PASSED },
  { value: "FAILED", label: SCREENING_STATUS_LABELS.FAILED },
  { value: "UNKNOWN", label: SCREENING_STATUS_LABELS.UNKNOWN },
];

const SCOPE_OPTIONS = [
  { value: "ACTIVE", label: "正常标讯" },
  { value: "VOIDED", label: "已作废" },
  { value: "ALL", label: "全部标讯" },
] as const;

type ScopeFilter = (typeof SCOPE_OPTIONS)[number]["value"];

function screeningTone(value: "PASSED" | "FAILED" | "UNKNOWN"): string {
  if (value === "PASSED") return "text-status-ok";
  if (value === "FAILED") return "text-status-danger";
  return "text-ink-muted";
}

const CLASSIFICATION_LABEL: Record<Classification, string> = {
  SIMPLE: "简单",
  COMPLEX: "复杂",
  UNKNOWN: "未知",
};

function classificationTone(value: Classification | null | undefined): string {
  if (value === "SIMPLE") return "text-status-ok";
  if (value === "COMPLEX") return "text-status-warn";
  return "text-ink-muted";
}

function NoticesFallback() {
  return (
    <>
      <PageHeader title="AI 投标标讯" subtitle="正在加载标讯…" />
      <div className="card mb-4 h-[74px]" />
      <div className="card space-y-3 p-5">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="flex gap-4">
            <span className="h-4 flex-1 animate-pulse rounded bg-line" />
            <span className="h-4 w-24 animate-pulse rounded bg-line" />
            <span className="h-4 w-16 animate-pulse rounded bg-line" />
          </div>
        ))}
      </div>
    </>
  );
}

function NoticesContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const keyword = searchParams.get("keyword") ?? "";
  const classification = searchParams.get("classification") ?? "ALL";
  const screening = searchParams.get("screening") ?? "ALL";
  const source = searchParams.get("source") ?? "ALL";
  const unassigned = searchParams.get("unassigned") === "1";
  const rawScope = searchParams.get("scope");
  const scope: ScopeFilter =
    rawScope === "VOIDED" || rawScope === "ALL" ? rawScope : "ACTIVE";
  const isActiveScope = scope === "ACTIVE";
  // 已超过截止时间且尚未立项的标讯不再查询；列表固定按未截止口径查询。
  const deadline = "ACTIVE" as const;
  const deadlineRange = searchParams.get("deadlineRange") ?? "";
  const deadlineFromParam = searchParams.get("deadlineFrom") ?? "";
  const deadlineToParam = searchParams.get("deadlineTo") ?? "";
  const publishFrom = searchParams.get("publishFrom") ?? "";
  const publishTo = searchParams.get("publishTo") ?? "";
  const rawSort = searchParams.get("sort");
  const deadlineSort =
    rawSort === "deadline_asc" || rawSort === "deadline_desc" ? rawSort : null;
  const expired = searchParams.get("expired") === "1";
  const defaultRange = defaultDeadlineDayRange();
  const hasExplicitDeadlineDates = Boolean(deadlineFromParam || deadlineToParam);
  const useDefaultDeadlineRange =
    isActiveScope && !expired && !hasExplicitDeadlineDates && deadlineRange !== "all";
  const deadlineFrom = !isActiveScope
    ? ""
    : expired
      ? deadlineFromParam
      : useDefaultDeadlineRange
        ? defaultRange.from
        : hasExplicitDeadlineDates
          ? deadlineFromParam
          : "";
  const deadlineTo = !isActiveScope
    ? ""
    : expired
      ? deadlineToParam
      : useDefaultDeadlineRange
        ? defaultRange.to
        : hasExplicitDeadlineDates
          ? deadlineToParam
          : "";
  const parsedPage = Number(searchParams.get("page") ?? "1");
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? Math.floor(parsedPage) : 1;

  const { show } = useToast();
  const [data, setData] = useState<{
    items: NoticeListItem[];
    total: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadToken, setReloadToken] = useState(0);
  const [pendingEdit, setPendingEdit] = useState<{
    notice: NoticeListItem;
    aiScreening: "PASSED" | "FAILED" | "UNKNOWN";
    classification: Classification;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);

    listNotices({
      keyword: keyword || undefined,
      classification: classification === "ALL" ? "ALL" : (classification as Classification),
      screening:
        screening === "ALL"
          ? "ALL"
          : (screening as "PASSED" | "FAILED" | "UNKNOWN"),
      source: source === "ALL" ? "ALL" : source,
      scope,
      unassignedOnly: isActiveScope && unassigned ? true : undefined,
      deadline: isActiveScope ? (expired ? "EXPIRED" : deadline) : undefined,
      expiredOnly: expired || undefined,
      deadlineFrom: isActiveScope ? deadlineFrom || undefined : undefined,
      deadlineTo: isActiveScope ? deadlineTo || undefined : undefined,
      publishFrom: publishFrom || undefined,
      publishTo: publishTo || undefined,
      sort: deadlineSort,
      page,
      pageSize: PAGE_SIZE,
    })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          setData({
            items: result.data.items.map(toNoticeListItem),
            total: result.data.total,
          });
        } else {
          setError(result.error);
        }
      })
      .catch(() => {
        if (alive) setError("标讯加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [
    keyword,
    classification,
    screening,
    source,
    scope,
    isActiveScope,
    unassigned,
    deadline,
    deadlineFrom,
    deadlineTo,
    expired,
    publishFrom,
    publishTo,
    deadlineSort,
    page,
    reloadToken,
  ]);

  const items = data?.items ?? [];
  const total = data?.total ?? 0;

  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(page, lastPage);
  const hasOtherFilter =
    Boolean(keyword) ||
    classification !== "ALL" ||
    screening !== "ALL" ||
    source !== "ALL" ||
    Boolean(publishFrom || publishTo) ||
    (isActiveScope && unassigned);

  const scopeLabel = expired
    ? hasOtherFilter
      ? "过期筛选结果"
      : "过期标讯"
    : scope === "VOIDED"
      ? hasOtherFilter
        ? "筛选结果"
        : "已作废标讯"
      : scope === "ALL"
        ? hasOtherFilter
          ? "筛选结果"
          : "全部标讯"
        : unassigned
          ? "可报名未跟进标讯"
          : hasOtherFilter
            ? "筛选结果"
            : useDefaultDeadlineRange
              ? "近 10 天截止标讯"
              : deadlineRange === "all"
                ? "全部进行中标讯"
                : "筛选结果";

  if (!data && loading) return <NoticesFallback />;

  if (error) {
    return (
      <>
        <PageHeader title="AI 投标标讯" subtitle="加载失败" />
        <div className="card">
          <EmptyState
            title="标讯加载失败"
            description={error}
            action={
              <Button variant="secondary" onClick={() => router.refresh()}>
                重新加载
              </Button>
            }
          />
        </div>
      </>
    );
  }

  const hrefForPage = (nextPage: number) => {
    const params = new URLSearchParams();
    if (keyword) params.set("keyword", keyword);
    if (classification && classification !== "ALL") params.set("classification", classification);
    if (screening && screening !== "ALL") params.set("screening", screening);
    if (source && source !== "ALL") params.set("source", source);
    if (scope !== "ACTIVE") params.set("scope", scope);
    if (expired) params.set("expired", "1");
    if (publishFrom) params.set("publishFrom", publishFrom);
    if (publishTo) params.set("publishTo", publishTo);
    if (isActiveScope) {
      if (unassigned) params.set("unassigned", "1");
      if (deadlineRange === "all" && !hasExplicitDeadlineDates) {
        params.set("deadlineRange", "all");
      } else {
        if (deadlineFromParam) params.set("deadlineFrom", deadlineFromParam);
        if (deadlineToParam) params.set("deadlineTo", deadlineToParam);
      }
    }
    if (deadlineSort) params.set("sort", deadlineSort);
    if (nextPage > 1) params.set("page", String(nextPage));
    const query = params.toString();
    return query ? `/notices?${query}` : "/notices";
  };

  const deadlineSortHref = () => {
    const params = new URLSearchParams(searchParams.toString());
    params.set(
      "sort",
      deadlineSort === "deadline_asc" ? "deadline_desc" : "deadline_asc",
    );
    params.delete("page");
    const query = params.toString();
    return query ? `/notices?${query}` : "/notices";
  };

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const nextKeyword = String(data.get("keyword") ?? "").trim();
    const nextClassification = String(data.get("classification") ?? "ALL");
    const nextScreening = String(data.get("screening") ?? "ALL");
    const nextSource = String(data.get("source") ?? "ALL");
    const rawNextScope = String(data.get("scope") ?? "ACTIVE");
    const nextScope: ScopeFilter =
      rawNextScope === "VOIDED" || rawNextScope === "ALL" ? rawNextScope : "ACTIVE";
    const nextIsActiveScope = nextScope === "ACTIVE";
    const nextDeadlineFrom = nextIsActiveScope
      ? String(data.get("deadlineFrom") ?? "").trim()
      : "";
    const nextDeadlineTo = nextIsActiveScope
      ? String(data.get("deadlineTo") ?? "").trim()
      : "";
    const nextDeadlineRange = nextIsActiveScope
      ? String(data.get("deadlineRange") ?? "").trim()
      : "";
    const nextExpired = expired;
    const nextPublishFrom = String(data.get("publishFrom") ?? "").trim();
    const nextPublishTo = String(data.get("publishTo") ?? "").trim();
    const nextUnassigned =
      nextIsActiveScope && unassigned && data.get("unassigned") === "1";

    if (nextDeadlineFrom && nextDeadlineTo && nextDeadlineFrom > nextDeadlineTo) {
      show("截止开始日期不能晚于结束日期", "error");
      return;
    }
    if (nextPublishFrom && nextPublishTo && nextPublishFrom > nextPublishTo) {
      show("发布时间开始日期不能晚于结束日期", "error");
      return;
    }

    const params = new URLSearchParams();
    if (nextKeyword) params.set("keyword", nextKeyword);
    if (nextClassification && nextClassification !== "ALL") {
      params.set("classification", nextClassification);
    }
    if (nextScreening && nextScreening !== "ALL") {
      params.set("screening", nextScreening);
    }
    if (nextSource && nextSource !== "ALL") {
      params.set("source", nextSource);
    }
    if (nextScope !== "ACTIVE") params.set("scope", nextScope);
    if (nextExpired) params.set("expired", "1");
    if (nextPublishFrom) params.set("publishFrom", nextPublishFrom);
    if (nextPublishTo) params.set("publishTo", nextPublishTo);
    if (deadlineSort) params.set("sort", deadlineSort);
    if (nextIsActiveScope) {
      if (nextUnassigned) params.set("unassigned", "1");
      if (nextDeadlineFrom) params.set("deadlineFrom", nextDeadlineFrom);
      if (nextDeadlineTo) params.set("deadlineTo", nextDeadlineTo);
      if (!nextDeadlineFrom && !nextDeadlineTo && nextDeadlineRange === "all") {
        params.set("deadlineRange", "all");
      }
    }
    const query = params.toString();

    startTransition(() => {
      router.replace(query ? `/notices?${query}` : "/notices");
    });
  };

  const resetFilters = () => {
    startTransition(() => {
      router.replace("/notices");
    });
  };

  const toggleExpired = () => {
    const params = new URLSearchParams(searchParams.toString());
    if (expired) {
      params.delete("expired");
    } else {
      params.set("expired", "1");
    }
    params.delete("page");
    const query = params.toString();
    startTransition(() => {
      router.replace(query ? `/notices?${query}` : "/notices");
    });
  };

  const confirmEdit = async () => {
    if (!pendingEdit) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const user = readDemoUser();
      const result = await updateNoticeAiStatus({
        noticeId: pendingEdit.notice.id,
        aiScreening: pendingEdit.aiScreening,
        classification: pendingEdit.classification,
        actorId: user?.id,
      });
      if (!result.ok) {
        setEditError(result.error);
        return;
      }
      show("AI 状态已更新");
      setPendingEdit(null);
      setReloadToken((token) => token + 1);
    } catch {
      setEditError("保存失败，请稍后重试");
    } finally {
      setSavingEdit(false);
    }
  };

  const listQuery = searchParams.toString();
  const listHref = listQuery ? `/notices?${listQuery}` : "/notices";
  const noticeHref = (noticeId: string) =>
    `/notices/${noticeId}?returnTo=${encodeURIComponent(listHref)}`;

  const columns: DataTableColumn<NoticeListItem>[] = [
    {
      key: "code",
      header: "编号",
      width: "w-[10%]",
      render: (notice) => {
        const code = notice.tenderCode || notice.projectCode || "—";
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
      key: "createdAt",
      header: "探测时间",
      width: "w-[12%]",
      render: (notice) => (
        <span
          className="block truncate text-[12px] tabular-nums text-ink-muted"
          title={formatDateTimeSeconds(notice.createdAt)}
        >
          {formatDateTimeSeconds(notice.createdAt)}
        </span>
      ),
    },
    {
      key: "publishAt",
      header: "发布时间",
      width: "w-[11%]",
      render: (notice) => {
        const publishText = formatDateTime(notice.publishAt);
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
      key: "title",
      header: "标讯名称",
      width: "w-[21%]",
      render: (notice) => {
        const isVoided = notice.stage === "ABANDONED";
        const isFailed = notice.stage === "FAILED";
        return (
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <Link
                href={noticeHref(notice.id)}
                title={notice.title}
                className="truncate text-[14px] font-medium text-ink transition-colors hover:text-brand"
              >
                {notice.title}
              </Link>
              {isVoided ? (
                <span className="shrink-0 rounded bg-ink-faint/10 px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                  已作废
                </span>
              ) : isFailed ? (
                <span className="shrink-0 rounded bg-status-danger/10 px-1.5 py-0.5 text-[10px] font-medium text-status-danger">
                  流标
                </span>
              ) : null}
            </div>
            <div
              className="mt-0.5 truncate text-[11px] text-ink-faint"
              title={`${notice.purchaser} · ${notice.region} · ${notice.sourceLabel}`}
            >
              {notice.purchaser} · {notice.region} · {notice.sourceLabel}
            </div>
            {isVoided && (notice.voidReason || notice.voidedAt) ? (
              <div
                className="mt-0.5 truncate text-[11px] text-status-danger"
                title={`${notice.voidReason ? `作废原因：${notice.voidReason}` : "未记录作废原因"}${
                  notice.voidedAt ? ` · 作废时间：${formatDateTimeSeconds(notice.voidedAt)}` : ""
                }`}
              >
                作废原因：{notice.voidReason || "未记录"}
                {notice.voidedAt ? ` · ${formatDateTimeSeconds(notice.voidedAt)}` : ""}
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      key: "aiScreening",
      header: "AI筛选",
      width: "w-[8%]",
      render: (notice) => {
        const value = notice.aiScreening ?? "UNKNOWN";
        return (
          <select
            aria-label="AI筛选状态"
            className={cn(
              "h-8 w-full rounded border border-line bg-white px-1.5 text-[12px] focus:border-brand focus:outline-none",
              screeningTone(value),
            )}
            value={value}
            onChange={(event) => {
              const next = event.target.value as "PASSED" | "FAILED" | "UNKNOWN";
              if (next === value) return;
              setEditError(null);
              setPendingEdit({
                notice,
                aiScreening: next,
                classification: notice.classification ?? "UNKNOWN",
              });
            }}
          >
            <option value="PASSED">{SCREENING_STATUS_LABELS.PASSED}</option>
            <option value="FAILED">{SCREENING_STATUS_LABELS.FAILED}</option>
            <option value="UNKNOWN">{SCREENING_STATUS_LABELS.UNKNOWN}</option>
          </select>
        );
      },
    },
    {
      key: "aiClassification",
      header: "AI分类",
      width: "w-[8%]",
      render: (notice) => {
        const value = notice.classification ?? "UNKNOWN";
        return (
          <select
            aria-label="AI分类"
            className={cn(
              "h-8 w-full rounded border border-line bg-white px-1.5 text-[12px] focus:border-brand focus:outline-none",
              classificationTone(value),
            )}
            value={value}
            onChange={(event) => {
              const next = event.target.value as Classification;
              if (next === value) return;
              setEditError(null);
              setPendingEdit({
                notice,
                aiScreening: notice.aiScreening ?? "UNKNOWN",
                classification: next,
              });
            }}
          >
            <option value="SIMPLE">简单</option>
            <option value="COMPLEX">复杂</option>
            <option value="UNKNOWN">未知</option>
          </select>
        );
      },
    },
    {
      key: "aiCompleteness",
      header: "数据完备",
      width: "w-[8%]",
      render: (notice) => (
        <NoticeAiStatusField
          field="completeness"
          classification={notice.classification}
          hasFiles={notice.hasFiles}
        />
      ),
    },
    {
      key: "deadline",
      header: (
        <SortableHeader
          label="截止时间"
          href={deadlineSortHref()}
          direction={
            deadlineSort === "deadline_asc"
              ? "asc"
              : deadlineSort === "deadline_desc"
                ? "desc"
                : null
          }
        />
      ),
      width: "w-[10%]",
      render: (notice) => {
        const deadlineText = formatDateHour(notice.bidDeadline);
        return (
          <div className="min-w-0">
            <div
              className="truncate text-[12px] tabular-nums text-ink"
              title={deadlineText}
            >
              {deadlineText}
            </div>
            <div
              className={cn(
                "truncate text-[11px]",
                remainingToneClass(notice.bidDeadline),
              )}
            >
              {remainingLabel(notice.bidDeadline)}
            </div>
          </div>
        );
      },
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      width: "w-[12%]",
      render: (notice) => {
        const isClosed = notice.stage === "ABANDONED" || notice.stage === "FAILED";
        return (
          <div className="flex items-center justify-end gap-2 whitespace-nowrap">
            <Link
              href={noticeHref(notice.id)}
              className="text-[12px] text-brand hover:text-brand-dark"
            >
              查看
            </Link>
            {isClosed ? (
              <>
                {notice.stage === "ABANDONED" ? (
                  <NoticeRestoreAction
                    noticeId={notice.id}
                    title={notice.title}
                    appearance="link"
                    onRestored={() => setReloadToken((token) => token + 1)}
                  />
                ) : null}
                <NoticeLogButton
                  noticeId={notice.id}
                  title={notice.title}
                  appearance="link"
                />
              </>
            ) : (
              <>
                <NoticeVoidAction
                  noticeId={notice.id}
                  appearance="link"
                  onVoided={() => setReloadToken((token) => token + 1)}
                />
                {notice.noticeStatus === "IGNORED" ||
                notice.classification === "UNKNOWN" ? (
                  <Tooltip content="AI 分类未知，立项前需人工确认">
                    <span className="cursor-not-allowed text-[12px] text-ink-faint">
                      立项
                    </span>
                  </Tooltip>
                ) : (
                  <Link
                    href={noticeHref(notice.id)}
                    className="text-[12px] text-brand hover:text-brand-dark"
                  >
                    立项
                  </Link>
                )}
              </>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <>
      <PageHeader
        title="AI 投标标讯"
        subtitle={`${scopeLabel}共 ${total} 条 · 每页 ${PAGE_SIZE} 条 · ${
          deadlineSort === "deadline_asc"
            ? "按截止时间升序"
            : deadlineSort === "deadline_desc"
              ? "按截止时间降序"
              : "按探测时间倒序"
        }`}
        actions={
          <Link href="/notices/new" className={buttonClass()}>
            手工录入标讯
          </Link>
        }
      />

      <form onSubmit={applyFilters}>
        {unassigned ? <input type="hidden" name="unassigned" value="1" /> : null}
        <FilterBar
          gapClassName="gap-x-5 gap-y-3"
          actions={
            <>
              <Button variant="secondary" onClick={resetFilters} disabled={isPending}>
                重置
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "筛选中…" : "查询"}
              </Button>
            </>
          }
          secondRow={
            <>
              <FilterField label="过期数据查询" className="w-[130px]">
                <button
                  type="button"
                  role="switch"
                  aria-checked={expired}
                  aria-label="过期数据查询"
                  onClick={toggleExpired}
                  disabled={isPending}
                  className={cn(
                    "flex h-9 w-full items-center justify-between rounded-md border px-3 text-[12px] font-medium transition-colors",
                    expired
                      ? "border-brand bg-brand-soft text-brand"
                      : "border-line bg-white text-ink-muted hover:border-brand/50",
                  )}
                >
                  <span>{expired ? "开" : "关"}</span>
                  <span
                    className={cn(
                      "relative h-5 w-9 rounded-full transition-colors",
                      expired ? "bg-brand" : "bg-line",
                    )}
                  >
                    <span
                      className={cn(
                        "absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform",
                        expired ? "translate-x-4" : "translate-x-0",
                      )}
                    />
                  </span>
                </button>
              </FilterField>

              <DeadlineRangeField
                key={`deadline-${deadlineFrom}-${deadlineTo}-${isActiveScope ? "on" : "off"}`}
                initialFrom={deadlineFrom}
                initialTo={deadlineTo}
                className="w-[270px]"
                disabled={!isActiveScope}
              />

              <DeadlineRangeField
                key={`publish-${publishFrom}-${publishTo}`}
                label="发布时间"
                initialFrom={publishFrom}
                initialTo={publishTo}
                fromName="publishFrom"
                toName="publishTo"
                rangeName=""
                className="w-[270px]"
              />
            </>
          }
        >
          <FilterField label="关键词" className="w-[220px]">
            <input
              key={`keyword-${keyword}`}
              name="keyword"
              defaultValue={keyword}
              className="input"
              placeholder="标题 / 采购人 / 编号"
              autoComplete="off"
            />
          </FilterField>

          <FilterField label="AI 筛选" className="w-[150px]">
            <select
              key={`screening-${screening}`}
              name="screening"
              defaultValue={screening}
              className="select w-full"
            >
              {SCREENING_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FilterField>

          <FilterField label="AI 分类" className="w-[140px]">
            <select
              key={`classification-${classification}`}
              name="classification"
              defaultValue={classification}
              className="select w-full"
            >
              {CLASSIFICATION_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FilterField>

          <FilterField label="数据来源" className="w-[150px]">
            <select
              key={`source-${source}`}
              name="source"
              defaultValue={source}
              className="select w-full"
            >
              <option value="ALL">全部来源</option>
              {SOURCE_FILTER_OPTIONS.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.name}
                </option>
              ))}
            </select>
          </FilterField>

          <FilterField label="标讯状态" className="w-[130px]">
            <select
              key={`scope-${scope}`}
              name="scope"
              defaultValue={scope}
              className="select w-full"
            >
              {SCOPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FilterField>

        </FilterBar>
      </form>

      <DataTable
        tableClassName="table-fixed min-w-[1440px]"
        columns={columns}
        rows={items}
        rowKey={(notice) => notice.id}
        loading={loading || isPending}
        empty={
          <EmptyState
            title="没有符合条件的标讯"
            description={
              expired
                ? "当前处于「过期数据查询」模式，只查询已超过投标截止时间且符合筛选条件的标讯；可关闭开关恢复默认标讯查询。"
                : "标讯列表不展示已超过投标截止时间且尚未立项的标讯；默认展示正常标讯，切换「标讯状态」可查询已作废或全部标讯。已立项项目请在「AI投标执行」或「AI成交反馈」查看。"
            }
            action={
              <Button variant="secondary" onClick={resetFilters}>
                重置筛选
              </Button>
            }
          />
        }
      />

      <Pagination
        page={currentPage}
        total={total}
        pageSize={PAGE_SIZE}
        hrefForPage={hrefForPage}
      />

      {pendingEdit ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-ai-status-title"
        >
          <div className="flex w-full max-w-[520px] flex-col overflow-hidden rounded-lg bg-white text-left shadow-card">
            <div className="flex h-14 items-center justify-between border-b border-line px-5">
              <h2
                id="confirm-ai-status-title"
                className="text-[15px] font-semibold text-ink"
              >
                确认修改 AI 状态
              </h2>
              <button
                type="button"
                className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface"
                onClick={() => setPendingEdit(null)}
                aria-label="关闭"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 px-5 py-4">
              <p
                className="truncate text-[13px] text-ink-muted"
                title={pendingEdit.notice.title}
              >
                {pendingEdit.notice.title}
              </p>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2">
                  <span className="text-[13px] text-ink-muted">AI筛选</span>
                  <span className="text-[13px]">
                    <span className="text-ink-faint">
                      {screeningStatusLabel(pendingEdit.notice.aiScreening)}{" "}
                      →{" "}
                    </span>
                    <span
                      className={cn(
                        "font-medium",
                        screeningTone(pendingEdit.aiScreening),
                      )}
                    >
                      {screeningStatusLabel(pendingEdit.aiScreening)}
                    </span>
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2">
                  <span className="text-[13px] text-ink-muted">AI分类</span>
                  <span className="text-[13px]">
                    <span className="text-ink-faint">
                      {CLASSIFICATION_LABEL[
                        pendingEdit.notice.classification ?? "UNKNOWN"
                      ]}{" "}
                      →{" "}
                    </span>
                    <span
                      className={cn(
                        "font-medium",
                        classificationTone(pendingEdit.classification),
                      )}
                    >
                      {CLASSIFICATION_LABEL[pendingEdit.classification]}
                    </span>
                  </span>
                </div>
              </div>

              {editError ? (
                <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[13px] text-status-danger">
                  {editError}
                </p>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
              <Button
                variant="secondary"
                onClick={() => setPendingEdit(null)}
                disabled={savingEdit}
              >
                取消
              </Button>
              <Button onClick={confirmEdit} disabled={savingEdit}>
                {savingEdit ? "保存中…" : "确认修改"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

export default function NoticesPage() {
  return (
    <Suspense fallback={<NoticesFallback />}>
      <NoticesContent />
    </Suspense>
  );
}
