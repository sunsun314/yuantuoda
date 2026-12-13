"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/button";
import { cn } from "@/components/cn";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { readDemoUser } from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { formatDate, remainingLabel, remainingToneClass } from "@/components/format";
import type { Classification, NoticeListItem } from "@/components/app-types";
import { CRAWLER_SOURCE_OPTIONS, REGION_OPTIONS } from "@/lib/dictionaries";
import { MoneyCompact } from "@/components/money";
import { NoticeAiStatusField } from "@/components/notice-ai-status";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";
import { toNoticeListItem } from "@/components/view-adapters";
import { listNotices, updateNoticeAiStatus } from "@/lib/actions/notice";

const PAGE_SIZE = 20;

const CLASSIFICATION_OPTIONS = [
  { value: "ALL", label: "全部 AI 分类" },
  { value: "SIMPLE", label: "简单" },
  { value: "COMPLEX", label: "复杂" },
  { value: "UNKNOWN", label: "未知" },
];

const SCREENING_OPTIONS = [
  { value: "ALL", label: "全部 AI 筛选" },
  { value: "PASSED", label: "AI 识别通过" },
  { value: "FAILED", label: "AI 识别不通过" },
];

const DEADLINE_OPTIONS = [
  { value: "ACTIVE", label: "进行中" },
  { value: "EXPIRED", label: "已截止" },
  { value: "ALL", label: "全部" },
] as const;

type DeadlineFilter = (typeof DEADLINE_OPTIONS)[number]["value"];

