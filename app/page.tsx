import Link from "next/link";
import { Button, buttonClass } from "@/components/button";
import { cn } from "@/components/cn";
import { formatDate, remainingLabel, remainingToneClass } from "@/components/format";
import { getDashboardMock } from "@/components/mocks/dashboard";
import { PageHeader } from "@/components/page-header";
import { StatusTag } from "@/components/status-tag";
import { Tooltip } from "@/components/tooltip";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function todayLabel(): string {
  const date = new Date();
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 · 星期${
    WEEKDAYS[date.getDay()]
  }`;
}

const STAT_ACCENT = ["text-brand", "text-status-warn", "text-status-danger"];

const DUE_TONE: Record<string, string> = {
  danger: "text-status-danger",
  warn: "text-status-warn",
  normal: "text-ink-muted",
};

export default function WorkbenchPage() {
  const { stats, todos, deadlines } = getDashboardMock();
  const dueToday = todos.filter((todo) => todo.dueTone === "danger").length;

  return (
    <>
      <PageHeader
        title="主看板"
        subtitle={`${todayLabel()} · 今天有 ${todos.length} 项待办${
          dueToday > 0 ? `，其中 ${dueToday} 项今天到期` : ""
        }`}
        actions={
          <>
            <Tooltip content="正式版支持">
              <Button variant="secondary" disabled>
                新建标讯
              </Button>
            </Tooltip>
            <Link href="/notices" className={buttonClass()}>
              查看标讯
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-3 gap-4">
        {stats.map((stat, index) => (
          <div key={stat.key} className="card px-5 py-4">
            <div className="flex items-start justify-between">
              <span className="text-[13px] text-ink-muted">{stat.label}</span>
              <span className={cn("text-[11px] font-medium", STAT_ACCENT[index])}>
                实时统计
              </span>
            </div>
            <div className={cn("mt-2 text-[28px] font-semibold leading-9 tabular-nums", STAT_ACCENT[index])}>
              {stat.value}
            </div>
            <div className="mt-1 text-[12px] leading-5 text-ink-muted">{stat.hint}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 grid grid-cols-3 gap-4">
        <section className="card col-span-2 overflow-hidden">
          <div className="flex h-12 items-center justify-between border-b border-line px-5">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-semibold text-ink">我的待办</h2>
              <span className="rounded-full bg-surface px-2 text-[11px] leading-5 text-ink-muted">
                {todos.length}
              </span>
            </div>
            <Link href="/notices" className="text-[12px] text-brand hover:text-brand-dark">
              查看全部标讯
            </Link>
          </div>

          <div className="divide-y divide-line">
            {todos.map((todo) => (
              <Link
                key={todo.id}
                href={todo.href}
                className="flex min-h-11 items-center justify-between gap-4 px-5 py-3 transition-colors hover:bg-surface/70"
              >
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium text-ink">{todo.title}</div>
                  <div className="mt-0.5 truncate text-[12px] text-ink-muted">{todo.meta}</div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className={cn("text-[12px] tabular-nums", DUE_TONE[todo.dueTone])}>
                    {todo.dueLabel}
                  </span>
                  <StatusTag kind={todo.tagKind} value={todo.tagValue} />
                </div>
              </Link>
            ))}
            {todos.length === 0 ? (
              <div className="px-5 py-10 text-center text-[13px] text-ink-muted">
                今天没有待办，去看看新标讯吧
              </div>
            ) : null}
          </div>
        </section>

        <div className="space-y-4">
          <section className="card overflow-hidden">
            <div className="flex h-12 items-center justify-between border-b border-line px-5">
              <h2 className="text-[14px] font-semibold text-ink">临近截止</h2>
              <span className="text-[11px] text-ink-faint">7 天内</span>
            </div>
            <div className="divide-y divide-line">
              {deadlines.map((item) => (
                <Link
                  key={item.id}
                  href={`/notices/${item.id}`}
                  className="block px-5 py-3 transition-colors hover:bg-surface/70"
                >
                  <div className="truncate text-[13px] font-medium text-ink">{item.title}</div>
                  <div className="mt-1 flex items-center justify-between gap-3 text-[12px]">
                    <span className="truncate text-ink-muted">{item.purchaser}</span>
                    <span className={cn("shrink-0 tabular-nums", remainingToneClass(item.bidDeadline))}>
                      {remainingLabel(item.bidDeadline)}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-ink-faint">
                    截止 {formatDate(item.bidDeadline)}
                  </div>
                </Link>
              ))}
              {deadlines.length === 0 ? (
                <div className="px-5 py-8 text-center text-[12px] text-ink-muted">
                  近期没有临近截止的标讯
                </div>
              ) : null}
            </div>
          </section>

          <section className="card px-5 py-4">
            <h2 className="text-[14px] font-semibold text-ink">快捷入口</h2>
            <div className="mt-3 space-y-2">
              <Link
                href="/notices"
                className="flex items-center justify-between rounded-md border border-line px-3 py-2 text-[13px] text-ink transition-colors hover:border-brand hover:text-brand"
              >
                查看标讯列表
                <span aria-hidden="true">→</span>
              </Link>
              <Link
                href="/logs"
                className="flex items-center justify-between rounded-md border border-line px-3 py-2 text-[13px] text-ink transition-colors hover:border-brand hover:text-brand"
              >
                操作日志
                <span aria-hidden="true">→</span>
              </Link>
              <Tooltip content="正式版支持；演示环境请运行 npm run demo:reset" className="w-full">
                <span className="flex w-full cursor-not-allowed items-center justify-between rounded-md border border-line bg-surface px-3 py-2 text-[13px] text-ink-faint">
                  重置演示数据
                  <span aria-hidden="true">→</span>
                </span>
              </Tooltip>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
