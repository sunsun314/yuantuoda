"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BigScreenPanel } from "@/components/bigscreen-panel";
import { buttonClass } from "@/components/button";
import { cn } from "@/components/cn";
import { DailyLineChart, type MetricKey } from "@/components/daily-line-chart";
import { readDemoUser, type DemoUser } from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { SourceLineChart, MultiSeriesLineChart } from "@/components/source-line-chart";
import {
  getBigScreenStats,
  getCaseStageStats,
  getOrgDailyStats,
  getPersonalDailyStats,
} from "@/lib/actions/stats";
import type {
  BigScreenStats,
  CaseDimensionStats,
  CaseStageRow,
  OrgDailyStats,
  PersonalDailyStats,
} from "@/lib/types";

type DimensionTab = "org" | "person" | "case" | "bigscreen";

const DIMENSION_TABS: Array<{ value: DimensionTab; label: string }> = [
  { value: "org", label: "组织维度" },
  { value: "person", label: "个人维度" },
  { value: "case", label: "案件维度" },
  { value: "bigscreen", label: "大屏展示" },
];

const ORG_METRICS: Array<{ key: MetricKey; label: string; hint: string }> = [
  { key: "bids", label: "完成投标", hint: "按投标时间统计" },
  { key: "quotes", label: "回收供应商报价", hint: "按有效报价更新时间统计" },
  { key: "followed", label: "新开始跟进标讯", hint: "按立项审批通过时间统计" },
];

