"use client";

import { useEffect, useState } from "react";

import { cn } from "@/components/cn";
import type {
  BigScreenBidItem,
  BigScreenStageCount,
  BigScreenStats,
  Stage,
} from "@/lib/types";

const PIPELINE_STAGES: Stage[] = [
  "SHORTLISTED",
  "SOURCING",
  "QUOTED",
  "SUPPLIER_SELECTED",
  "VERIFIED",
  "PRICED",
  "DOC_READY",
  "SUBMITTED",
];

const STAGE_ORDER: Record<string, number> = Object.fromEntries(
  PIPELINE_STAGES.map((stage, index) => [stage, index]),
);

const STAGE_COLORS: Record<string, string> = {
  SHORTLISTED: "#38bdf8",
  SOURCING: "#22d3ee",
  QUOTED: "#34d399",
  SUPPLIER_SELECTED: "#a3e635",
  VERIFIED: "#facc15",
  PRICED: "#fb923c",
  DOC_READY: "#f472b6",
  SUBMITTED: "#818cf8",
};

type KpiTone = "cyan" | "sky" | "amber" | "rose" | "indigo";

const KPI_TONES: Record<
  KpiTone,
  { border: string; dot: string; glow: string }
> = {
  cyan: {
    border: "border-cyan-400/20",
    dot: "bg-cyan-400",
    glow: "from-cyan-400/60",
  },
  sky: {
    border: "border-sky-400/20",
    dot: "bg-sky-400",
    glow: "from-sky-400/60",
  },
  amber: {
    border: "border-amber-400/25",
    dot: "bg-amber-400",
    glow: "from-amber-400/60",
  },
  rose: {
    border: "border-rose-500/30",
    dot: "bg-rose-400",
    glow: "from-rose-400/60",
  },
  indigo: {
    border: "border-indigo-400/25",
    dot: "bg-indigo-400",
    glow: "from-indigo-400/60",
  },
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("zh-CN", { hour12: false });
}

function formatDeadline(iso: string): string {
  if (!iso) return "待定";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "待定";
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function remainingText(item: BigScreenBidItem): string {
  if (item.stage === "SUBMITTED") return "已递交，等待结果";
  if (item.overdue) {
    const deadline = new Date(item.bidDeadline).getTime();
    if (Number.isNaN(deadline)) return "已逾期";
    const diff = Date.now() - deadline;
    if (diff < 86_400_000) {
      return `已逾期 ${Math.max(1, Math.round(diff / 3_600_000))} 小时`;
    }
    return `已逾期 ${Math.ceil(diff / 86_400_000)} 天`;
  }
  if (item.daysLeft == null) return "待定截止";
  if (item.daysLeft <= 0) return "今日截止";
  return `剩 ${item.daysLeft} 天`;
}

function LiveClock() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!now) {
    return (
      <div className="font-mono text-[22px] font-semibold tabular-nums tracking-wider text-cyan-200">
        --:--:--
      </div>
    );
  }

  const dateText = now.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const weekday = now.toLocaleDateString("zh-CN", { weekday: "short" });

  return (
    <div>
      <div className="font-mono text-[22px] font-semibold tabular-nums tracking-wider text-cyan-200">
        {now.toLocaleTimeString("zh-CN", { hour12: false })}
      </div>
      <div className="text-[10px] text-slate-500">
        {dateText} {weekday}
      </div>
    </div>
  );
}

function BigScreenBackground() {
  return (
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full"
      viewBox="0 0 1200 760"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="bigscreen-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="bigscreen-scan" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0" />
          <stop offset="50%" stopColor="#22d3ee" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
        </linearGradient>
        <pattern
          id="bigscreen-grid"
          width="44"
          height="44"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M 44 0 L 0 0 0 44"
            fill="none"
            stroke="#0ea5e9"
            strokeOpacity="0.07"
            strokeWidth="1"
          />
        </pattern>
      </defs>

      <rect width="1200" height="760" fill="url(#bigscreen-grid)" />
      <circle cx="900" cy="120" r="280" fill="url(#bigscreen-glow)" />
      <circle cx="160" cy="640" r="240" fill="url(#bigscreen-glow)" />

      <g stroke="#22d3ee" strokeOpacity="0.12" fill="none">
        <circle cx="980" cy="110" r="120" strokeDasharray="2 10" />
        <circle cx="980" cy="110" r="180" strokeDasharray="2 14" />
        <circle cx="140" cy="620" r="100" strokeDasharray="2 8" />
      </g>

      <rect x="-260" y="0" width="260" height="760" fill="url(#bigscreen-scan)">
        <animateTransform
          attributeName="transform"
          type="translate"
          from="-260 0"
          to="1460 0"
          dur="10s"
          repeatCount="indefinite"
        />
      </rect>

      {Array.from({ length: 8 }).map((_, index) => {
        const x = 90 + index * 150;
        const y = 120 + ((index * 83) % 500);
        return (
          <circle key={index} cx={x} cy={y} r={1.4} fill="#22d3ee">
            <animate
              attributeName="cy"
              values={`${y};${y - 18};${y}`}
              dur={`${5 + index * 0.7}s`}
              repeatCount="indefinite"
            />
            <animate
              attributeName="opacity"
              values="0.15;0.7;0.15"
              dur={`${4 + index * 0.5}s`}
              repeatCount="indefinite"
            />
          </circle>
        );
      })}
    </svg>
  );
}

