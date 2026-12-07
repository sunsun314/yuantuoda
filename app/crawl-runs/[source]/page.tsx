import Link from "next/link";
import { notFound } from "next/navigation";

import { buttonClass } from "@/components/button";
import { CrawlRunList } from "@/components/crawl-run-list";
import { CrawlerConfigPanel } from "@/components/crawler-config-panel";
import { CrawlerTriggerButton } from "@/components/crawler-trigger-button";
import { ManagementHubTabs } from "@/components/management-hub-tabs";
import { PageHeader } from "@/components/page-header";
import { CRAWLER_SOURCE_OPTIONS } from "@/lib/dictionaries";

export default async function CrawlSourcePage({
  params,
}: {
  params: Promise<{ source: string }>;
}) {
  const { source } = await params;
  const meta = CRAWLER_SOURCE_OPTIONS.find((item) => item.code === source);
  if (!meta) notFound();

  return (
    <>
      <PageHeader
        title={meta.name}
        subtitle={`来源编码 ${meta.code} · 该来源的采集记录与新增明细`}
        actions={
          <>
            <CrawlerTriggerButton
              source={meta.code}
              sourceName={meta.name}
              frameworkOnly={meta.code === "daqihui"}
              size="sm"
            />
            <Link href="/crawl-runs" className={buttonClass({ variant: "secondary" })}>
              返回爬虫管理
            </Link>
          </>
        }
      />
      <ManagementHubTabs />
      <div className="mb-3">
        <h2 className="text-[14px] font-semibold text-ink">运行记录</h2>
        <p className="mt-1 text-[12px] text-ink-muted">
          每轮采集的起止时间、扫描与新增明细
        </p>
      </div>

      <CrawlRunList source={meta.code} sourceLabel={meta.name} />

      <div className="mb-3 mt-6">
        <h2 className="text-[14px] font-semibold text-ink">详细配置</h2>
        <p className="mt-1 text-[12px] text-ink-muted">
          基础信息、登录方式与调度周期
        </p>
      </div>

      <CrawlerConfigPanel source={meta.code} sourceLabel={meta.name} />
    </>
  );
}
