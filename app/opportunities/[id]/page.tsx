import Link from "next/link";

import { buttonClass } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { formatDateTime } from "@/components/format";
import { OpportunityMaterialTable } from "@/components/opportunity-material-table";
import { toOpportunityDetail } from "@/components/view-adapters";
import {
  ensureOpportunityMaterialTable,
  getOpportunityMaterialExtraction,
} from "@/lib/actions/material-table";
import { getOpportunity } from "@/lib/actions/opportunity";

export default async function OpportunityDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getOpportunity({ id });
  const opportunity = result.ok ? toOpportunityDetail(result.data) : null;

  if (!opportunity) return null;

  const materialResult = await ensureOpportunityMaterialTable({ opportunityId: id });
  const materialTable = materialResult?.ok ? materialResult.data : null;
  const extractionResult = await getOpportunityMaterialExtraction({ opportunityId: id });
  const extractedTables = extractionResult?.ok
    ? extractionResult.data?.tables ?? []
    : [];
  const materialTables =
    materialTable &&
    !extractedTables.some((table) => table.id === materialTable.id)
      ? [materialTable, ...extractedTables]
      : extractedTables.map((table) =>
          materialTable && table.id === materialTable.id ? materialTable : table,
        );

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
      {materialTables.length > 0 ? (
        <OpportunityMaterialTable
          opportunityId={id}
          tables={materialTables}
          selectedId={materialTable?.id ?? materialTables[0]?.id ?? null}
        />
      ) : (
        <section className="card mt-4 overflow-hidden">
          <div className="flex h-12 items-center justify-between border-b border-line px-4">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-semibold text-ink">物料明细</h2>
              <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
                附件解析
              </span>
            </div>
          </div>
          <div className="px-4 py-8">
            <EmptyState
              title="暂无物料明细"
              description="附件中尚未解析出可用的物料或报价表，可在标讯详情核对附件与解析结果。"
              action={
                <Link
                  href={`/notices/${opportunity.id}`}
                  className={buttonClass({ variant: "secondary" })}
                >
                  查看标讯详情
                </Link>
              }
            />
          </div>
        </section>
      )}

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