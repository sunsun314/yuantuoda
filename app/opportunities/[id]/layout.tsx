import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/button";
import { roleLabel } from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { formatDateTime, remainingLabel, remainingToneClass } from "@/components/format";
import { Money } from "@/components/money";
import { OpportunityCostHint } from "@/components/opportunity-cost-hint";
import { OpportunityModuleActions } from "@/components/opportunity-module-actions";
import { OpportunityModuleGuard } from "@/components/opportunity-module-guard";
import { OpportunityStageProvider } from "@/components/opportunity-stage";
import { OpportunityTabs } from "@/components/opportunity-tabs";
import { OpportunityVoidAction } from "@/components/opportunity-void-action";
import { PageHeader } from "@/components/page-header";
import { StageBar } from "@/components/stage-bar";
import { StatusTag } from "@/components/status-tag";
import { SummaryGrid } from "@/components/summary-grid";
import { toOpportunityDetail } from "@/components/view-adapters";
import { getOpportunity } from "@/lib/actions/opportunity";

export default async function OpportunityLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getOpportunity({ id });
  const opportunity = result.ok ? toOpportunityDetail(result.data) : null;
  const validQuoteCount = result.ok ? result.data.validQuoteCount : 0;

  if (!opportunity) {
    return (
      <>
        <PageHeader title="商机详情" subtitle="商机不存在或已被移除" />
        <div className="card">
          <EmptyState
            title={`未找到商机 ${id}`}
            description="该商机可能尚未立项，或者链接中的编号不正确。"
            action={
              <Link href="/notices" className={buttonClass()}>
                返回标讯列表
              </Link>
            }
          />
        </div>
      </>
    );
  }

  return (
    <OpportunityStageProvider
      id={id}
      initialStage={opportunity.stage}
      initialValidQuoteCount={validQuoteCount}
    >
      <PageHeader
        title={opportunity.title}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{opportunity.externalId}</span>
            <span className="text-ink-faint">·</span>
            <span>{opportunity.purchaser}</span>
            <span className="text-ink-faint">·</span>
            <span>{opportunity.region}</span>
            <span className="text-ink-faint">·</span>
            <span>负责人 {opportunity.owner.name}</span>
          </span>
        }
        actions={
          <>
            <Link
              href={`/logs?bizType=OPPORTUNITY&bizId=${opportunity.id}`}
              className={buttonClass({ variant: "secondary" })}
            >
              操作日志
            </Link>
            <OpportunityVoidAction opportunityId={id} stage={opportunity.stage} />
            <OpportunityModuleActions id={id} />
          </>
        }
      />

      <SummaryGrid
        items={[
          { label: "采购人", value: opportunity.purchaser },
          {
            label: "预算金额",
            value: <Money value={opportunity.budgetAmount} className="font-medium" />,
          },
          {
            label: "投标截止",
            value: (
              <span className="flex flex-wrap items-baseline gap-2">
                <span className="tabular-nums">{formatDateTime(opportunity.bidDeadline)}</span>
                <span className={remainingToneClass(opportunity.bidDeadline)}>
                  {remainingLabel(opportunity.bidDeadline)}
                </span>
              </span>
            ),
          },
          {
            label: "负责人",
            value: `${opportunity.owner.name}（${roleLabel(opportunity.owner.role)}）`,
          },
          {
            label: "当前阶段",
            value: <StatusTag kind="stage" value={opportunity.stage} />,
          },
          { label: "项目编号", value: opportunity.projectCode },
          {
            label: "下次节点",
            value: (
              <span className="flex items-baseline gap-2">
                <span className="tabular-nums">
                  {opportunity.nextDueAt ? formatDateTime(opportunity.nextDueAt) : "—"}
                </span>
                {opportunity.nextDueAt ? (
                  <span className={remainingToneClass(opportunity.nextDueAt)}>
                    {remainingLabel(opportunity.nextDueAt)}
                  </span>
                ) : null}
              </span>
            ),
          },
        ]}
      />

      <div className="mt-4">
        <StageBar stage={opportunity.stage} />
      </div>

      {opportunity.stage === "NEW" ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-status-warn/30 bg-status-warn/5 px-4 py-2.5 text-[13px] leading-5 text-ink">
          <span className="text-status-warn">提示</span>
          <span className="text-ink-muted">
            该标讯尚未完成立项审批，审批通过后才会开放供应商匹配。
          </span>
          {opportunity.externalId ? (
            <Link href={`/notices/${opportunity.externalId}`} className="link">
              查看标讯
            </Link>
          ) : null}
        </div>
      ) : opportunity.stage === "SHORTLISTED" ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-status-warn/30 bg-status-warn/5 px-4 py-2.5 text-[13px] leading-5 text-ink">
          <span className="text-status-warn">提示</span>
          <span className="text-ink-muted">立项已通过，当前是供应商匹配。选出供应商并标记已发送询价：</span>
          <Link href={`/opportunities/${id}/match`} className="link">
            匹配供应商
          </Link>
          <span className="text-ink-faint">。标记已发送询价后才会开放「询价与报价」。</span>
        </div>
      ) : opportunity.stage === "SOURCING" ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-brand/25 bg-brand-soft/60 px-4 py-2.5 text-[13px] leading-5 text-ink">
          <span className="text-brand">提示</span>
          <span className="text-ink-muted">
            当前是询价。
            {validQuoteCount >= 1
              ? `已收到 ${validQuoteCount} 家有效报价，在询价页选定供应商后进入定商：`
              : "收到至少 1 家有效报价后，在询价页选定供应商进入定商："}
          </span>
          <Link href={`/opportunities/${id}/quotes`} className="link">
            询价与报价
          </Link>
          <span className="text-ink-faint">
            {validQuoteCount >= 1 ? "。" : `。当前 ${validQuoteCount} 家有效报价。`}
          </span>
        </div>
      ) : ["SUPPLIER_SELECTED", "VERIFIED"].includes(opportunity.stage) ? (
        <OpportunityCostHint id={id} stage={opportunity.stage} />
      ) : opportunity.stage === "PRICED" ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-brand/25 bg-brand-soft/60 px-4 py-2.5 text-[13px] leading-5 text-ink">
          <span className="text-brand">提示</span>
          <span className="text-ink-muted">核实已通过，当前是投递。生成报价文件并完成投标：</span>
          <Link href={`/opportunities/${id}/documents`} className="link">
            报价文件
          </Link>
          <span className="text-ink-faint">。生成报价文件后即可完成投标。</span>
        </div>
      ) : opportunity.stage === "DOC_READY" ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-status-ok/30 bg-status-ok/5 px-4 py-2.5 text-[13px] leading-5 text-ink">
          <span className="text-status-ok">提示</span>
          <span className="text-ink-muted">报价文件已生成，在报价文件页完成投标后进入完成：</span>
          <Link href={`/opportunities/${id}/documents`} className="link">
            报价文件 / 完成投标
          </Link>
          <span className="text-ink-faint">。完成后项目进入AI成交反馈。</span>
        </div>
      ) : ["SUBMITTED", "WON", "LOST"].includes(opportunity.stage) ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-line bg-surface/60 px-4 py-2.5 text-[13px] leading-5 text-ink">
          <span className="text-ink-muted">投标已完成，相关模块仅供查看，可回看报价文件与操作日志。</span>
          <Link href={`/opportunities/${id}/documents`} className="link">
            报价文件
          </Link>
        </div>
      ) : null}

      <div className="mt-4">
        <OpportunityTabs id={id} />
      </div>

      <div className="mt-4">
        <OpportunityModuleGuard id={id}>{children}</OpportunityModuleGuard>
      </div>
    </OpportunityStageProvider>
  );
}