const PERSONAL_METRICS: Array<{
  key: "followed" | "bids" | "quotes";
  label: string;
  hint: string;
}> = [
  { key: "followed", label: "每日新增跟进", hint: "每个业务员一条线；虚线为团队人均" },
  { key: "bids", label: "每日完成投标", hint: "每个业务员一条线；虚线为团队人均" },
  { key: "quotes", label: "每日回收报价", hint: "每个业务员一条线；虚线为团队人均" },
];

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function Segmented({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: DimensionTab; label: string }>;
  value: DimensionTab;
  onChange: (value: DimensionTab) => void;
}) {
  return (
    <div className="inline-flex rounded-md border border-line bg-surface p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded px-3 py-1.5 text-[12px] font-medium transition-colors",
            value === option.value
              ? "bg-white text-brand shadow-sm"
              : "text-ink-muted hover:text-ink",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function OrgMetricCard({
  metric,
  stats,
}: {
  metric: { key: MetricKey; label: string; hint: string };
  stats: OrgDailyStats;
}) {
  return (
    <section className="card flex h-full flex-col px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold text-ink">{metric.label}</h2>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">{metric.hint}</p>
        </div>
        <div className="text-right">
          <div className="text-[24px] font-semibold leading-8 tabular-nums text-ink">
            {stats.totals[metric.key]}
          </div>
          <div className="text-[11px] text-ink-faint">
            近 {stats.days} 天 · 今日 {stats.today[metric.key]}
          </div>
        </div>
      </div>
      <div className="mt-3 flex-1">
        <DailyLineChart points={stats.points} metrics={[metric.key]} />
      </div>
    </section>
  );
}

function OrgSourceCard({ stats }: { stats: OrgDailyStats }) {
  const total = stats.crawlSources.reduce(
    (sum, item) => sum + item.counts.reduce((acc, count) => acc + count, 0),
    0,
  );
  const today = stats.crawlSources.reduce(
    (sum, item) => sum + (item.counts[item.counts.length - 1] ?? 0),
    0,
  );

  return (
    <section className="card flex h-full flex-col px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold text-ink">爬虫新增</h2>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">
            每日新获取标讯，按数据来源区分。
          </p>
        </div>
        <div className="text-right">
          <div className="text-[24px] font-semibold leading-8 tabular-nums text-ink">
            {total}
          </div>
          <div className="text-[11px] text-ink-faint">
            近 {stats.days} 天 · 今日 {today}
          </div>
        </div>
      </div>
      <div className="mt-3 flex-1">
        <SourceLineChart
          dates={stats.points.map((point) => point.date)}
          series={stats.crawlSources}
        />
      </div>
    </section>
  );
}

function PersonalKpi({
  label,
  value,
  hint,
}: {
  label: string;
  value: number;
  hint: string;
}) {
  return (
    <section className="card px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] text-ink-muted">{label}</span>
        <span className="text-[11px] text-ink-faint">个人维度</span>
      </div>
      <div className="mt-2 text-[28px] font-semibold leading-9 tabular-nums text-ink">
        {value}
      </div>
      <div className="mt-1 text-[12px] leading-5 text-ink-faint">{hint}</div>
    </section>
  );
}

function PersonalMetricCard({
  metric,
  stats,
}: {
  metric: { key: "followed" | "bids" | "quotes"; label: string; hint: string };
  stats: PersonalDailyStats;
}) {
  const dates = stats.users[0]?.points.map((point) => point.date) ?? [];
  const averageCounts = dates.map((_, index) =>
    stats.userCount > 0
      ? round1(
          stats.users.reduce(
            (sum, user) => sum + (user.points[index]?.[metric.key] ?? 0),
            0,
          ) / stats.userCount,
        )
      : 0,
  );
  const series = [
    ...stats.users.map((user) => ({
      key: user.userId,
      label: user.name,
      counts: user.points.map((point) => point[metric.key]),
    })),
    {
      key: "__average__",
      label: "人均",
      counts: averageCounts,
      color: "#64748b",
      dashed: true,
      showDots: false,
    },
  ];
  const total = stats.users.reduce(
    (sum, user) => sum + user.totals[metric.key],
    0,
  );
  const today = stats.users.reduce(
    (sum, user) => sum + (user.points[user.points.length - 1]?.[metric.key] ?? 0),
    0,
  );

  return (
    <section className="card flex h-full flex-col px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-ink">{metric.label}</h2>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">{metric.hint}</p>
        </div>
        <div className="text-right">
          <div className="text-[24px] font-semibold leading-8 tabular-nums text-ink">
            {total}
          </div>
          <div className="text-[11px] text-ink-faint">
            近 {stats.days} 天 · 今日 {today}
          </div>
        </div>
      </div>
      <div className="mt-3 flex-1">
        <MultiSeriesLineChart
          dates={dates}
          series={series}
          ariaLabel={`个人维度${metric.label}按业务员折线图`}
        />
      </div>
    </section>
  );
}

function PersonalDimension({
  stats,
  loading,
  error,
  days,
  onDaysChange,
}: {
  stats: PersonalDailyStats | null;
  loading: boolean;
  error: string | null;
  days: number;
  onDaysChange: (days: number) => void;
}) {
  return (
    <>
      <section className="card mt-4 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-ink">
              个人维度 · 人均与业务员统计
            </h2>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              按业务员角色统计人均指标，以及每人每日新增跟进 / 完成投标。
            </p>
          </div>
          <select
            className="select w-[120px]"
            value={days}
            onChange={(event) => onDaysChange(Number(event.target.value))}
          >
            <option value={7}>近 7 天</option>
            <option value={14}>近 14 天</option>
            <option value={30}>近 30 天</option>
          </select>
        </div>
      </section>

      {error ? (
        <div className="card mt-4 px-4 py-3 text-[13px] text-status-danger">
          {error}
        </div>
      ) : loading || !stats ? (
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="card h-28 animate-pulse bg-white" />
          ))}
        </div>
      ) : stats.userCount === 0 ? (
        <div className="card mt-4">
          <EmptyState
            title="暂无业务员用户"
            description="启用状态的业务员/寻源账号会出现在这里。"
          />
        </div>
      ) : (
        <>
          <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <PersonalKpi
              label="业务员数"
              value={stats.userCount}
              hint="启用状态的业务员 / 寻源账号"
            />
            <PersonalKpi
              label="人均新增跟进"
              value={stats.perCapita.followed}
              hint={`近 ${stats.days} 天总计 ${stats.totals.followed} 个`}
            />
            <PersonalKpi
              label="人均回收报价"
              value={stats.perCapita.quotes}
              hint={`近 ${stats.days} 天总计 ${stats.totals.quotes} 条`}
            />
            <PersonalKpi
              label="人均完成投标"
              value={stats.perCapita.bids}
              hint={`近 ${stats.days} 天总计 ${stats.totals.bids} 个`}
            />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            {PERSONAL_METRICS.map((metric) => (
              <PersonalMetricCard key={metric.key} metric={metric} stats={stats} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

function formatHours(hours: number | null | undefined): string {
  if (hours == null) return "—";
  if (hours < 1 / 60) return "<1 分钟";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} 分钟`;
  if (hours < 24) return `${round1(hours)} 小时`;
  return `${round1(hours / 24)} 天`;
}

function CaseKpi({
  label,
  hours,
  sampleCount,
  hint,
}: {
  label: string;
  hours: number | null;
  sampleCount: number;
  hint: string;
}) {
  return (
    <section className="card px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] text-ink-muted">{label}</span>
        <span className="text-[11px] text-ink-faint">样本 {sampleCount}</span>
      </div>
      <div className="mt-2 text-[28px] font-semibold leading-9 tabular-nums text-ink">
        {formatHours(hours)}
      </div>
      <div className="mt-1 text-[12px] leading-5 text-ink-faint">{hint}</div>
    </section>
  );
}

function CaseStageBars({ stats }: { stats: CaseDimensionStats }) {
  const maxHours = Math.max(
    1,
    ...stats.stageAverages.map((item) => item.hours ?? 0),
  );
  const bottleneck =
    [...stats.stageAverages]
      .filter((item) => (item.hours ?? 0) > 0)
      .sort((a, b) => (b.hours ?? 0) - (a.hours ?? 0))[0] ?? null;

  return (
    <section className="card px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-ink">各阶段平均耗时</h2>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">
            按已完成阶段统计，耗时最长的阶段视为当前瓶颈。
          </p>
        </div>
        {bottleneck ? (
          <span className="rounded bg-status-danger/10 px-2 py-1 text-[11px] font-medium text-status-danger">
            瓶颈：{bottleneck.label}
          </span>
        ) : null}
      </div>

      <div className="mt-4 space-y-3">
        {stats.stageAverages.map((item) => {
          const hours = item.hours ?? 0;
          const isBottleneck =
            bottleneck != null &&
            item.key === bottleneck.key &&
            hours > 0;
          return (
            <div key={item.key}>
              <div className="flex items-center justify-between gap-3 text-[12px]">
                <span
                  className={cn(
                    "text-ink-muted",
                    isBottleneck && "font-medium text-status-danger",
                  )}
                >
                  {item.label}
                </span>
                <span className="shrink-0 tabular-nums text-ink">
                  {formatHours(item.hours)}
                </span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface">
                <div
                  className={cn(
                    "h-full rounded-full",
                    isBottleneck ? "bg-status-danger" : "bg-brand/70",
                  )}
                  style={{
                    width: `${
                      hours > 0
                        ? Math.max(2, (hours / maxHours) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
              <div className="mt-1 text-[10px] text-ink-faint">
                样本 {item.sampleCount} 个
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function StuckCases({ stats }: { stats: CaseDimensionStats }) {
  return (
    <section className="card px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-ink">当前卡点</h2>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">
            进行中案件里，停留在当前阶段最久的前 5 个。
          </p>
        </div>
        <span className="rounded bg-surface px-2 py-1 text-[11px] text-ink-faint">
          {stats.stuckCases.length} 个进行中
        </span>
      </div>

      {stats.stuckCases.length === 0 ? (
        <div className="mt-3 flex h-40 items-center justify-center rounded-md border border-dashed border-line bg-surface/50 text-[12px] text-ink-faint">
          暂无进行中案件
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {stats.stuckCases.map((item) => (
            <li
              key={item.opportunityId}
              className="flex items-center justify-between gap-3 py-2.5"
            >
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium text-ink">
                  {item.title}
                </div>
                <div className="mt-0.5 text-[11px] text-ink-faint">
                  当前阶段：{item.stageLabel}
                </div>
              </div>
              <span className="shrink-0 rounded bg-status-danger/10 px-2 py-1 text-[12px] font-medium tabular-nums text-status-danger">
                已停留 {formatHours(item.hours)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CaseTable({ stats }: { stats: CaseDimensionStats }) {
  return (
    <section className="card px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-ink">案件阶段耗时明细</h2>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">
            逐案件查看从立项到投标各阶段花了多久。
          </p>
        </div>
        <span className="rounded bg-surface px-2 py-1 text-[11px] text-ink-faint">
          {stats.caseCount} 个案件
        </span>
      </div>

      <div className="mt-3">
        <table className="w-full table-fixed border-collapse text-[12px]">
          <thead>
            <tr className="border-b border-line text-left text-ink-faint">
              <th className="w-[34%] py-2 pr-3 font-medium">案件</th>
              <th className="w-[10%] bg-brand-soft/60 px-1 py-2 text-right font-medium text-brand">
                询价
              </th>
              <th className="w-[11%] bg-brand-soft/60 px-1 py-2 text-right font-medium text-brand">
                报价定商
              </th>
              <th className="w-[11%] bg-brand-soft/60 px-1 py-2 text-right font-medium text-brand">
                审核合计
              </th>
              <th className="w-[11%] bg-brand-soft/60 px-1 py-2 text-right font-medium text-brand">
                投标递交
              </th>
              <th className="w-[10%] px-1 py-2 text-right font-medium">总周期</th>
              <th className="w-[13%] px-1 py-2 text-right font-medium">当前停留</th>
            </tr>
          </thead>
          <tbody>
            {stats.cases.map((row: CaseStageRow) => (
              <tr
                key={row.opportunityId}
                className="border-b border-line/60 last:border-0"
              >
                <td className="py-2.5 pr-3 align-top">
                  <div className="truncate font-medium text-ink">
                    {row.title}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-faint">
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5",
                        row.completed
                          ? "bg-status-ok/10 text-status-ok"
                          : "bg-status-warn/10 text-status-warn",
                      )}
                    >
                      {row.stageLabel}
                    </span>
                    <span>{row.ownerName ?? "未分配负责人"}</span>
                  </div>
                  <div className="mt-1 text-[10px] leading-4 text-ink-faint">
                    立项审核 {formatHours(row.durations.projectReview)} · 核价审核{" "}
                    {formatHours(row.durations.priceReview)} · 待询价{" "}
                    {formatHours(row.durations.waiting)} · 核实定价{" "}
                    {formatHours(row.durations.verifyPrice)} · 文件准备{" "}
                    {formatHours(row.durations.docPrep)}
                  </div>
                </td>
                <td className="bg-brand-soft/40 px-1 py-2.5 text-right align-top tabular-nums text-ink">
                  {formatHours(row.durations.inquiry)}
                </td>
                <td className="bg-brand-soft/40 px-1 py-2.5 text-right align-top tabular-nums text-ink">
                  {formatHours(row.durations.quote)}
                </td>
                <td className="bg-brand-soft/40 px-1 py-2.5 text-right align-top tabular-nums text-ink">
                  {formatHours(row.durations.review)}
                </td>
                <td className="bg-brand-soft/40 px-1 py-2.5 text-right align-top tabular-nums text-ink">
                  {formatHours(row.durations.bid)}
                </td>
                <td className="px-1 py-2.5 text-right align-top tabular-nums text-ink-muted">
                  {formatHours(row.durations.total)}
                </td>
                <td className="px-1 py-2.5 text-right align-top tabular-nums">
                  {row.currentStageHours != null ? (
                    <span className="font-medium text-status-danger">
                      {formatHours(row.currentStageHours)}
                    </span>
                  ) : (
                    <span className="text-ink-faint">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function CaseDimension({
  stats,
  loading,
  error,
}: {
  stats: CaseDimensionStats | null;
  loading: boolean;
  error: string | null;
}) {
  if (error) {
    return (
      <div className="card mt-4 px-4 py-3 text-[13px] text-status-danger">
        {error}
      </div>
    );
  }

  if (loading || !stats) {
    return (
      <>
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="card h-28 animate-pulse bg-white" />
          ))}
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="card h-80 animate-pulse bg-white" />
          <div className="card h-80 animate-pulse bg-white" />
        </div>
      </>
    );
  }

  if (stats.caseCount === 0) {
    return (
      <div className="card mt-4">
        <EmptyState
          title="暂无可统计案件"
          description="通过立项审批的商机会出现在这里。"
        />
      </div>
    );
  }

  return (
    <>
      <section className="card mt-4 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-ink">
              案件维度 · 阶段耗时与卡点
            </h2>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              共 {stats.caseCount} 个案件，其中 {stats.completedCount} 个已完成投标；
              按阶段进入时间计算每个案件的耗时。
            </p>
          </div>
          <span className="rounded bg-surface px-2 py-1 text-[11px] text-ink-faint">
            平均总周期 {formatHours(stats.averages.total)}
          </span>
        </div>
      </section>

      <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <CaseKpi
          label="平均询价耗时"
          hours={stats.averages.inquiry}
          sampleCount={
            stats.stageAverages.find((item) => item.key === "inquiry")
              ?.sampleCount ?? 0
          }
          hint="进入询价中 → 收到报价"
        />
        <CaseKpi
          label="平均报价耗时"
          hours={stats.averages.quote}
          sampleCount={
            stats.stageAverages.find((item) => item.key === "quote")
              ?.sampleCount ?? 0
          }
          hint="收到报价 → 选定供应商"
        />
        <CaseKpi
          label="平均审核耗时"
          hours={stats.averages.review}
          sampleCount={stats.caseCount}
          hint="立项审批 + 核价审批等待合计"
        />
        <CaseKpi
          label="平均投标耗时"
          hours={stats.averages.bid}
          sampleCount={
            stats.stageAverages.find((item) => item.key === "bid")
              ?.sampleCount ?? 0
          }
          hint="文件就绪 → 已投标"
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <CaseStageBars stats={stats} />
        <StuckCases stats={stats} />
      </div>

      <div className="mt-4">
        <CaseTable stats={stats} />
      </div>

      <p className="mt-3 text-[11px] leading-4 text-ink-faint">
        口径：阶段耗时取操作日志中的阶段变更时间；“审核”为立项审批与核价审批等待合计；总周期为立项提交至投标完成。
      </p>
    </>
  );
}

export default function StatsPage() {
  const [user, setUser] = useState<DemoUser | null | undefined>(undefined);
  const [dimension, setDimension] = useState<DimensionTab>("bigscreen");
  const [rangeDays, setRangeDays] = useState(14);
  const [orgStats, setOrgStats] = useState<OrgDailyStats | null>(null);
  const [orgLoading, setOrgLoading] = useState(true);
  const [orgError, setOrgError] = useState<string | null>(null);
  const [personalDays, setPersonalDays] = useState(14);
  const [personalStats, setPersonalStats] = useState<PersonalDailyStats | null>(null);
  const [personalLoading, setPersonalLoading] = useState(false);
  const [personalError, setPersonalError] = useState<string | null>(null);
  const [caseStats, setCaseStats] = useState<CaseDimensionStats | null>(null);
  const [caseLoading, setCaseLoading] = useState(false);
  const [caseError, setCaseError] = useState<string | null>(null);
  const [bigScreenStats, setBigScreenStats] = useState<BigScreenStats | null>(
    null,
  );
  const [bigScreenLoading, setBigScreenLoading] = useState(false);
  const [bigScreenError, setBigScreenError] = useState<string | null>(null);

  useEffect(() => {
    setUser(readDemoUser());
  }, []);

  const allowed = Boolean(user && ["MANAGER", "ADMIN"].includes(user.role));

  useEffect(() => {
    if (!user || !allowed || dimension !== "org") return;
    let alive = true;
    setOrgLoading(true);
    setOrgError(null);

    getOrgDailyStats({ days: rangeDays, actorId: user.id })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          setOrgStats(result.data);
        } else {
          setOrgError(result.error);
        }
      })
      .catch(() => {
        if (alive) setOrgError("统计数据加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setOrgLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [allowed, dimension, rangeDays, user]);

  useEffect(() => {
    if (!user || !allowed || dimension !== "person") return;
    let alive = true;
    setPersonalLoading(true);
    setPersonalError(null);

    getPersonalDailyStats({ days: personalDays, actorId: user.id })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          setPersonalStats(result.data);
        } else {
          setPersonalError(result.error);
        }
      })
      .catch(() => {
        if (alive) setPersonalError("个人统计数据加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setPersonalLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [allowed, dimension, personalDays, user]);

  useEffect(() => {
    if (!user || !allowed || dimension !== "case") return;
    let alive = true;
    setCaseLoading(true);
    setCaseError(null);

    getCaseStageStats({ actorId: user.id })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          setCaseStats(result.data);
        } else {
          setCaseError(result.error);
        }
      })
      .catch(() => {
        if (alive) setCaseError("案件统计数据加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setCaseLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [allowed, dimension, user]);

  useEffect(() => {
    if (!user || !allowed || dimension !== "bigscreen") return;
    const actorId = user.id;
    let alive = true;
    let first = true;

    const load = () => {
      if (first) {
        setBigScreenLoading(true);
        first = false;
      }
      getBigScreenStats({ actorId })
        .then((result) => {
          if (!alive) return;
          if (result.ok) {
            setBigScreenStats(result.data);
            setBigScreenError(null);
          } else {
            setBigScreenError(result.error);
          }
        })
        .catch(() => {
          if (alive) setBigScreenError("大屏数据加载失败，请稍后重试");
        })
        .finally(() => {
          if (alive) setBigScreenLoading(false);
        });
    };

    load();
    const timer = setInterval(load, 30_000);

    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [allowed, dimension, user]);

  if (user === undefined) {
    return (
      <>
        <PageHeader title="管理统计面板" subtitle="正在加载…" />
        <div className="card h-48 animate-pulse bg-white" />
      </>
    );
  }

  if (!allowed) {
    return (
      <>
        <PageHeader title="管理统计面板" subtitle="仅负责人/管理员可访问" />
        <div className="card">
          <EmptyState
            title="没有访问权限"
            description="管理统计面板仅负责人或管理员可以查看，请使用 manager 账号登录。"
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
        title="管理统计面板"
        subtitle="按组织、个人、案件三个维度查看统计，或切换大屏展示"
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented options={DIMENSION_TABS} value={dimension} onChange={setDimension} />
        <span className="text-[11px] text-ink-faint">
          {dimension === "org"
            ? "组织维度已接入每日统计"
            : dimension === "person"
              ? "个人维度已接入人均与业务员统计"
              : dimension === "case"
                ? "案件维度已接入阶段耗时与卡点分析"
                : "大屏展示 · 当前招投标与阶段分布"}
        </span>
      </div>

      {dimension === "org" ? (
        <>
          <section className="card mt-4 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-[14px] font-semibold text-ink">
                  组织维度 · 每日监控
                </h2>
                <p className="mt-1 text-[12px] leading-5 text-ink-muted">
                  完成投标 / 回收报价 / 新增跟进，按上海时区自然日汇总；爬虫新增按来源拆分。
                </p>
              </div>
              <select
                className="select w-[120px]"
                value={rangeDays}
                onChange={(event) => setRangeDays(Number(event.target.value))}
              >
                <option value={7}>近 7 天</option>
                <option value={14}>近 14 天</option>
                <option value={30}>近 30 天</option>
              </select>
            </div>
          </section>

          {orgError ? (
            <div className="card mt-4 px-4 py-3 text-[13px] text-status-danger">
              {orgError}
            </div>
          ) : orgLoading || !orgStats ? (
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {[0, 1, 2].map((index) => (
                <div key={index} className="card h-72 animate-pulse bg-white" />
              ))}
            </div>
          ) : (
            <>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                {ORG_METRICS.map((metric) => (
                  <OrgMetricCard key={metric.key} metric={metric} stats={orgStats} />
                ))}
                <OrgSourceCard stats={orgStats} />
              </div>
              <p className="mt-3 text-[11px] leading-4 text-ink-faint">
                口径：完成投标按投标时间；回收报价按有效报价的更新时间；新增跟进按立项审批通过时间；爬虫新增按每轮 newCount 按来源汇总。
              </p>
            </>
          )}
        </>
      ) : dimension === "person" ? (
        <PersonalDimension
          stats={personalStats}
          loading={personalLoading}
          error={personalError}
          days={personalDays}
          onDaysChange={setPersonalDays}
        />
      ) : dimension === "case" ? (
        <CaseDimension
          stats={caseStats}
          loading={caseLoading}
          error={caseError}
        />
      ) : (
        <BigScreenPanel
          stats={bigScreenStats}
          loading={bigScreenLoading}
          error={bigScreenError}
        />
      )}
    </>
  );
}