function KpiCard({
  label,
  value,
  hint,
  tone,
  className,
}: {
  label: string;
  value: number;
  hint: string;
  tone: KpiTone;
  className?: string;
}) {
  const style = KPI_TONES[tone];
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-lg border bg-slate-950/50 px-4 py-3",
        style.border,
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-slate-400">{label}</span>
        <span className={cn("h-1.5 w-1.5 rounded-full", style.dot)} />
      </div>
      <div className="mt-1 flex items-baseline gap-1.5">
        <span className="text-[26px] font-semibold leading-8 tabular-nums text-white">
          {value}
        </span>
        <span className="text-[10px] text-slate-500">{hint}</span>
      </div>
      <div
        className={cn(
          "mt-3 h-px w-full bg-gradient-to-r to-transparent",
          style.glow,
        )}
      />
    </div>
  );
}

function AnimatedDonut({
  stages,
  total,
}: {
  stages: BigScreenStageCount[];
  total: number;
}) {
  const size = 260;
  const stroke = 20;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  let cursor = 0;
  const segments = stages
    .filter((stage) => stage.count > 0)
    .map((stage) => {
      const length = (stage.count / Math.max(1, total)) * circumference;
      const segment = {
        ...stage,
        length: Math.max(0, length - 3),
        offset: cursor,
      };
      cursor += length;
      return segment;
    });

  return (
    <div className="relative mx-auto flex h-[260px] w-[260px] items-center justify-center">
      <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#0f172a"
          strokeWidth={stroke}
        />

        {segments.map((segment) => {
          const color = STAGE_COLORS[segment.stage] ?? "#22d3ee";
          return (
            <circle
              key={`${segment.stage}-${segment.count}`}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={color}
              strokeWidth={stroke}
              strokeLinecap="butt"
              strokeDasharray={`${segment.length} ${circumference}`}
              strokeDashoffset={-segment.offset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            >
              <animate
                attributeName="stroke-dasharray"
                from={`0 ${circumference}`}
                to={`${segment.length} ${circumference}`}
                dur="1.1s"
                fill="freeze"
              />
            </circle>
          );
        })}

        <g>
          <animateTransform
            attributeName="transform"
            type="rotate"
            from={`0 ${size / 2} ${size / 2}`}
            to={`360 ${size / 2} ${size / 2}`}
            dur="26s"
            repeatCount="indefinite"
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius + stroke / 2 + 9}
            fill="none"
            stroke="#22d3ee"
            strokeOpacity="0.3"
            strokeWidth="1"
            strokeDasharray="2 12"
          />
        </g>

        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius - stroke / 2 - 12}
          fill="none"
          stroke="#22d3ee"
          strokeOpacity="0.08"
        />
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="text-[10px] uppercase tracking-[0.3em] text-cyan-300/60">
          在途项目
        </div>
        <div className="mt-1 text-[40px] font-semibold leading-none tabular-nums text-white">
          {total}
        </div>
        <div className="mt-1 text-[10px] text-slate-500">
          {segments.length} 个活跃阶段
        </div>
      </div>
    </div>
  );
}