const SCREENING_LABEL: Record<"PASSED" | "FAILED", string> = {
  PASSED: "通过",
  FAILED: "未通过",
};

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
  const region = searchParams.get("region") ?? "";
  const deadline = (searchParams.get("deadline") ?? "ACTIVE") as DeadlineFilter;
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
    aiScreening: "PASSED" | "FAILED";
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
      screening: screening === "ALL" ? "ALL" : (screening as "PASSED" | "FAILED"),
      source: source === "ALL" ? "ALL" : source,
      region: region || undefined,
      deadline,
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
  }, [keyword, classification, screening, source, region, deadline, page, reloadToken]);

  const items = data?.items ?? [];
  const total = data?.total ?? 0;

  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(page, lastPage);
  const hasFilter =
    Boolean(keyword) ||
    classification !== "ALL" ||
    screening !== "ALL" ||
    source !== "ALL" ||
    Boolean(region) ||
    deadline !== "ACTIVE";

  const onlyDeadlineFilter =
    !keyword &&
    classification === "ALL" &&
    screening === "ALL" &&
    source === "ALL" &&
    !region;
  const scopeLabel = hasFilter
    ? onlyDeadlineFilter && deadline === "EXPIRED"
      ? "已截止标讯"
      : onlyDeadlineFilter && deadline === "ALL"
        ? "全部标讯"
        : "筛选结果"
    : "进行中标讯";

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
    if (region) params.set("region", region);
    if (deadline !== "ACTIVE") params.set("deadline", deadline);
    if (nextPage > 1) params.set("page", String(nextPage));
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
    const nextRegion = String(data.get("region") ?? "");
    const nextDeadline = String(data.get("deadline") ?? "ACTIVE");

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
    if (nextRegion) params.set("region", nextRegion);
    if (nextDeadline && nextDeadline !== "ACTIVE") {
      params.set("deadline", nextDeadline);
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

  const columns: DataTableColumn<NoticeListItem>[] = [
    {
      key: "title",
      header: "标讯",
      width: "w-[32%]",
      render: (notice) => (
        <div className="min-w-0">
          <Link
            href={`/notices/${notice.id}`}
            title={notice.title}
            className="block truncate text-[13px] font-medium text-ink transition-colors hover:text-brand"
          >
            {notice.title}
          </Link>
          <div
            className="mt-0.5 truncate text-[10px] text-ink-faint"
            title={`${notice.purchaser} · ${notice.region} · ${notice.sourceLabel}`}
          >
            {notice.purchaser} · {notice.region} · {notice.sourceLabel}
          </div>
        </div>
      ),
    },
    {
      key: "aiScreening",
      header: "AI筛选",
      width: "w-[11%]",
      render: (notice) => {
        const value = notice.aiScreening ?? "FAILED";
        return (
          <select
            aria-label="AI筛选状态"
            className={cn(
              "h-7 w-full rounded border border-line bg-white px-1 text-[11px] focus:border-brand focus:outline-none",
              value === "PASSED" ? "text-status-ok" : "text-status-danger",
            )}
            value={value}
            onChange={(event) => {
              const next = event.target.value as "PASSED" | "FAILED";
              if (next === value) return;
              setEditError(null);
              setPendingEdit({
                notice,
                aiScreening: next,
                classification: notice.classification ?? "UNKNOWN",
              });
            }}
          >
            <option value="PASSED">通过</option>
            <option value="FAILED">未通过</option>
          </select>
        );
      },
    },
    {
      key: "aiClassification",
      header: "AI分类",
      width: "w-[11%]",
      render: (notice) => {
        const value = notice.classification ?? "UNKNOWN";
        return (
          <select
            aria-label="AI分类"
            className={cn(
              "h-7 w-full rounded border border-line bg-white px-1 text-[11px] focus:border-brand focus:outline-none",
              classificationTone(value),
            )}
            value={value}
            onChange={(event) => {
              const next = event.target.value as Classification;
              if (next === value) return;
              setEditError(null);
              setPendingEdit({
                notice,
                aiScreening: notice.aiScreening ?? "FAILED",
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
      width: "w-[11%]",
      render: (notice) => (
        <NoticeAiStatusField
          field="completeness"
          classification={notice.classification}
          confidence={notice.confidence}
          hasFiles={notice.hasFiles}
        />
      ),
    },
    {
      key: "budget",
      header: "预算",
      align: "right",
      width: "w-[10%]",
      render: (notice) => (
        <span className="text-[11px] text-ink">
          <MoneyCompact value={notice.budgetAmount} />
        </span>
      ),
    },
    {
      key: "deadline",
      header: "截止",
      width: "w-[12%]",
      render: (notice) => (
        <div className="min-w-0">
          <div
            className="truncate text-[11px] tabular-nums text-ink"
            title={formatDate(notice.bidDeadline)}
          >
            {formatDate(notice.bidDeadline).slice(5)}
          </div>
          <div
            className={cn(
              "truncate text-[10px]",
              remainingToneClass(notice.bidDeadline),
            )}
          >
            {remainingLabel(notice.bidDeadline)}
          </div>
        </div>
      ),
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      width: "w-[13%]",
      render: (notice) => (
        <div className="flex items-center justify-end gap-2 whitespace-nowrap">
          <Link
            href={`/notices/${notice.id}`}
            className="text-[11px] text-brand hover:text-brand-dark"
          >
            查看
          </Link>

          {notice.noticeStatus === "IGNORED" ||
          notice.classification === "UNKNOWN" ? (
            <Tooltip content="AI 分类未知，立项前需人工确认">
              <span className="cursor-not-allowed text-[11px] text-ink-faint">
                立项
              </span>
            </Tooltip>
          ) : (
            <Link
              href={`/notices/${notice.id}`}
              className="text-[11px] text-brand hover:text-brand-dark"
            >
              立项
            </Link>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="AI 投标标讯"
        subtitle={`${scopeLabel}共 ${total} 条 · 每页 ${PAGE_SIZE} 条 · 按截止时间排序`}
        actions={
          <Tooltip content="正式版支持">
            <Button variant="secondary" disabled>
              导入标讯
            </Button>
          </Tooltip>
        }
      />

      <form onSubmit={applyFilters}>
        <FilterBar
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
        >
          <FilterField label="关键词" className="w-[260px]">
            <input
              key={`keyword-${keyword}`}
              name="keyword"
              defaultValue={keyword}
              className="input"
              placeholder="标题 / 采购人 / 项目编号"
              autoComplete="off"
            />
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

          <FilterField label="AI 筛选" className="w-[160px]">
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

          <FilterField label="数据来源" className="w-[220px]">
            <select
              key={`source-${source}`}
              name="source"
              defaultValue={source}
              className="select w-full"
            >
              <option value="ALL">全部来源</option>
              {CRAWLER_SOURCE_OPTIONS.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.name}
                </option>
              ))}
            </select>
          </FilterField>

          <FilterField label="截止状态" className="w-[140px]">
            <select
              key={`deadline-${deadline}`}
              name="deadline"
              defaultValue={deadline}
              className="select w-full"
            >
              {DEADLINE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FilterField>

          <FilterField label="地区" className="w-[180px]">
            <select key={`region-${region}`} name="region" defaultValue={region} className="select w-full">
              <option value="">全部地区</option>
              {REGION_OPTIONS.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name}
                </option>
              ))}
            </select>
          </FilterField>
        </FilterBar>
      </form>

      <DataTable
        tableClassName="table-fixed"
        columns={columns}
        rows={items}
        rowKey={(notice) => notice.id}
        loading={loading || isPending}
        empty={
          <EmptyState
            title="没有符合条件的标讯"
            description="默认只展示未截止且未立项的标讯。已立项项目请在「AI投标执行」或「AI成交反馈」查看；已截止标讯可在「AI成交反馈」查看。"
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
                className="truncate text-[12px] text-ink-muted"
                title={pendingEdit.notice.title}
              >
                {pendingEdit.notice.title}
              </p>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2">
                  <span className="text-[12px] text-ink-muted">AI筛选</span>
                  <span className="text-[12px]">
                    <span className="text-ink-faint">
                      {SCREENING_LABEL[pendingEdit.notice.aiScreening ?? "FAILED"]}{" "}
                      →{" "}
                    </span>
                    <span
                      className={cn(
                        "font-medium",
                        pendingEdit.aiScreening === "PASSED"
                          ? "text-status-ok"
                          : "text-status-danger",
                      )}
                    >
                      {SCREENING_LABEL[pendingEdit.aiScreening]}
                    </span>
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2">
                  <span className="text-[12px] text-ink-muted">AI分类</span>
                  <span className="text-[12px]">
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
                <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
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
