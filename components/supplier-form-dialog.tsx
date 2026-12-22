"use client";

/**
 * 供应商新增 / 编辑弹窗（720px，双列表单）。
 *
 * - 只负责表单与前端基础校验（名称必填、数字字段必须是数字）；
 * - 提交后由页面调用 createSupplier / updateSupplier，服务端错误回传到这里展示；
 * - 编辑时若 getSupplier 还在加载，保存按钮置灰，避免用不完整数据覆盖详情字段。
 */

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/button";
import { cn } from "@/components/cn";
import { ImageLightbox } from "@/components/image-lightbox";
import { RegionMultiSelect, RegionSelect } from "@/components/region-select";
import { CategoryDictDialog } from "@/components/category-dict-dialog";
import { listCategories } from "@/lib/actions/category-dict";
import {
  SUPPLIER_TYPE_OPTIONS,
  type SupplierCategory,
  type SupplierDetail,
  type SupplierInput,
  type SupplierPhoto,
  type SupplierType,
} from "@/components/supplier-types";

export interface SupplierFormDialogProps {
  mode: "create" | "edit";
  initial: SupplierDetail | null;
  detailLoading: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (input: SupplierInput) => void;
  /** 叠在其他弹窗上时提高层级，例如从录入报价里打开。 */
  overlayClassName?: string;
}

interface FormState {
  name: string;
  shortName: string;
  supplierType: SupplierType;
  creditCode: string;
  regionCode: string;
  address: string;
  contactName: string;
  contactPhone: string;
  wechat: string;
  photos: SupplierPhoto[];
  paymentTerms: string;
  categoryCodes: string[];
  regionCodes: string[];
  capacity: string;
  moq: string;
  quoteCount: string;
  dealCount: string;
  rating: string;
  remark: string;
}

function toFormState(initial: SupplierDetail | null): FormState {
  return {
    name: initial?.name ?? "",
    shortName: initial?.shortName ?? "",
    supplierType: initial?.supplierType ?? "TRADER",
    creditCode: initial?.creditCode ?? "",
    regionCode: initial?.regionCode ?? "",
    address: initial?.address ?? "",
    contactName: initial?.contactName ?? "",
    contactPhone: initial?.contactPhone ?? "",
    wechat: initial?.wechat ?? "",
    photos: initial?.photos ?? [],
    paymentTerms: initial?.paymentTerms ?? "",
    categoryCodes: initial?.categories.map((item) => item.code) ?? [],
    regionCodes: initial?.regions ?? [],
    capacity: initial?.capacity === null || initial?.capacity === undefined ? "" : String(initial.capacity),
    moq: initial?.moq === null || initial?.moq === undefined ? "" : String(initial.moq),
    quoteCount: initial ? String(initial.quoteCount) : "0",
    dealCount: initial ? String(initial.dealCount) : "0",
    rating: initial?.rating === null || initial?.rating === undefined ? "" : String(initial.rating),
    remark: initial?.remark ?? "",
  };
}

function Field({
  label,
  required,
  children,
  hint,
  className,
}: {
  label: ReactNode;
  required?: boolean;
  children: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <span className="text-[12px] leading-4 text-ink-muted">
        {required ? <span className="mr-0.5 text-status-danger">*</span> : null}
        {label}
      </span>
      {children}
      {hint ? <span className="text-[11px] leading-4 text-ink-faint">{hint}</span> : null}
    </div>
  );
}

function ChipGroup({
  options,
  selected,
  onToggle,
  emptyHint,
}: {
  options: { code: string; name: string }[];
  selected: string[];
  onToggle: (code: string) => void;
  emptyHint: string;
}) {
  return (
    <div className="flex flex-wrap gap-1.5 rounded-md border border-line px-2.5 py-2">
      {options.length === 0 ? (
        <span className="text-[12px] text-ink-faint">{emptyHint}</span>
      ) : (
        options.map((option) => {
          const active = selected.includes(option.code);
          return (
            <button
              key={option.code}
              type="button"
              aria-pressed={active}
              onClick={() => onToggle(option.code)}
              className={cn(
                "h-6 rounded-full border px-2.5 text-[12px] leading-none transition-colors",
                active
                  ? "border-brand bg-brand-soft font-medium text-brand"
                  : "border-line bg-white text-ink-muted hover:border-brand hover:text-brand",
              )}
            >
              {option.name}
            </button>
          );
        })
      )}
    </div>
  );
}

