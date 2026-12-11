import Link from "next/link";
import { Button, buttonClass } from "@/components/button";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { OpportunityMaterialTable } from "@/components/opportunity-material-table";
import { formatDateTime } from "@/components/format";
import type { RequirementLine } from "@/components/app-types";
import { Tooltip } from "@/components/tooltip";
import { toOpportunityDetail } from "@/components/view-adapters";
import { getOpportunity } from "@/lib/actions/opportunity";
import {
  ensureOpportunityMaterialTable,
  getOpportunityMaterialExtraction,
} from "@/lib/actions/material-table";

export default async function OpportunityDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getOpportunity({ id });
  const opportunity = result.ok ? toOpportunityDetail(result.data) : null;
  const materialResult = result.ok
    ? await ensureOpportunityMaterialTable({ opportunityId: id })
    : null;
  const materialTable = materialResult?.ok ? materialResult.data : null;
  const extractionResult = result.ok
    ? await getOpportunityMaterialExtraction({ opportunityId: id })
    : null;
  const materialTables = extractionResult?.ok
    ? extractionResult.data?.tables ?? []
    : [];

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

  return (
    <>
      <section
        className={
          opportunity.requirements.length > 0 && materialTables.length === 0
            ? undefined
            : "hidden"
        }
      >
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

      {materialTables.length > 0 ? (
        <OpportunityMaterialTable
          tables={materialTables}
          selectedId={materialTable?.id ?? materialTables[0]?.id ?? null}
        />
      ) : null}

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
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

    </>
  );
}
