import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { getDashboardData } from "@/lib/dashboard";

export default async function WorkbenchPage() {
  const data = await getDashboardData();

  return (
    <>
      <PageHeader
        title="主看板"
        subtitle="铁建云链、鲁班网、大企汇三个平台的标讯数量"
      />

      <Link
        href="/notices?deadline=ALL&deadlineRange=all"
        className="card group block px-5 py-5 transition-all hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-card"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="text-[13px] text-ink-muted">累计标讯</div>
          <span className="text-[11px] text-ink-faint transition-colors group-hover:text-brand">
            查看全部 →
          </span>
        </div>
        <div className="mt-2 text-[36px] font-semibold leading-10 tabular-nums text-ink">
          {data.total.toLocaleString("zh-CN")}
        </div>
        <div className="mt-1 text-[12px] leading-5 text-ink-muted">
          三个平台目前库里的标讯合计
        </div>
      </Link>

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Link
          href="/history?status=COMPLETED&bidDate=today"
          className="card group block px-5 py-4 transition-all hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-card"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-ink">今日完成投标</h2>
            <span className="text-[11px] text-ink-faint transition-colors group-hover:text-brand">
              查看 →
            </span>
          </div>
          <div className="mt-3 text-[28px] font-semibold leading-9 tabular-nums text-brand">
            {data.completedToday.toLocaleString("zh-CN")}
          </div>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">按今天的投标时间统计</p>
        </Link>
        <Link
          href="/opportunities?deadlineRange=all"
          className="card group block px-5 py-4 transition-all hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-card"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-ink">进行中</h2>
            <span className="text-[11px] text-ink-faint transition-colors group-hover:text-brand">
              查看 →
            </span>
          </div>
          <div className="mt-3 text-[28px] font-semibold leading-9 tabular-nums text-ink">
            {data.inProgress.toLocaleString("zh-CN")}
          </div>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">
            供应商匹配到投递，尚未完成
          </p>
        </Link>
        <Link
          href="/notices?unassigned=1&deadline=ALL&deadlineRange=all"
          className="card group block px-5 py-4 transition-all hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-card"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-ink">可报名未跟进</h2>
            <span className="text-[11px] text-ink-faint transition-colors group-hover:text-brand">
              查看 →
            </span>
          </div>
          <div className="mt-3 text-[28px] font-semibold leading-9 tabular-nums text-status-warn">
            {data.openUnassigned.toLocaleString("zh-CN")}
          </div>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">
            报名或投标截止未过，还没有负责人
          </p>
        </Link>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {data.platforms.map((platform) => (
          <Link
            key={platform.source}
            href={`/notices?source=${encodeURIComponent(platform.source)}&deadline=ALL&deadlineRange=all`}
            className="card group block px-5 py-4 transition-all hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-card"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-ink">{platform.name}</h2>
              <span className="text-[11px] text-ink-faint transition-colors group-hover:text-brand">
                查看标讯 →
              </span>
            </div>
            <div className="mt-3 text-[12px] text-ink-muted">
              新增标讯 · 当天入库
            </div>
            <div className="mt-1 text-[28px] font-semibold leading-9 tabular-nums text-brand">
              {platform.todayNew.toLocaleString("zh-CN")}
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
