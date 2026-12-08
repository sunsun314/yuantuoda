"use client";

import { useState, type ReactNode } from "react";

import { Button } from "@/components/button";
import { ImageLightbox } from "@/components/image-lightbox";
import { StatusTag } from "@/components/status-tag";
import { regionLabels } from "@/components/supplier-data";
import {
  SUPPLIER_TYPE_LABELS,
  type SupplierDetail,
} from "@/components/supplier-types";

function Field({
  label,
  value,
  className,
}: {
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="text-[11px] text-ink-faint">{label}</div>
      <div className="mt-0.5 break-words text-[13px] leading-5 text-ink">
        {value || "—"}
      </div>
    </div>
  );
}

export function SupplierDetailDialog({
  open,
  detail,
  loading,
  onClose,
  onEdit,
}: {
  open: boolean;
  detail: SupplierDetail | null;
  loading: boolean;
  onClose: () => void;
  onEdit: () => void;
}) {
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null);
  if (!open) return null;

  const regions =
    detail && detail.regions.length > 0
      ? regionLabels(detail.regions).join("、")
      : "—";
  const categories =
    detail && detail.categories.length > 0
      ? detail.categories.map((item) => item.name).join("、")
      : "—";

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6">
      <div className="flex max-h-full w-full max-w-[820px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold text-ink">
              {detail?.name ?? "供应商详情"}
            </h2>
            <p className="text-[11px] text-ink-faint">
              {detail?.supplierCode ?? "—"} · {detail ? SUPPLIER_TYPE_LABELS[detail.supplierType] : "—"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink"
            aria-label="关闭"
          >
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <p className="py-10 text-center text-[13px] text-ink-muted">
              正在加载供应商详情…
            </p>
          ) : !detail ? (
            <p className="py-10 text-center text-[13px] text-ink-muted">
              未找到供应商详情
            </p>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-3">
                <Field label="供应商名称" value={detail.name} />
                <Field label="简称" value={detail.shortName} />
                <Field label="类型" value={SUPPLIER_TYPE_LABELS[detail.supplierType]} />
                <Field label="统一社会信用代码" value={detail.creditCode} />
                <Field
                  label="所在地区"
                  value={detail.regionCode ? regionLabels([detail.regionCode])[0] : "—"}
                />
                <Field label="状态" value={<StatusTag kind="supplier" value={detail.status} />} />
                <Field label="联系人" value={detail.contactName} />
                <Field label="联系电话" value={detail.contactPhone} />
                <Field label="评分" value={detail.rating === null ? "—" : detail.rating.toFixed(1)} />
                <Field label="所属省 / 城市" value={[detail.province, detail.city].filter(Boolean).join(" / ")} />
                <Field label="品类" value={categories} />
                <Field label="一级品类" value={detail.primaryCategory} />
                <Field label="主营产品" value={detail.mainProducts} />
                <Field label="可供应品类简述" value={detail.supplyCategorySummary} />
                <Field label="覆盖地区" value={regions} />
                <Field label="结算方式" value={detail.paymentTerms} />
                <Field label="产能" value={detail.capacity === null ? "—" : String(detail.capacity)} />
                <Field label="起订量" value={detail.moq === null ? "—" : String(detail.moq)} />
                <Field
                  label="历史报价 / 成交"
                  value={`${detail.quoteCount} 次 / ${detail.dealCount} 次`}
                />
                <Field label="地址" value={detail.address} className="md:col-span-3" />
                <Field
                  label="微信联系方式"
                  value={
                    <span className="whitespace-pre-wrap break-words">
                      {detail.wechat ?? "—"}
                    </span>
                  }
                  className="md:col-span-3"
                />
                <Field
                  label="备注"
                  value={
                    <span className="whitespace-pre-wrap break-words">
                      {detail.remark ?? "—"}
                    </span>
                  }
                  className="md:col-span-3"
                />
              </div>

              <div>
                <div className="text-[12px] font-medium text-ink">
                  实体证明照片
                  <span className="ml-1 text-[11px] font-normal text-ink-faint">
                    {detail.photos.length} 张
                  </span>
                </div>
                {detail.photos.length === 0 ? (
                  <p className="mt-2 text-[12px] text-ink-faint">暂无照片</p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {detail.photos.map((photo) => (
                      <button
                        key={photo.path}
                        type="button"
                        onClick={() => setPreview({ src: photo.path, alt: photo.name })}
                        className="block h-24 w-24 cursor-zoom-in overflow-hidden rounded-md border border-line bg-surface"
                        title={photo.name}
                      >
                        <img
                          src={photo.path}
                          alt={photo.name}
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex h-14 shrink-0 items-center justify-end gap-2 border-t border-line px-5">
          <Button variant="secondary" onClick={onClose}>
            关闭
          </Button>
          <Button onClick={onEdit} disabled={!detail || loading}>
            编辑
          </Button>
        </div>
      </div>
    </div>
      <ImageLightbox
        open={Boolean(preview)}
        src={preview?.src ?? null}
        alt={preview?.alt}
        onClose={() => setPreview(null)}
      />
    </>
  );
}