const NUMBER_PATTERN = /^\d*(\.\d*)?$/;
const INTEGER_PATTERN = /^\d*$/;

/** 品类字典 + 编辑旧供应商时保留的历史品类，避免历史值在下拉中消失。 */
function mergeCategoryOptions(
  base: SupplierCategory[],
  extra: SupplierCategory[],
): SupplierCategory[] {
  const map = new Map<string, SupplierCategory>();
  for (const item of base) map.set(item.code, item);
  for (const item of extra) {
    if (item.code && !map.has(item.code)) map.set(item.code, item);
  }
  return [...map.values()];
}

export function SupplierFormDialog({
  mode,
  initial,
  detailLoading,
  saving,
  error,
  onClose,
  onSubmit,
  overlayClassName = "fixed inset-0 z-40 flex items-center justify-center bg-ink/30 p-6",
}: SupplierFormDialogProps) {
  const [form, setForm] = useState<FormState>(() => toFormState(initial));
  const [formError, setFormError] = useState<string | null>(null);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoPreview, setPhotoPreview] = useState<{ src: string; alt: string } | null>(null);
  const [categoryOptions, setCategoryOptions] = useState<SupplierCategory[]>([]);
  const [categoryLoading, setCategoryLoading] = useState(true);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setCategoryLoading(true);
    listCategories()
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          setCategoryOptions(result.data);
          setCategoryError(null);
        } else {
          setCategoryError(result.error);
        }
      })
      .catch(() => {
        if (alive) setCategoryError("品类字典加载失败");
      })
      .finally(() => {
        if (alive) setCategoryLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving && !categoryDialogOpen) onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose, saving, categoryDialogOpen]);

  const chipOptions = mergeCategoryOptions(categoryOptions, initial?.categories ?? []);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setFormError(null);
  };

  const handlePhotoUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setPhotoError(null);
    const remaining = 10 - form.photos.length;
    if (remaining <= 0) {
      setPhotoError("最多上传 10 张照片");
      return;
    }

    const selected = Array.from(files).slice(0, remaining);
    setUploadingPhotos(true);
    try {
      const uploaded: SupplierPhoto[] = [];
      for (const file of selected) {
        if (!file.type.startsWith("image/")) {
          setPhotoError(`${file.name} 不是图片文件`);
          continue;
        }
        if (file.size > 5 * 1024 * 1024) {
          setPhotoError(`${file.name} 超过 5MB`);
          continue;
        }
        const formData = new FormData();
        formData.append("file", file);
        formData.append("category", "supplier-photo");
        const response = await fetch("/api/files", { method: "POST", body: formData });
        const result = await response.json();
        if (!response.ok || !result.ok) {
          throw new Error(result.error ?? "照片上传失败");
        }
        uploaded.push({
          name: result.data.name,
          path: result.data.url,
          size: result.data.size,
        });
      }
      if (uploaded.length > 0) {
        update("photos", [...form.photos, ...uploaded].slice(0, 10));
      }
    } catch (uploadError) {
      setPhotoError(
        uploadError instanceof Error ? uploadError.message : "照片上传失败",
      );
    } finally {
      setUploadingPhotos(false);
    }
  };

  const removePhoto = (index: number) => {
    update(
      "photos",
      form.photos.filter((_, itemIndex) => itemIndex !== index),
    );
  };

  const handleSubmit = () => {
    const name = form.name.trim();
    if (!name) {
      setFormError("请填写供应商名称");
      return;
    }

    const numericFields: { key: keyof FormState; label: string; integer: boolean }[] = [
      { key: "capacity", label: "产能", integer: false },
      { key: "moq", label: "起订量", integer: false },
      { key: "quoteCount", label: "历史报价次数", integer: true },
      { key: "dealCount", label: "历史成交次数", integer: true },
      { key: "rating", label: "评分", integer: false },
    ];

    const numbers: Record<string, number | undefined> = {};
    for (const field of numericFields) {
      const raw = String(form[field.key] ?? "").trim();
      if (!raw) {
        numbers[field.key] = undefined;
        continue;
      }
      if (!(field.integer ? INTEGER_PATTERN : NUMBER_PATTERN).test(raw)) {
        setFormError(`${field.label}需要填写数字`);
        return;
      }
      numbers[field.key] = Number(raw);
    }

    const rating = numbers.rating;
    if (rating !== undefined && (rating < 0 || rating > 5)) {
      setFormError("评分范围为 0 ~ 5");
      return;
    }

    // 文本字段始终提交（空串表示清空）：create 时后端按 null 落库，
    // update 时显式空串才会清空原值，避免「删掉备注保存后还在」。
    const input: SupplierInput = {
      name,
      supplierType: form.supplierType,
      shortName: form.shortName.trim(),
      creditCode: form.creditCode.trim(),
      regionCode: form.regionCode,
      address: form.address.trim(),
      contactName: form.contactName.trim(),
      contactPhone: form.contactPhone.trim(),
      wechat: form.wechat.trim(),
      photos: form.photos,
      paymentTerms: form.paymentTerms.trim(),
      remark: form.remark.trim(),
      categories: form.categoryCodes.map((code) => ({
        code,
        name: chipOptions.find((item) => item.code === code)?.name ?? code,
      })),
      regions: form.regionCodes,
      ...(numbers.capacity !== undefined ? { capacity: numbers.capacity } : {}),
      ...(numbers.moq !== undefined ? { moq: numbers.moq } : {}),
      ...(numbers.quoteCount !== undefined ? { quoteCount: numbers.quoteCount } : {}),
      ...(numbers.dealCount !== undefined ? { dealCount: numbers.dealCount } : {}),
      ...(numbers.rating !== undefined ? { rating: numbers.rating } : {}),
    };

    onSubmit(input);
  };

  const message = formError ?? error;

  return (
    <>
      <div
        className={overlayClassName}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !saving) onClose();
        }}
      >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="supplier-form-title"
        className="card flex max-h-[86vh] w-[720px] max-w-full flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div>
            <h2 id="supplier-form-title" className="text-[15px] font-semibold leading-6 text-ink">
              {mode === "create" ? "新增供应商" : "编辑供应商"}
            </h2>
            <p className="mt-0.5 text-[12px] leading-4 text-ink-muted">
              {mode === "create"
                ? "只有名称必填，其余资料可后续补充。"
                : "保存后供应商档案立即生效，变更会写入操作日志。"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="关闭"
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="m6.5 6.5 11 11m0-11-11 11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {detailLoading ? (
            <p className="mb-3 rounded-md bg-brand-soft px-3 py-2 text-[12px] leading-5 text-brand">
              正在读取完整资料，读取完成前暂不能保存。
            </p>
          ) : null}

          {message ? (
            <p
              role="alert"
              className="mb-3 rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] leading-5 text-status-danger"
            >
              {message}
            </p>
          ) : null}

          <div className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Field label="供应商名称" required>
              <input
                className="input"
                value={form.name}
                onChange={(event) => update("name", event.target.value)}
                placeholder="例如 广州华南劳保用品有限公司"
                autoComplete="off"
              />
            </Field>

            <Field label="简称">
              <input
                className="input"
                value={form.shortName}
                onChange={(event) => update("shortName", event.target.value)}
                placeholder="例如 华南劳保"
                autoComplete="off"
              />
            </Field>

            <Field label="类型">
              <select
                className="select w-full"
                value={form.supplierType}
                onChange={(event) => update("supplierType", event.target.value as SupplierType)}
              >
                {SUPPLIER_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="统一社会信用代码">
              <input
                className="input"
                value={form.creditCode}
                onChange={(event) => update("creditCode", event.target.value)}
                placeholder="18 位，可留空"
                autoComplete="off"
              />
            </Field>

            <Field label="所在地区">
              <RegionSelect
                value={form.regionCode}
                onChange={(value) => update("regionCode", value)}
              />
            </Field>

            <Field label="联系人">
              <input
                className="input"
                value={form.contactName}
                onChange={(event) => update("contactName", event.target.value)}
                placeholder="例如 张伟"
                autoComplete="off"
              />
            </Field>

            <Field label="联系电话">
              <input
                className="input"
                value={form.contactPhone}
                onChange={(event) => update("contactPhone", event.target.value)}
                placeholder="手机或座机"
                autoComplete="off"
              />
            </Field>

            <Field label="结算方式">
              <input
                className="input"
                value={form.paymentTerms}
                onChange={(event) => update("paymentTerms", event.target.value)}
                placeholder="例如 月结 30 天"
                autoComplete="off"
              />
            </Field>

            <Field label="地址" className="col-span-2">
              <input
                className="input"
                value={form.address}
                onChange={(event) => update("address", event.target.value)}
                placeholder="详细地址"
                autoComplete="off"
              />
            </Field>

            <Field
              label={
                <span className="inline-flex items-center gap-1.5">
                  <span>品类</span>
                  <button
                    type="button"
                    onClick={() => setCategoryDialogOpen(true)}
                    className="inline-flex h-5 items-center gap-0.5 rounded border border-brand/40 bg-brand-soft px-1.5 text-[11px] leading-none text-brand transition-colors hover:bg-brand hover:text-white"
                    title="维护品类字典"
                  >
                    <span className="text-[12px] leading-none">＋</span>
                    <span>添加</span>
                  </button>
                </span>
              }
              className="col-span-2"
            >
              <ChipGroup
                options={chipOptions}
                selected={form.categoryCodes}
                onToggle={(code) =>
                  update(
                    "categoryCodes",
                    form.categoryCodes.includes(code)
                      ? form.categoryCodes.filter((item) => item !== code)
                      : [...form.categoryCodes, code],
                  )
                }
                emptyHint={
                  categoryLoading
                    ? "品类加载中…"
                    : categoryError ?? "暂无品类字典，点击「＋ 添加」维护"
                }
              />
            </Field>

            <Field label="覆盖地区" className="col-span-2" hint="可多选省或市，用于供应商匹配时判断是否覆盖目标地区。">
              <RegionMultiSelect
                value={form.regionCodes}
                onChange={(value) => update("regionCodes", value)}
              />
            </Field>

            <Field label="产能">
              <input
                className="input"
                inputMode="decimal"
                value={form.capacity}
                onChange={(event) => update("capacity", event.target.value)}
                placeholder="例如 5000"
              />
            </Field>

            <Field label="起订量">
              <input
                className="input"
                inputMode="decimal"
                value={form.moq}
                onChange={(event) => update("moq", event.target.value)}
                placeholder="例如 100"
              />
            </Field>

            <Field label="历史报价次数">
              <input
                className="input"
                inputMode="numeric"
                value={form.quoteCount}
                onChange={(event) => update("quoteCount", event.target.value)}
              />
            </Field>

            <Field label="历史成交次数">
              <input
                className="input"
                inputMode="numeric"
                value={form.dealCount}
                onChange={(event) => update("dealCount", event.target.value)}
              />
            </Field>

            <Field label="评分" hint="0 ~ 5，留空表示未评分">
              <input
                className="input"
                inputMode="decimal"
                value={form.rating}
                onChange={(event) => update("rating", event.target.value)}
                placeholder="例如 4.5"
              />
            </Field>

            <Field
              label="实体证明照片"
              hint="用于保存厂房、门店、营业执照等实体证明，最多 10 张，单张不超过 5MB"
              className="col-span-2"
            >
              <div className="flex flex-wrap gap-2">
                {form.photos.map((photo, index) => (
                  <div
                    key={`${photo.path}-${index}`}
                    className="group relative h-20 w-20 overflow-hidden rounded-md border border-line bg-surface"
                  >
                    <button
                      type="button"
                      onClick={() => setPhotoPreview({ src: photo.path, alt: photo.name })}
                      className="block h-full w-full cursor-zoom-in"
                      title={photo.name}
                    >
                      <img
                        src={photo.path}
                        alt={photo.name}
                        className="h-full w-full object-cover"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => removePhoto(index)}
                      className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-ink/60 text-[12px] text-white opacity-0 transition-opacity group-hover:opacity-100"
                      aria-label={`删除照片 ${photo.name}`}
                    >
                      ✕
                    </button>
                  </div>
                ))}
                {form.photos.length < 10 ? (
                  <label
                    className={cn(
                      "flex h-20 w-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed border-line text-[12px] text-ink-muted transition-colors hover:border-brand hover:text-brand",
                      uploadingPhotos && "cursor-wait opacity-60",
                    )}
                  >
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      multiple
                      className="hidden"
                      disabled={uploadingPhotos}
                      onChange={(event) => {
                        void handlePhotoUpload(event.target.files);
                        event.target.value = "";
                      }}
                    />
                    <span className="text-[18px] leading-none">＋</span>
                    <span>{uploadingPhotos ? "上传中…" : "上传照片"}</span>
                  </label>
                ) : null}
              </div>
              <div className="flex items-center justify-between text-[11px] text-ink-faint">
                <span>已上传 {form.photos.length}/10 张</span>
                {photoError ? (
                  <span className="text-status-danger">{photoError}</span>
                ) : null}
              </div>
            </Field>

            <Field
              label="微信联系方式"
              hint="自由填写微信号、微信昵称、绑定手机等，不做格式校验，至少可输入 100 字"
              className="col-span-2"
            >
              <textarea
                className="input h-[88px] resize-none py-2 leading-5"
                value={form.wechat}
                onChange={(event) => update("wechat", event.target.value)}
                maxLength={500}
                placeholder="例如：微信号 wx_zhangsan，昵称 张经理，绑定手机 138****0000"
              />
            </Field>

            <Field
              label="备注"
              hint="合作注意事项、结算习惯、开票要求等，至少可输入 100 字"
              className="col-span-2"
            >
              <textarea
                className="input h-[88px] resize-none py-2 leading-5"
                value={form.remark}
                onChange={(event) => update("remark", event.target.value)}
                maxLength={500}
                placeholder="合作注意事项、结算习惯等"
              />
            </Field>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button onClick={handleSubmit} disabled={saving || detailLoading}>
            {saving ? "保存中…" : "保存"}
          </Button>
        </div>
      </div>
    </div>
      <CategoryDictDialog
        open={categoryDialogOpen}
        categories={categoryOptions}
        onClose={() => setCategoryDialogOpen(false)}
        onChanged={(items, createdCode) => {
          setCategoryOptions(items);
          const available = mergeCategoryOptions(items, initial?.categories ?? []);
          setForm((current) => {
            let codes = current.categoryCodes.filter((code) =>
              available.some((item) => item.code === code),
            );
            if (createdCode && !codes.includes(createdCode)) {
              codes = [...codes, createdCode];
            }
            const same =
              codes.length === current.categoryCodes.length &&
              codes.every((code, index) => code === current.categoryCodes[index]);
            return same ? current : { ...current, categoryCodes: codes };
          });
        }}
      />
      <ImageLightbox
        open={Boolean(photoPreview)}
        src={photoPreview?.src ?? null}
        alt={photoPreview?.alt}
        onClose={() => setPhotoPreview(null)}
      />
    </>
  );
}
