import Link from "next/link";
import { Button, buttonClass } from "@/components/button";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { formatDateTime } from "@/components/format";
import type { RequirementLine } from "@/components/mocks/types";
import { StatusTag } from "@/components/status-tag";
import { Tooltip } from "@/components/tooltip";
import { toOpportunityDetail } from "@/components/view-adapters";
import { getOpportunity } from "@/lib/actions/opportunity";
import { isModuleUnlocked, moduleLockHint } from "@/lib/flow";
import type { OpportunityModule } from "@/lib/flow";

export default async function OpportunityDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getOpportunity({ id });
  const opportunity = result.ok ? toOpportunityDetail(result.data) : null;
  const validQuoteCount = result.ok ? result.data.validQuoteCount : 0;

  if (!opportunity) return null;

  const columns: DataTableColumn<RequirementLine>[] = [
    {
      key: "lineNo",
      header: "行号",
      align: "center",
      width: "w-16",
      render: (line) => <span className="tabular-nums text-ink-muted">{line.lineNo}</span>,
    },
    {
      key: "name",
      header: "品名",
      width: "min-w-[140px]",
      render: (line) => <span className="font-medium text-ink">{line.name}</span>,
    },
    {
      key: "spec",
      header: "规格要求",
      width: "min-w-[240px]",
      render: (line) => <span className="text-ink-muted">{line.spec}</span>,
    },
    {
      key: "unit",
      header: "单位",
      width: "w-20",
      render: (line) => <span className="text-ink-muted">{line.unit}</span>,
    },
    {
      key: "quantity",
      header: "数量",
      align: "right",
      width: "w-24",
      render: (line) => <span className="tabular-nums text-ink">{line.quantity}</span>,
    },
    {
      key: "remark",
      header: "备注",
      width: "min-w-[120px]",
      render: (line) =>
        line.remark ? (
          <span className="text-[12px] text-status-warn">{line.remark}</span>
        ) : (
          <span className="text-ink-faint">—</span>
        ),
    },
  ];

  const requirementFields = [
    { label: "采购品类", value: opportunity.parsedFields.product ?? opportunity.category },
    { label: "项目地点", value: opportunity.parsedFields.projectLocation ?? opportunity.region },
    { label: "交付时间", value: opportunity.parsedFields.delivery },
    { label: "供货批次", value: opportunity.parsedFields.batch },
    { label: "验收方式", value: opportunity.parsedFields.acceptance },
    { label: "付款方式", value: opportunity.parsedFields.payment },
  ];

  const projectFields = [
    { label: "采购方式", value: opportunity.procurementMethod },
    { label: "代理机构", value: opportunity.agency },
    { label: "项目地区", value: opportunity.region },
    { label: "发布时间", value: formatDateTime(opportunity.publishAt) },
    { label: "投标截止", value: formatDateTime(opportunity.bidDeadline) },
    { label: "业务编号", value: opportunity.externalId },
  ];

  // 「下一步」四步：按阶段简单判断是否完成，完成显示对勾
  const stage = opportunity.stage;
  const inStage = (list: string[]) => list.includes(stage);
  const quoteDone = inStage([
    "QUOTED",
    "SUPPLIER_SELECTED",
    "VERIFIED",
    "PRICED",
    "DOC_READY",
    "SUBMITTED",
    "WON",
    "LOST",
  ]);
  const costDone = inStage(["PRICED", "DOC_READY", "SUBMITTED", "WON", "LOST"]);
  const docDone = inStage(["DOC_READY", "SUBMITTED", "WON", "LOST"]);

  const flowSteps: Array<{
    key: OpportunityModule;
    index: number;
    title: string;
    description: string;
    href: string;
    cta: string;
    done: boolean;
  }> = [
    {
      key: "match",
      index: 1,
      title: "匹配供应商",
      description: "按品类、地区、资质与历史合作筛选候选，黑名单不进入候选，资质过期单独标记。",
      href: `/opportunities/${id}/match`,
      cta: "开始匹配",
      done: !["NEW", "SHORTLISTED"].includes(stage),
    },
    {
      key: "quotes",
      index: 2,
      title: "询价报价",
      description: "勾选候选供应商发出询价，报价统一归一为含税含运的落地成本口径，≥ 3 家可定商。",
      href: `/opportunities/${id}/quotes`,
      cta: "询价比价",
      done: quoteDone,
    },
    {
      key: "cost",
      index: 3,
      title: "成本定价",
      description: "以选定报价为起点填写运费、税费与目标毛利率，算出建议报价并签署成本卡。",
      href: `/opportunities/${id}/cost`,
      cta: "填写成本卡",
      done: costDone,
    },
    {
      key: "documents",
      index: 4,
      title: "报价文件",
      description: "按模板生成报价文件，6 项合规自检全部通过后标记文件就绪，进入投标。",
      href: `/opportunities/${id}/documents`,
      cta: "生成文件",
      done: docDone,
    },
  ];
  const currentStep = flowSteps.find(
    (step) =>
      !step.done &&
      isModuleUnlocked(step.key, { stage, validQuoteCount }),
  );
  const currentStepKey = currentStep?.key ?? null;

  return (
    <>
      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-semibold text-ink">需求明细</h2>
            <span className="rounded-full bg-surface px-2 text-[11px] leading-5 text-ink-muted">
              {opportunity.requirements.length} 行
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Tooltip content="正式版支持">
              <Button variant="secondary" size="sm" disabled>
                编辑需求
              </Button>
            </Tooltip>
            <Tooltip content="正式版支持">
              <Button variant="secondary" size="sm" disabled>
                导出清单
              </Button>
            </Tooltip>
          </div>
        </div>

        <DataTable
          columns={columns}
          rows={opportunity.requirements}
          rowKey={(line) => String(line.lineNo)}
          empty={
            <EmptyState
              title="还没有需求行"
              description="解析结果中未识别到采购清单，可等待人工补充或返回标讯详情查看原文。"
              action={
                <Link
                  href={`/notices/${opportunity.id}`}
                  className={buttonClass({ variant: "secondary" })}
                >
                  查看标讯原文
                </Link>
              }
            />
          }
        />
      </section>

      <div className="mt-4 grid grid-cols-2 gap-4">
        <section className="card px-5 py-4">
          <h2 className="text-[14px] font-semibold text-ink">采购要求</h2>
          <dl className="mt-2 divide-y divide-line">
            {requirementFields.map((field) => (
              <div key={field.label} className="flex items-start justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-[13px] text-ink-muted">{field.label}</dt>
                <dd className="min-w-0 text-right text-[13px] text-ink">
                  {field.value || <span className="text-ink-faint">待补充</span>}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="card px-5 py-4">
          <h2 className="text-[14px] font-semibold text-ink">项目信息</h2>
          <dl className="mt-2 divide-y divide-line">
            {projectFields.map((field) => (
              <div key={field.label} className="flex items-start justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-[13px] text-ink-muted">{field.label}</dt>
                <dd className="min-w-0 text-right text-[13px] text-ink">{field.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      <section className="card mt-4 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-ink">下一步</h2>
            <p className="mt-0.5 text-[12px] leading-5 text-ink-muted">
              匹配供应商 → 询价报价 → 成本定价 → 报价文件
            </p>
          </div>
          <span className="text-[12px] text-ink-muted">
            当前阶段 <StatusTag kind="stage" value={opportunity.stage} className="ml-1 align-middle" />
          </span>
        </div>

        <ol className="mt-3 grid grid-cols-4 gap-3">
          {flowSteps.map((step) => {
            const unlocked = isModuleUnlocked(step.key, {
              stage,
              validQuoteCount,
            });
            const isCurrent = !step.done && currentStepKey === step.key;
            return (
              <li
                key={step.key}
                className={`flex flex-col justify-between rounded-card border px-4 py-3 ${
                  isCurrent
                    ? "border-brand/40 bg-brand-soft/40"
                    : unlocked
                      ? "border-line bg-surface/50"
                      : "border-dashed border-line bg-white/60"
                }`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    {step.done ? (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-status-ok text-white">
                        <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                          <path
                            d="m2.5 6.2 2.2 2.2 4.8-5"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </span>
                    ) : (
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold ${
                          isCurrent ? "bg-brand text-white" : "bg-brand-soft text-brand"
                        }`}
                      >
                        {step.index}
                      </span>
                    )}
                    <span className="text-[13px] font-medium text-ink">{step.title}</span>
                    {step.done ? (
                      <span className="rounded bg-status-ok/10 px-1.5 py-0.5 text-[11px] leading-4 text-status-ok">
                        已完成
                      </span>
                    ) : isCurrent ? (
                      <span className="rounded bg-brand/10 px-1.5 py-0.5 text-[11px] leading-4 text-brand">
                        进行中
                      </span>
                    ) : !unlocked ? (
                      <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] leading-4 text-ink-faint">
                        待开放
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1.5 text-[12px] leading-5 text-ink-muted">{step.description}</p>
                </div>
                <div className="mt-3">
                  {unlocked ? (
                    <Link
                      href={step.href}
                      className={buttonClass({
                        variant: isCurrent ? "primary" : "secondary",
                        size: "sm",
                      })}
                    >
                      {step.done ? "查看" : step.cta}
                    </Link>
                  ) : (
                    <Tooltip
                      content={moduleLockHint(step.key, {
                        stage,
                        validQuoteCount,
                      })}
                    >
                      <span className="inline-flex h-8 items-center gap-1 text-[12px] text-ink-faint">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                          <rect x="5" y="10.5" width="14" height="9.5" rx="2" stroke="currentColor" strokeWidth="1.6" />
                          <path d="M8.5 10.5V8a3.5 3.5 0 1 1 7 0v2.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                        </svg>
                        完成前序步骤后开放
                      </span>
                    </Tooltip>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </section>
    </>
  );
}
