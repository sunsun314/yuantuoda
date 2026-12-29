"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/button";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { readDemoUser, type DemoUser } from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { formatDateTime } from "@/components/format";
import { StatusTag } from "@/components/status-tag";
import { listCrawlRuns } from "@/lib/actions/crawl-runs";
import type { CrawlRunListItem, CrawlRunStatus } from "@/lib/types";

const PAGE_SIZE = 20;

const STATUS_OPTIONS: Array<{ value: CrawlRunStatus | "ALL"; label: string }> = [
  { value: "ALL", label: "全部状态" },
  { value: "SUCCESS", label: "成功" },
  { value: "PARTIAL", label: "部分成功" },
  { value: "FAILED", label: "失败" },
  { value: "STOPPED", label: "已停止" },
  { value: "NEED_MANUAL_LOGIN", label: "需人工登录" },
  { value: "RUNNING", label: "运行中" },
];

function formatDuration(seconds: number | null): string {
  if (seconds === null) return "—";
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest > 0 ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
}

export function CrawlRunList({
  source,
  sourceLabel,
}: {
  source: string;
  sourceLabel: string;
}) {
  const [currentUser, setCurrentUser] = useState<DemoUser | null | undefined>(undefined);
  const [items, setItems] = useState<CrawlRunListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<CrawlRunStatus | "ALL">("ALL");
  const [page, setPage] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
  const [detail, setDetail] = useState<CrawlRunListItem | null>(null);

  useEffect(() => {
    setCurrentUser(readDemoUser());
  }, []);

  const allowed = Boolean(
    currentUser && ["MANAGER", "ADMIN"].includes(currentUser.role),
  );

  useEffect(() => {
    if (!currentUser || !allowed) return;
    let alive = true;
    setError(null);

    listCrawlRuns({
      actorId: currentUser.id,
      source,
      status: status === "ALL" ? "ALL" : status,
      page,
      pageSize: PAGE_SIZE,
    })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          setItems(result.data.items);
          setTotal(result.data.total);
        } else {
          setItems([]);
          setTotal(0);
          setError(result.error);
        }
      })
      .catch(() => {
        if (alive) setError("爬虫记录加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [allowed, currentUser, page, reloadToken, source, status]);

  // 列表里存在运行中的任务时，每 5 秒静默刷新进度。
  useEffect(() => {
    if (!allowed) return;
    const anyRunning = items.some((run) => run.status === "RUNNING");
    if (!anyRunning) return;
    const timer = window.setInterval(() => {
      setReloadToken((token) => token + 1);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [allowed, items]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const reset = () => {
    setStatus("ALL");
    setPage(1);
  };

  const columns: DataTableColumn<CrawlRunListItem>[] = [
    {
      key: "startedAt",
      header: "开始时间",
      width: "min-w-[140px]",
      render: (run) => (
        <span className="whitespace-nowrap text-[13px] tabular-nums text-ink">
          {formatDateTime(run.startedAt)}
        </span>
      ),
    },
    {
      key: "status",
      header: "状态",
      width: "min-w-[90px]",
      render: (run) => <StatusTag kind="crawl" value={run.status} />,
    },
    {
      key: "finishedAt",
      header: "结束时间",
      width: "min-w-[140px]",
      render: (run) => (
        <span className="text-[13px] tabular-nums text-ink-muted">
          {formatDateTime(run.finishedAt)}
        </span>
      ),
    },
    {
      key: "duration",
      header: "耗时",
      width: "min-w-[80px]",
      render: (run) => (
        <span className="text-[13px] tabular-nums text-ink-muted">
          {formatDuration(run.durationSeconds)}
        </span>
      ),
    },
    {
      key: "scanned",
      header: "扫描",
      width: "min-w-[60px]",
      align: "right",
      render: (run) => (
        <span className="text-[13px] tabular-nums text-ink-muted">{run.scannedCount}</span>
      ),
    },
    {
      key: "newCount",
      header: "新增",
      width: "min-w-[60px]",
      align: "right",
      render: (run) => (
        <span className="text-[13px] font-medium tabular-nums text-ink">{run.newCount}</span>
      ),
    },
    {
      key: "error",
      header: "错误 / 说明",
      width: "min-w-[180px]",
      render: (run) =>
        run.errorMessage ? (
          <span
            className="block max-w-[220px] truncate text-[13px] text-status-danger"
            title={run.errorMessage}
          >
            {run.errorMessage}
          </span>
        ) : (
          <span className="text-[13px] text-ink-faint">—</span>
        ),
    },
    {
      key: "actions",
      header: "操作",
      width: "min-w-[80px]",
      align: "right",
      render: (run) => (
        <Button size="sm" variant="secondary" onClick={() => setDetail(run)}>
          明细
        </Button>
      ),
    },
  ];

  if (currentUser === undefined) {
    return (
      <div className="card p-6">
        <div className="h-4 w-40 animate-pulse rounded bg-line" />
      </div>
    );
  }

  if (!allowed) {
    return (
      <div className="card">
        <EmptyState
          title="没有访问权限"
          description="爬虫管理仅负责人/管理员可查看，请使用 manager 账号登录。"
          action={
            <Link href="/login" className="text-[14px] text-brand hover:underline">
              去登录
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <>
      <FilterBar
        actions={
          <>
            <Button variant="secondary" onClick={reload} disabled={loading}>
              刷新
            </Button>
            <Button variant="secondary" onClick={reset}>
              重置
            </Button>
            <Button onClick={() => setPage(1)}>查询</Button>
          </>
        }
      >
        <FilterField label="状态" className="w-[160px]">
          <select
            className="select w-full"
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as CrawlRunStatus | "ALL")
            }
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>
        <div className="flex items-end pb-2 text-[13px] text-ink-faint">
          当前来源：{sourceLabel}
        </div>
      </FilterBar>

      {error ? (
        <div className="card mb-4 px-4 py-3 text-[14px] text-status-danger">{error}</div>
      ) : null}

      <DataTable
        columns={columns}
        rows={items}
        rowKey={(run) => run.id}
        loading={loading}
        empty={
          <EmptyState
            title="还没有采集记录"
            description="调整状态筛选，或者运行一次该来源的爬虫任务。"
          />
        }
      />

      {total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-1 pt-3 text-[14px] text-ink-muted">
          <span>
            共 <span className="tabular-nums text-ink">{total}</span> 轮 · 每页 {PAGE_SIZE} 轮 · 第{" "}
            <span className="tabular-nums text-ink">{page}</span> /{" "}
            {Math.max(1, Math.ceil(total / PAGE_SIZE))} 页
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              上一页
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= Math.ceil(total / PAGE_SIZE)}
              onClick={() => setPage((current) => current + 1)}
            >
              下一页
            </Button>
          </div>
        </div>
      ) : null}

      {detail ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6">
          <div className="flex max-h-full w-full max-w-[720px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
            <div className="flex h-14 items-center justify-between border-b border-line px-5">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">本轮采集明细</h2>
                <p className="text-[12px] text-ink-faint">
                  {detail.sourceLabel} · {formatDateTime(detail.startedAt)} · 新增{" "}
                  {detail.newCount} 条
                  {detail.items.filter((item) => item.stored === false).length > 0
                    ? ` · 扫描未入库 ${detail.items.filter((item) => item.stored === false).length} 条`
                    : ""}
                </p>
              </div>
              <button
                type="button"
                className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface"
                onClick={() => setDetail(null)}
                aria-label="关闭"
              >
                ✕
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {(() => {
                const storedItems = detail.items.filter((item) => item.stored !== false);
                const missedItems = detail.items.filter((item) => item.stored === false);
                if (storedItems.length === 0 && missedItems.length === 0) {
                  return (
                    <p className="py-8 text-center text-[14px] text-ink-muted">
                      本轮没有新增标讯
                      {detail.errorMessage ? `：${detail.errorMessage}` : "。"}
                    </p>
                  );
                }
                return (
                  <div className="space-y-5">
                    {storedItems.length > 0 ? (
                      <section>
                        <h3 className="mb-1 text-[13px] font-semibold text-ink">
                          已入库标讯（{storedItems.length}）
                        </h3>
                        <ul className="divide-y divide-line">
                          {storedItems.map((item, index) => (
                            <li
                              key={`${item.externalId ?? index}`}
                              className="flex items-center justify-between gap-3 py-2.5"
                            >
                              <div className="min-w-0">
                                <div className="truncate text-[14px] font-medium text-ink">
                                  {item.title}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-3">
                                {item.sourceUrl ? (
                                  <a
                                    href={item.sourceUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-[13px] text-ink-muted hover:underline"
                                  >
                                    原文 ↗
                                  </a>
                                ) : null}
                                {item.noticeId ? (
                                  <Link
                                    href={`/notices/${item.noticeId}`}
                                    className="text-[13px] text-brand hover:underline"
                                    onClick={() => setDetail(null)}
                                  >
                                    查看标讯
                                  </Link>
                                ) : (
                                  <span className="text-[13px] text-ink-faint">—</span>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null}
                    {missedItems.length > 0 ? (
                      <section>
                        <h3 className="mb-1 text-[13px] font-semibold text-status-warn">
                          扫描但未入库（{missedItems.length}）
                        </h3>
                        <ul className="divide-y divide-line rounded-md border border-status-warn/30 bg-status-warn/5">
                          {missedItems.map((item, index) => (
                            <li
                              key={`missed-${item.externalId ?? index}`}
                              className="px-3 py-2.5"
                            >
                              <div className="text-[13px] font-medium leading-5 text-ink">
                                {item.title}
                              </div>
                              {item.reason ? (
                                <div className="mt-0.5 text-[12px] leading-5 text-status-warn">
                                  {item.reason}
                                </div>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null}
                  </div>
                );
              })()}
            </div>

            <div className="flex h-14 items-center justify-end border-t border-line px-5">
              <Button variant="secondary" onClick={() => setDetail(null)}>
                关闭
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
