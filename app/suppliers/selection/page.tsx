import Link from "next/link";

import { buttonClass } from "@/components/button";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { formatDateTime } from "@/components/format";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { SupplierSelectionImport } from "@/components/supplier-selection-import";
import { SupplierTabs } from "@/components/supplier-tabs";
import { prisma } from "@/lib/db";

const PAGE_SIZE = 50;

interface SelectionRow {
  id: number;
  type: string;
  market: string;
  location: string;
  mainProducts: string;
  updatedAt: Date;
}

export default async function SupplierSelectionPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const params = await searchParams;
  const parsedPage = Number(params.page ?? "1");
  const page =
    Number.isFinite(parsedPage) && parsedPage > 0 ? Math.floor(parsedPage) : 1;

  const [total, rows] = await prisma.$transaction([
    prisma.supplierSelectionBasis.count(),
    prisma.supplierSelectionBasis.findMany({
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        type: true,
        market: true,
        location: true,
        mainProducts: true,
        updatedAt: true,
      },
    }),
  ]);

  const columns: DataTableColumn<SelectionRow>[] = [
    {
      key: "type",
      header: "类型",
      width: "w-[160px]",
      render: (row) => (
        <span className="text-[13px] text-ink">{row.type || "—"}</span>
      ),
    },
    {
      key: "market",
      header: "市场",
      width: "w-[160px]",
      render: (row) => (
        <span className="text-[13px] text-ink">{row.market || "—"}</span>
      ),
    },
    {
      key: "location",
      header: "所在地",
      width: "w-[160px]",
      render: (row) => (
        <span className="text-[13px] text-ink-muted">{row.location || "—"}</span>
      ),
    },
    {
      key: "mainProducts",
      header: "主营产品",
      render: (row) => (
        <span
          className="line-clamp-2 text-[13px] leading-5 text-ink"
          title={row.mainProducts}
        >
          {row.mainProducts || "—"}
        </span>
      ),
    },
    {
      key: "updatedAt",
      header: "更新时间",
      width: "w-[150px]",
      render: (row) => (
        <span className="text-[12px] tabular-nums text-ink-faint">
          {formatDateTime(row.updatedAt.toISOString())}
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="供应商选择依据"
        subtitle="供应商选择的基础信息与知识依据"
        actions={
          <>
            <SupplierSelectionImport />
            <Link href="/suppliers" className={buttonClass({ variant: "ghost" })}>
              返回供应商档案
            </Link>
          </>
        }
      />

      <SupplierTabs />

      <section className="card mb-4 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">
                基础信息
              </span>
              <h2 className="text-[14px] font-semibold text-ink">
                这里管理的不是供应商档案
              </h2>
            </div>
            <p className="mt-2 max-w-3xl text-[13px] leading-6 text-ink-muted">
              用于维护供应商选择时参考的类型、市场、所在地和主营产品。
              供应商本身的名称、联系方式、资质、报价与黑名单仍在「供应商档案」中维护。
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px] text-ink-muted">
            {["类型", "市场", "所在地", "主营产品"].map((field) => (
              <span key={field} className="rounded bg-surface px-2 py-1">
                {field}
              </span>
            ))}
          </div>
        </div>
      </section>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => String(row.id)}
        empty={
          <EmptyState
            title="还没有供应商选择依据数据"
            description="上传 Excel 后会在这里展示；模板列为：类型、市场、所在地、主营产品。"
            action={<SupplierSelectionImport />}
          />
        }
      />

      <Pagination
        page={page}
        total={total}
        pageSize={PAGE_SIZE}
        hrefForPage={(target) =>
          target <= 1 ? "/suppliers/selection" : `/suppliers/selection?page=${target}`
        }
      />

      <section className="card mt-4 border-dashed px-5 py-4">
        <h2 className="text-[14px] font-semibold text-ink">导入规则</h2>
        <ul className="mt-2 space-y-1 text-[12px] leading-5 text-ink-muted">
          <li>支持 .xlsx / .xls / .csv，单次最多 5000 行。</li>
          <li>表头必须是：类型、市场、所在地、主营产品。</li>
          <li>四个字段完全相同的行会更新原记录，不会重复新增。</li>
          <li>空行会跳过；单次文件不能超过 10MB。</li>
        </ul>
      </section>
    </>
  );
}
