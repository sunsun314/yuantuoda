"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, buttonClass } from "@/components/button";
import { PageHeader } from "@/components/page-header";
import { useToast } from "@/components/toast";
import type { Classification } from "@/components/app-types";
import { RegionSelect } from "@/components/region-select";
import type { SupplierCategory } from "@/components/supplier-types";
import { PARSE_FIELD_LABELS, readParsedField } from "@/lib/notice-display";
import { createManualNotice } from "@/lib/actions/notice";
import { listCategories } from "@/lib/actions/category-dict";

interface UploadedFile {
  name: string;
  path: string;
  size: number;
}

interface FormState {
  title: string;
  tenderCode: string;
  purchaser: string;
  agency: string;
  regionCode: string;
  categoryCode: string;
  budgetAmount: string;
  publishAt: string;
  signupDeadline: string;
  bidDeadline: string;
  openAt: string;
  sourceUrl: string;
  depositRequired: string;
  caRequired: string;
  classification: Classification;
  classificationReason: string;
  rawText: string;
  fields: Record<string, string>;
}

const INITIAL_FORM: FormState = {
  title: "",
  tenderCode: "",
  purchaser: "",
  agency: "",
  regionCode: "",
  categoryCode: "",
  budgetAmount: "",
  publishAt: "",
  signupDeadline: "",
  bidDeadline: "",
  openAt: "",
  sourceUrl: "",
  depositRequired: "",
  caRequired: "",
  classification: "SIMPLE",
  classificationReason: "手工录入标讯",
  rawText: "",
  fields: {},
};

function toIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function fileSizeLabel(size: number): string {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

function Field({
  label,
  children,
  hint,
  className,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
  className?: string;
}) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 ${className ?? ""}`}>
      <span className="text-[12px] leading-4 text-ink-muted">{label}</span>
      {children}
      {hint ? <span className="text-[11px] leading-4 text-ink-faint">{hint}</span> : null}
    </label>
  );
}

export default function ManualNoticePage() {
  const router = useRouter();
  const { show } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categoryOptions, setCategoryOptions] = useState<SupplierCategory[]>([]);

  useEffect(() => {
    let alive = true;
    listCategories()
      .then((result) => {
        if (alive && result.ok) setCategoryOptions(result.data);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setError(null);
  };

  const updateField = (key: string, value: string) => {
    setForm((current) => ({
      ...current,
      fields: { ...current.fields, [key]: value },
    }));
    setError(null);
  };

  const handleFileChange = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const selected = Array.from(fileList);
    setUploading(true);
    setError(null);
    try {
      for (const file of selected) {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("category", "tender");
        const response = await fetch("/api/files", { method: "POST", body: formData });
        const payload = (await response.json().catch(() => null)) as
          | { ok: true; data: { name: string; url: string; size: number } }
          | { ok: false; error?: string }
          | null;
        if (!response.ok || !payload || !payload.ok) {
          throw new Error(
            payload && "error" in payload && payload.error
              ? payload.error
              : `文件上传失败：${file.name}`,
          );
        }
        const uploaded = {
          name: payload.data.name,
          path: payload.data.url,
          size: payload.data.size,
        };
        setFiles((current) => [...current, uploaded]);
      }
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "附件上传失败");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form.title.trim()) {
      setError("标讯名称不能为空");
      return;
    }
    if (uploading) {
      setError("附件正在上传，请稍候");
      return;
    }
    const budgetRaw = form.budgetAmount.trim();
    const budgetAmount = budgetRaw === "" ? null : Number(budgetRaw);
    if (budgetAmount !== null && (!Number.isFinite(budgetAmount) || budgetAmount < 0)) {
      setError("预算金额必须是非负数字");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const result = await createManualNotice({
        title: form.title.trim(),
        tenderCode: form.tenderCode.trim() || null,
        purchaser: form.purchaser.trim() || null,
        agency: form.agency.trim() || null,
        regionCode: form.regionCode || null,
        categoryCode: form.categoryCode || null,
        budgetAmount,
        publishAt: toIso(form.publishAt),
        signupDeadline: toIso(form.signupDeadline),
        bidDeadline: toIso(form.bidDeadline),
        openAt: toIso(form.openAt),
        sourceUrl: form.sourceUrl.trim() || null,
        depositRequired:
          form.depositRequired === "" ? null : form.depositRequired === "true",
        caRequired: form.caRequired === "" ? null : form.caRequired === "true",
        classification: form.classification,
        classificationReason: form.classificationReason.trim() || null,
        fields: form.fields,
        rawText: form.rawText.trim() || null,
        files: files.map((file) => ({ ...file, type: "TENDER" as const })),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      show("标讯已录入");
      router.push(`/notices/${result.data.id}`);
      router.refresh();
    } catch {
      setError("手工录入失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="手工录入标讯"
        subtitle="爬虫不可用时，从 0 手动录入标讯基本信息、公告内容、解析字段和附件"
        actions={
          <Link href="/notices" className={buttonClass({ variant: "secondary" })}>
            返回列表
          </Link>
        }
      />

      <form onSubmit={handleSubmit} className="space-y-4">
        {error ? (
          <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-4 py-2.5 text-[13px] text-status-danger">
            {error}
          </p>
        ) : null}

        <section className="card px-5 py-4">
          <h2 className="text-[14px] font-semibold text-ink">基本信息</h2>
          <div className="mt-3 grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-2 xl:grid-cols-3">
            <Field label="标讯名称 *" className="md:col-span-2 xl:col-span-3">
              <input
                className="input"
                value={form.title}
                onChange={(event) => update("title", event.target.value)}
                placeholder="例如：XX公司钢材采购询价公告"
                required
              />
            </Field>
            <Field label="招标编号 / 项目编号">
              <input
                className="input"
                value={form.tenderCode}
                onChange={(event) => update("tenderCode", event.target.value)}
              />
            </Field>
            <Field label="采购人">
              <input
                className="input"
                value={form.purchaser}
                onChange={(event) => update("purchaser", event.target.value)}
              />
            </Field>
            <Field label="代理机构">
              <input
                className="input"
                value={form.agency}
                onChange={(event) => update("agency", event.target.value)}
              />
            </Field>
            <Field label="项目地区">
              <RegionSelect
                value={form.regionCode}
                onChange={(value) => update("regionCode", value)}
              />
            </Field>
            <Field label="品目">
              <select
                className="select w-full"
                value={form.categoryCode}
                onChange={(event) => update("categoryCode", event.target.value)}
              >
                <option value="">未填写</option>
                {categoryOptions.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="预算金额（元）">
              <input
                className="input"
                inputMode="decimal"
                value={form.budgetAmount}
                onChange={(event) => update("budgetAmount", event.target.value)}
              />
            </Field>
            <Field label="原文链接">
              <input
                className="input"
                value={form.sourceUrl}
                onChange={(event) => update("sourceUrl", event.target.value)}
                placeholder="https://"
              />
            </Field>
            <Field label="发布时间">
              <input
                type="datetime-local"
                className="input"
                value={form.publishAt}
                onChange={(event) => update("publishAt", event.target.value)}
              />
            </Field>
            <Field label="报名截止">
              <input
                type="datetime-local"
                className="input"
                value={form.signupDeadline}
                onChange={(event) => update("signupDeadline", event.target.value)}
              />
            </Field>
            <Field label="投标截止">
              <input
                type="datetime-local"
                className="input"
                value={form.bidDeadline}
                onChange={(event) => update("bidDeadline", event.target.value)}
              />
            </Field>
            <Field label="开标时间">
              <input
                type="datetime-local"
                className="input"
                value={form.openAt}
                onChange={(event) => update("openAt", event.target.value)}
              />
            </Field>
            <Field label="是否需要保证金">
              <select
                className="select w-full"
                value={form.depositRequired}
                onChange={(event) => update("depositRequired", event.target.value)}
              >
                <option value="">未识别</option>
                <option value="true">需要</option>
                <option value="false">不需要</option>
              </select>
            </Field>
            <Field label="是否需要 CA">
              <select
                className="select w-full"
                value={form.caRequired}
                onChange={(event) => update("caRequired", event.target.value)}
              >
                <option value="">未识别</option>
                <option value="true">需要</option>
                <option value="false">不需要</option>
              </select>
            </Field>
          </div>
        </section>

        <section className="card px-5 py-4">
          <h2 className="text-[14px] font-semibold text-ink">标讯内容与附件</h2>
          <div className="mt-3 space-y-3">
            <Field
              label="标讯正文 / 公告内容"
              hint="可粘贴招标公告、询价单内容或采购要求，保存后在标讯详情中查看"
            >
              <textarea
                className="input min-h-[180px] resize-y py-2 leading-6"
                value={form.rawText}
                onChange={(event) => update("rawText", event.target.value)}
                placeholder="请输入或粘贴标讯正文内容…"
              />
            </Field>

            <div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[12px] text-ink-muted">招标文件 / 附件</span>
                <label
                  className={`inline-flex h-8 cursor-pointer items-center rounded-md border border-line bg-white px-3 text-[12px] font-medium text-ink hover:border-brand hover:text-brand ${
                    uploading ? "pointer-events-none opacity-60" : ""
                  }`}
                >
                  {uploading ? "上传中…" : "添加文件"}
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(event) => void handleFileChange(event.target.files)}
                  />
                </label>
                <span className="text-[11px] text-ink-faint">
                  支持 PDF / Word / Excel / ZIP / 图片 / 文本等，单个文件不超过 25MB
                </span>
              </div>
              {files.length > 0 ? (
                <ul className="mt-2 divide-y divide-line overflow-hidden rounded-md border border-line bg-white">
                  {files.map((file, index) => (
                    <li key={`${file.path}-${index}`} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]">
                      <span className="min-w-0 truncate text-ink" title={file.name}>
                        {file.name}
                        <span className="ml-2 text-ink-faint">{fileSizeLabel(file.size)}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}
                        className="shrink-0 text-[12px] text-status-danger hover:underline"
                      >
                        移除
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[12px] text-ink-faint">暂未添加附件</p>
              )}
            </div>
          </div>
        </section>

        <section className="card px-5 py-4">
          <h2 className="text-[14px] font-semibold text-ink">解析字段</h2>
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-2">
              <Field label="分类判定">
                <select
                  className="select w-full"
                  value={form.classification}
                  onChange={(event) =>
                    update("classification", event.target.value as Classification)
                  }
                >
                  <option value="SIMPLE">简单</option>
                  <option value="COMPLEX">复杂</option>
                  <option value="UNKNOWN">未识别</option>
                </select>
              </Field>
              <Field label="分类理由">
                <input
                  className="input"
                  value={form.classificationReason}
                  onChange={(event) => update("classificationReason", event.target.value)}
                />
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-2">
              {PARSE_FIELD_LABELS.map((field) => {
                const value = readParsedField(form.fields, field.key);
                const kind = field.kind ?? "text";
                return (
                  <Field
                    key={field.key}
                    label={field.source === "manual" ? `${field.label}（手工）` : field.label}
                    className={kind === "textarea" ? "md:col-span-2" : undefined}
                  >
                    {kind === "select" ? (
                      <select
                        className="select w-full"
                        value={value}
                        onChange={(event) => updateField(field.key, event.target.value)}
                      >
                        {(field.options ?? []).map((option) => (
                          <option key={option.value || "empty"} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    ) : kind === "textarea" ? (
                      <textarea
                        className="input min-h-[80px] py-2"
                        value={value}
                        onChange={(event) => updateField(field.key, event.target.value)}
                      />
                    ) : (
                      <input
                        className="input"
                        value={value}
                        onChange={(event) => updateField(field.key, event.target.value)}
                      />
                    )}
                  </Field>
                );
              })}
            </div>
          </div>
        </section>

        <div className="sticky bottom-0 z-10 flex items-center justify-end gap-2 border-t border-line bg-white/95 px-4 py-3 backdrop-blur">
          <Link href="/notices" className={buttonClass({ variant: "secondary" })}>
            取消
          </Link>
          <Button type="submit" disabled={saving || uploading}>
            {saving ? "保存中…" : "保存标讯"}
          </Button>
        </div>
      </form>
    </>
  );
}
