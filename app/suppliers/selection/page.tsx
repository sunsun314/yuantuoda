import Link from "next/link";

import { buttonClass } from "@/components/button";
import { PageHeader } from "@/components/page-header";
import { SupplierTabs } from "@/components/supplier-tabs";

const SECTIONS = [
  {
    title: "选择维度",
    description:
      "维护供应商选择时需要参考的维度，例如品类、地区、产能、交付、价格、资质、历史合作与风险。",
  },
  {
    title: "准入与排除规则",
    description:
      "维护必须满足的准入条件、需要排除的情形，例如黑名单、资质过期、地区限制或关联关系。",
  },
  {
    title: "评分与权重",
    description:
      "维护各类维度的权重、评分口径和推荐顺序，供供应商匹配和人工决策参考。",
  },
  {
    title: "知识依据",
    description:
      "沉淀业务提供的选择依据、制度文件、经验规则和例外说明，后续可被 AI 推荐引用。",
  },
];

export default function SupplierSelectionPage() {
  return (
    <>
      <PageHeader
        title="供应商选择依据"
        subtitle="供应商选择的基础信息与知识依据 · 预留模块"
        actions={
          <Link href="/suppliers" className={buttonClass({ variant: "secondary" })}>
            返回供应商档案
          </Link>
        }
      />

      <SupplierTabs />

      <section className="card mb-4 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-status-warn/10 px-2 py-0.5 text-[11px] font-medium text-status-warn">
                预留
              </span>
              <h2 className="text-[14px] font-semibold text-ink">
                这里管理的不是供应商档案
              </h2>
            </div>
            <p className="mt-2 max-w-3xl text-[13px] leading-6 text-ink-muted">
              当前页面用于承载“供应商选择”相关的基础信息和知识依据。
              供应商本身的名称、联系方式、资质、报价与黑名单仍在「供应商档案」中维护。
            </p>
          </div>
        </div>
      </section>

      <div className="grid gap-3 md:grid-cols-2">
        {SECTIONS.map((section, index) => (
          <section key={section.title} className="card px-5 py-4">
            <div className="flex items-start gap-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-brand-soft text-[11px] font-semibold text-brand">
                {String(index + 1).padStart(2, "0")}
              </span>
              <div className="min-w-0">
                <h2 className="text-[14px] font-semibold text-ink">
                  {section.title}
                </h2>
                <p className="mt-1.5 text-[12px] leading-5 text-ink-muted">
                  {section.description}
                </p>
              </div>
            </div>
          </section>
        ))}
      </div>

      <section className="card mt-4 border-dashed px-5 py-5">
        <h2 className="text-[14px] font-semibold text-ink">待接入</h2>
        <p className="mt-1.5 max-w-3xl text-[12px] leading-5 text-ink-muted">
          后续由业务提供供应商选择的知识依据后，在这里补充字段、规则、权重和版本管理。
          当前不影响现有供应商档案、供应商匹配和 AI 推荐流程。
        </p>
      </section>
    </>
  );
}
