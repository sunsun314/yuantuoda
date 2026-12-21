"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button, buttonClass } from "@/components/button";
import { readDemoUser, type DemoUser } from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { formatDateTime } from "@/components/format";
import { ManagementHubTabs } from "@/components/management-hub-tabs";
import { PageHeader } from "@/components/page-header";
import { StatusTag } from "@/components/status-tag";
import { useToast } from "@/components/toast";
import { listCrawlRuns, triggerCrawlerRun } from "@/lib/actions/crawl-runs";
import {
  CRAWLER_SOURCE_DESCRIPTIONS,
  CRAWLER_SOURCE_OPTIONS,
} from "@/lib/dictionaries";
import type { CrawlRunListItem } from "@/lib/types";

interface SourceSummary {
  code: string;
  name: string;
  short: string;
  total: number;
  latest: CrawlRunListItem | null;
  error: string | null;
}

export default function CrawlRunsOverviewPage() {
  const { show } = useToast();
  const [user, setUser] = useState<DemoUser | null | undefined>(undefined);
  const [summaries, setSummaries] = useState<SourceSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [triggering, setTriggering] = useState<string | null>(null);

  useEffect(() => {
    setUser(readDemoUser());
  }, []);

  const allowed = Boolean(user && ["MANAGER", "ADMIN"].includes(user.role));

  useEffect(() => {
    if (!user || !allowed) return;
    let alive = true;
    setError(null);

    Promise.all(
      CRAWLER_SOURCE_OPTIONS.map(async (source) => {
        const result = await listCrawlRuns({
          actorId: user.id,
          source: source.code,
          page: 1,
          pageSize: 1,
        });
        if (!result.ok) {
          return {
            code: source.code,
            name: source.name,
            short: source.short ?? source.name,
            total: 0,
            latest: null,
            error: result.error,
          } satisfies SourceSummary;
        }
        return {
          code: source.code,
          name: source.name,
          short: source.short ?? source.name,
          total: result.data.total,
          latest: result.data.items[0] ?? null,
          error: null,
        } satisfies SourceSummary;
      }),
    )
      .then((items) => {
        if (!alive) return;
        setSummaries(items);
        const failed = items.find((item) => item.error);
        if (failed) setError(failed.error);
      })
      .catch(() => {
        if (alive) setError("爬虫概览加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [allowed, reloadToken, user]);

  // 有采集任务运行时，每 5 秒静默刷新一次进度。
  useEffect(() => {
    if (!allowed) return;
    const anyRunning = (summaries ?? []).some(
      (item) => item.latest?.status === "RUNNING",
    );
    if (!anyRunning) return;
    const timer = window.setInterval(() => {
      setReloadToken((token) => token + 1);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [allowed, summaries]);

  const handleTrigger = async (item: SourceSummary) => {
    if (!user) return;
    setTriggering(item.code);
    try {
      const result = await triggerCrawlerRun({
        actorId: user.id,
        source: item.code,
      });
      if (result.ok) {
        show(`已触发 ${item.short} 采集，稍后刷新查看运行记录`);
        window.setTimeout(() => setReloadToken((token) => token + 1), 4000);
      } else {
        show(result.error, "error");
      }
    } catch {
      show("触发采集失败，请稍后重试", "error");
    } finally {
      setTriggering(null);
    }
  };

  if (user === undefined) {
    return (
      <>
        <PageHeader title="爬虫管理" subtitle="正在加载…" />
        <div className="card h-48 animate-pulse bg-white" />
      </>
    );
  }

  if (!allowed) {
    return (
      <>
        <PageHeader title="爬虫管理" subtitle="仅负责人/管理员可访问" />
        <div className="card">
          <EmptyState
            title="没有访问权限"
            description="爬虫管理仅负责人或管理员可以维护，请使用 manager 账号登录。"
            action={
              <Link href="/login" className={buttonClass()}>
                去登录
              </Link>
            }
          />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="管理智能仓"
        subtitle="爬虫管理 · 按业务来源管理采集任务、运行记录与新增标讯"
      />

      <ManagementHubTabs />

      <section className="card mb-4 px-5 py-4">
        <div className="text-[14px] leading-6 text-ink-muted">
          每个爬虫来源独立管理运行记录。进入来源后可以按状态筛选、查看每轮扫描/新增明细，
          以及跳转到对应的标讯和原文链接。
        </div>
      </section>

      {error ? (
        <div className="card mb-4 px-4 py-3 text-[14px] text-status-danger">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="grid gap-3 lg:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <div key={index} className="card h-44 animate-pulse bg-white" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-3">
          {(summaries ?? []).map((item, index) => {
            const running = item.latest?.status === "RUNNING";
            const supported = ["crecgec", "crccep", "daqihui"].includes(item.code);
            const busy = triggering === item.code || running;
            return (
              <div key={item.code} className="card flex flex-col justify-between px-5 py-4">
                <Link href={`/crawl-runs/${item.code}`} className="group block">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand-soft text-[13px] font-semibold text-brand">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[12px] leading-4 text-ink-faint">
                          {item.short}
                        </div>
                        <h2 className="truncate text-[14px] font-semibold text-ink group-hover:text-brand">
                          {item.name}
                        </h2>
                      </div>
                    </div>
                    <span className="inline-flex items-center rounded bg-surface px-2 py-0.5 text-[12px] text-ink-muted">
                      {item.total} 轮记录
                    </span>
                  </div>
                  <p className="mt-3 text-[13px] leading-5 text-ink-muted">
                    {CRAWLER_SOURCE_DESCRIPTIONS[item.code] ??
                      "按该来源管理采集任务与运行记录。"}
                  </p>
                </Link>

                <div className="mt-4 flex flex-wrap items-end justify-between gap-2 border-t border-line pt-3">
                  <div className="min-w-0 text-[13px] leading-5">
                    <div className="text-ink-faint">最近一轮</div>
                    {item.latest ? (
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <StatusTag kind="crawl" value={item.latest.status} />
                        <span className="tabular-nums text-ink-muted">
                          {formatDateTime(item.latest.startedAt)}
                        </span>
                        <span className="text-ink-faint">
                          扫描 {item.latest.scannedCount} · 新增 {item.latest.newCount}
                        </span>
                      </div>
                    ) : (
                      <div className="text-ink-faint">还没有采集记录</div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleTrigger(item)}
                      disabled={!supported || busy}
                      title={supported ? undefined : "该来源尚未接入爬虫"}
                    >
                      {running
                        ? "运行中…"
                        : triggering === item.code
                          ? "触发中…"
                          : "立即采集"}
                    </Button>
                    <Link
                      href={`/crawl-runs/${item.code}`}
                      className="text-[13px] font-medium text-brand"
                    >
                      管理爬虫 →
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
