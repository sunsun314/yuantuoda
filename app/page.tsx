import { PageHeader } from "@/components/page-header";
import { getDashboardData } from "@/lib/dashboard";

export default async function WorkbenchPage() {
  const data = await getDashboardData();

  return (
    <>
      <PageHeader
        title="主看板"
        subtitle="中铁鲁班、中建云采、大企汇三个平台的标讯数量"
      />

      <section className="card px-5 py-5">
        <div className="text-[13px] text-ink-muted">累计标讯</div>
        <div className="mt-2 text-[36px] font-semibold leading-10 tabular-nums text-ink">
          {data.total.toLocaleString("zh-CN")}
        </div>
        <div className="mt-1 text-[12px] leading-5 text-ink-muted">
          三个平台目前库里的标讯合计
        </div>
      </section>

      <div className="mt-4 grid grid-cols-3 gap-4">
        <section className="card px-5 py-4">
          <h2 className="text-[14px] font-semibold text-ink">今日完成投标</h2>
          <div className="mt-3 text-[28px] font-semibold leading-9 tabular-nums text-brand">
            {data.completedToday.toLocaleString("zh-CN")}
          </div>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">按今天的投标时间统计</p>
        </section>
        <section className="card px-5 py-4">
          <h2 className="text-[14px] font-semibold text-ink">进行中</h2>
          <div className="mt-3 text-[28px] font-semibold leading-9 tabular-nums text-ink">
            {data.inProgress.toLocaleString("zh-CN")}
          </div>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">
            供应商匹配到投递，尚未完成
          </p>
        </section>
        <section className="card px-5 py-4">
          <h2 className="text-[14px] font-semibold text-ink">可报名未跟进</h2>
          <div className="mt-3 text-[28px] font-semibold leading-9 tabular-nums text-status-warn">
            {data.openUnassigned.toLocaleString("zh-CN")}
          </div>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">
            报名或投标截止未过，还没有负责人
          </p>
        </section>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-4">
        {data.platforms.map((platform) => (
          <section key={platform.source} className="card px-5 py-4">
            <h2 className="text-[14px] font-semibold text-ink">{platform.name}</h2>
            <div className="mt-3 text-[12px] text-ink-muted">新增标讯</div>
            <div className="mt-1 text-[28px] font-semibold leading-9 tabular-nums text-brand">
              {platform.total.toLocaleString("zh-CN")}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