function StageLegend({ stages }: { stages: BigScreenStageCount[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
      {stages.map((stage) => {
        const color = STAGE_COLORS[stage.stage] ?? "#22d3ee";
        return (
          <div key={stage.stage} className="min-w-0">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="flex min-w-0 items-center gap-1.5 text-slate-400">
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: color }}
                />
                <span className="truncate">{stage.label}</span>
              </span>
              <span className="shrink-0 font-mono tabular-nums text-slate-200">
                {stage.count}
              </span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full transition-all duration-700"
                style={{
                  width: `${Math.max(stage.count > 0 ? 4 : 0, stage.percent)}%`,
                  backgroundColor: color,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function PipelineFlow({ stages }: { stages: BigScreenStageCount[] }) {
  return (
    <div className="mt-4 overflow-x-auto pb-1">
      <div className="flex min-w-[760px] items-center gap-1">
        {stages.map((stage, index) => {
          const color = STAGE_COLORS[stage.stage] ?? "#22d3ee";
          return (
            <div
              key={stage.stage}
              className="flex flex-1 items-center gap-1"
            >
              <div className="flex min-w-[64px] flex-col items-center gap-1.5">
                <div
                  className="relative flex h-12 w-12 items-center justify-center rounded-full border bg-slate-950/70"
                  style={{
                    borderColor: `${color}66`,
                    boxShadow: `0 0 18px ${color}22`,
                  }}
                >
                  {stage.count > 0 ? (
                    <span
                      className="absolute inset-0 animate-ping rounded-full opacity-20"
                      style={{
                        backgroundColor: color,
                        animationDuration: "2.8s",
                      }}
                    />
                  ) : null}
                  <span className="relative text-[16px] font-semibold tabular-nums text-white">
                    {stage.count}
                  </span>
                </div>
                <span className="whitespace-nowrap text-[10px] text-slate-400">
                  {stage.label}
                </span>
              </div>

              {index < stages.length - 1 ? (
                <svg
                  className="h-2 min-w-4 flex-1"
                  viewBox="0 0 40 2"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <line
                    x1="0"
                    y1="1"
                    x2="40"
                    y2="1"
                    stroke={color}
                    strokeOpacity="0.45"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  >
                    <animate
                      attributeName="stroke-dashoffset"
                      from="0"
                      to="-16"
                      dur="1.2s"
                      repeatCount="indefinite"
                    />
                  </line>
                </svg>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BidRow({ item }: { item: BigScreenBidItem }) {
  const color = STAGE_COLORS[item.stage] ?? "#22d3ee";
  const stageIndex = STAGE_ORDER[item.stage] ?? 0;
  const remainingTone =
    item.stage === "SUBMITTED"
      ? "text-indigo-300/80"
      : item.overdue
        ? "text-rose-300"
        : item.daysLeft != null && item.daysLeft <= 3
          ? "text-amber-300"
          : "text-slate-400";

  return (
    <div
      className={cn(
        "rounded-md border px-3 py-2.5 transition-colors",
        item.overdue
          ? "border-rose-500/30 bg-rose-500/5"
          : "border-slate-800/80 bg-slate-900/40 hover:border-cyan-400/25",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[12px] font-medium text-slate-100">
            {item.title}
          </div>
          <div className="mt-0.5 truncate text-[10px] text-slate-500">
            {item.purchaser ?? "采购人待定"} · {item.regionName ?? "地区待定"}
          </div>
        </div>
        <span
          className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
          style={{ backgroundColor: `${color}1f`, color }}
        >
          {item.stageLabel}
        </span>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
        <span className="flex items-center gap-2">
          <span>{item.ownerName ?? "未分配"}</span>
          <span className="text-slate-600">·</span>
          <span>
            报价 {item.validQuoteCount}/{item.quoteCount}
          </span>
        </span>
        <span className={cn("tabular-nums", remainingTone)}>
          {formatDeadline(item.bidDeadline)} · {remainingText(item)}
        </span>
      </div>

      <div className="mt-2 flex gap-1">
        {PIPELINE_STAGES.map((stage, index) => (
          <span
            key={stage}
            className={cn(
              "h-1 flex-1 rounded-full",
              index <= stageIndex ? "opacity-90" : "bg-slate-800",
            )}
            style={
              index <= stageIndex ? { backgroundColor: color } : undefined
            }
          />
        ))}
      </div>
    </div>
  );
}

function PanelTitle({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-[13px] font-semibold text-slate-100">{title}</h3>
      <span className="text-[10px] text-slate-500">{hint}</span>
    </div>
  );
}

export function BigScreenPanel({
  stats,
  loading,
  error,
}: {
  stats: BigScreenStats | null;
  loading: boolean;
  error: string | null;
}) {
  if (error && !stats) {
    return (
      <div className="card mt-4 px-4 py-3 text-[13px] text-status-danger">
        {error}
      </div>
    );
  }

  if (loading || !stats) {
    return (
      <div className="mt-4 overflow-hidden rounded-xl border border-cyan-400/20 bg-[#050a18] p-4 sm:p-5">
        <div className="h-6 w-52 animate-pulse rounded bg-slate-800" />
        <div className="mt-2 h-3 w-72 max-w-full animate-pulse rounded bg-slate-900" />
        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[0, 1, 2, 3, 4].map((index) => (
            <div
              key={index}
              className="h-24 animate-pulse rounded-lg bg-slate-900"
            />
          ))}
        </div>
        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          <div className="h-80 animate-pulse rounded-lg bg-slate-900" />
          <div className="h-80 animate-pulse rounded-lg bg-slate-900" />
        </div>
        <div className="mt-4 h-32 animate-pulse rounded-lg bg-slate-900" />
      </div>
    );
  }

  return (
    <div className="relative mt-4 overflow-hidden rounded-xl border border-cyan-400/20 bg-[#050a18] p-4 text-slate-100 shadow-[0_20px_60px_rgba(2,8,23,0.45)] sm:p-5">
      <BigScreenBackground />

      <div className="relative">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-cyan-400/15 pb-4">
          <div>
            <div className="flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.28em] text-cyan-300/70">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-400 opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-cyan-400" />
              </span>
              Live Bidding Command Center
            </div>
            <h2 className="mt-2 text-[22px] font-semibold tracking-wide text-white sm:text-[26px]">
              招投标实时作战大屏
            </h2>
            <p className="mt-1 text-[11px] text-slate-400">
              当前在途项目、阶段分布与截止风险，一屏掌握。
            </p>
          </div>

          <div className="text-right">
            <LiveClock />
            <div className="mt-1 text-[10px] text-slate-500">
              更新于 {formatTime(stats.generatedAt)} · 30s 自动刷新
            </div>
          </div>
        </header>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <KpiCard
            label="在途项目"
            value={stats.total}
            hint="个"
            tone="cyan"
          />
          <KpiCard
            label="进行中"
            value={stats.activeCount}
            hint="个"
            tone="sky"
          />
          <KpiCard
            label="即将截止"
            value={stats.dueSoonCount}
            hint="3 天内"
            tone="amber"
          />
          <KpiCard
            label="已逾期"
            value={stats.overdueCount}
            hint="需处理"
            tone="rose"
          />
          <KpiCard
            label="已投标"
            value={stats.submittedCount}
            hint="个"
            tone="indigo"
            className="col-span-2 lg:col-span-1"
          />
        </div>

        <div className="mt-4 grid gap-4 xl:grid-cols-[1.08fr_0.92fr]">
          <section className="rounded-lg border border-cyan-400/15 bg-slate-950/45 p-4">
            <PanelTitle
              title="阶段分布"
              hint={`${stats.total} 个在途项目`}
            />
            <div className="mt-2 grid gap-4 md:grid-cols-[260px_1fr] md:items-center">
              <AnimatedDonut stages={stats.stages} total={stats.total} />
              <StageLegend stages={stats.stages} />
            </div>
          </section>

          <section className="rounded-lg border border-cyan-400/15 bg-slate-950/45 p-4">
            <PanelTitle
              title="当前招投标"
              hint={`${stats.bids.length} 个项目`}
            />
            {stats.bids.length === 0 ? (
              <div className="mt-3 flex h-40 items-center justify-center rounded-md border border-dashed border-slate-700 text-[12px] text-slate-500">
                暂无在途项目
              </div>
            ) : (
              <div className="mt-3 max-h-[420px] space-y-2 overflow-y-auto pr-1">
                {stats.bids.map((item) => (
                  <BidRow key={item.id} item={item} />
                ))}
              </div>
            )}
          </section>
        </div>

        <section className="mt-4 rounded-lg border border-cyan-400/15 bg-slate-950/45 p-4">
          <PanelTitle title="阶段流转" hint="节点数字为当前项目数" />
          <PipelineFlow stages={stats.stages} />
          <p className="mt-2 text-[10px] text-slate-500 xl:hidden">
            左右滑动查看全部阶段
          </p>
        </section>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
          <span>
            有效报价合计 {stats.validQuoteTotal} 条 · 数据来自在途招投标
          </span>
          {error ? (
            <span className="text-amber-300/80">
              刷新失败，显示上次数据
            </span>
          ) : (
            <span>大屏模式 · 深色主题</span>
          )}
        </div>
      </div>
    </div>
  );
}
