"use client";

/**
 * 公司主体新增 / 编辑弹窗。
 * 分区：基础信息 / 联系方式与地址 / 证照与账户图片。
 */
import { useRef, useState, type ChangeEvent } from "react";
import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import type { CompanyItem, CompanyStatus } from "@/lib/types";

export interface CompanyFormInput {
  name: string;
  shortName: string | null;
  creditCode: string | null;
  legalPerson: string | null;
  address: string | null;
  contactName: string | null;
  contactPhone: string | null;
  status: CompanyStatus;
  remark: string | null;
  sealPath: string | null;
  sealName: string | null;
  sealSize: number | null;
  businessLicensePath: string | null;
  businessLicenseName: string | null;
  businessLicenseSize: number | null;
  bankAccountPath: string | null;
  bankAccountName: string | null;
  bankAccountSize: number | null;
}

type ImageKind = "seal" | "business_license" | "bank_account";

interface ImageValue {
  path: string | null;
  url: string | null;
  name: string | null;
  size: number | null;
}

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;

const IMAGE_META: Record<
  ImageKind,
  { title: string; hint: string; uploadLabel: string }
> = {
  seal: {
    title: "公司公章",
    hint: "公章用于投标文件盖章展示，请上传清晰的红章图片。",
    uploadLabel: "上传公章",
  },
  business_license: {
    title: "营业执照",
    hint: "用于展示公司主体资质，请上传清晰的营业执照图片。",
    uploadLabel: "上传营业执照",
  },
  bank_account: {
    title: "公司银行账户",
    hint: "用于展示公司开户信息 / 银行账户信息图片。",
    uploadLabel: "上传银行账户图片",
  },
};

function emptyImage(): ImageValue {
  return { path: null, url: null, name: null, size: null };
}

function SectionTitle({ children }: { children: string }) {
  return (
    <div className="border-b border-line pb-1.5 text-[12px] font-medium tracking-wide text-ink">
      {children}
    </div>
  );
}

function ImageUploadField({
  kind,
  value,
  onChange,
  onUploadingChange,
}: {
  kind: ImageKind;
  value: ImageValue;
  onChange: (value: ImageValue) => void;
  onUploadingChange: (busy: boolean) => void;
}) {
  const meta = IMAGE_META[kind];
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setError(null);
    if (file.size > MAX_IMAGE_SIZE) {
      setError(`${meta.title}图片不能超过 5MB`);
      return;
    }

    setUploading(true);
    onUploadingChange(true);
    try {
      const user = readDemoUser();
      const formData = new FormData();
      formData.append("file", file);
      formData.append("actorId", user?.id ?? "");
      formData.append("kind", kind);

      const response = await fetch("/api/companies/image", {
        method: "POST",
        body: formData,
      });
      const payload = (await response.json().catch(() => null)) as
        | {
            ok?: boolean;
            error?: string;
            data?: { path: string; url: string; name: string; size: number };
          }
        | null;

      if (!response.ok || !payload?.ok || !payload.data) {
        setError(payload?.error ?? `${meta.title}上传失败，请稍后重试`);
        return;
      }

      onChange({
        path: payload.data.path,
        url: payload.data.url,
        name: payload.data.name,
        size: payload.data.size,
      });
    } catch {
      setError(`${meta.title}上传失败，请稍后重试`);
    } finally {
      setUploading(false);
      onUploadingChange(false);
    }
  };

  const remove = () => {
    onChange(emptyImage());
    setError(null);
  };

  return (
    <div className="flex items-start gap-4 rounded-md border border-line px-3 py-3">
      {value.url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={value.url}
          alt={meta.title}
          className="h-24 w-24 shrink-0 rounded-md border border-line bg-white object-contain"
        />
      ) : (
        <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-md border border-dashed border-line bg-surface/50 text-[11px] text-ink-faint">
          未上传
        </div>
      )}

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="text-[12px] font-medium text-ink">{meta.title}</div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="inline-flex h-8 items-center rounded-md border border-line px-3 text-[12px] font-medium text-ink transition-colors hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? "上传中…" : value.url ? `更换${meta.title}` : meta.uploadLabel}
          </button>
          {value.url ? (
            <button
              type="button"
              className="text-[12px] text-status-danger hover:underline"
              onClick={remove}
              disabled={uploading}
            >
              移除
            </button>
          ) : null}
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            className="hidden"
            onChange={handleFile}
          />
        </div>
        <p className="text-[11px] leading-4 text-ink-faint">
          支持 PNG / JPG / WEBP / SVG，最大 5MB。{meta.hint}
        </p>
        {value.name ? (
          <p className="truncate text-[11px] leading-4 text-ink-muted" title={value.name}>
            {value.name}
            {value.size ? ` · ${Math.max(1, Math.round(value.size / 1024))} KB` : ""}
          </p>
        ) : null}
        {error ? <p className="text-[12px] text-status-danger">{error}</p> : null}
      </div>
    </div>
  );
}

function imageFromInitial(
  initial: CompanyItem | null,
  pathKey: "sealPath" | "businessLicensePath" | "bankAccountPath",
  urlKey: "sealUrl" | "businessLicenseUrl" | "bankAccountUrl",
  nameKey: "sealName" | "businessLicenseName" | "bankAccountName",
  sizeKey: "sealSize" | "businessLicenseSize" | "bankAccountSize",
): ImageValue {
  return {
    path: initial?.[pathKey] ?? null,
    url: initial?.[urlKey] ?? null,
    name: initial?.[nameKey] ?? null,
    size: initial?.[sizeKey] ?? null,
  };
}

export function CompanyDialog({
  mode,
  initial,
  saving,
  error,
  onClose,
  onSubmit,
}: {
  mode: "create" | "edit";
  initial: CompanyItem | null;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (input: CompanyFormInput) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [shortName, setShortName] = useState(initial?.shortName ?? "");
  const [creditCode, setCreditCode] = useState(initial?.creditCode ?? "");
  const [legalPerson, setLegalPerson] = useState(initial?.legalPerson ?? "");
  const [address, setAddress] = useState(initial?.address ?? "");
  const [contactName, setContactName] = useState(initial?.contactName ?? "");
  const [contactPhone, setContactPhone] = useState(initial?.contactPhone ?? "");
  const [status, setStatus] = useState<CompanyStatus>(initial?.status ?? "ACTIVE");
  const [remark, setRemark] = useState(initial?.remark ?? "");
  const [images, setImages] = useState<Record<ImageKind, ImageValue>>({
    seal: imageFromInitial(initial, "sealPath", "sealUrl", "sealName", "sealSize"),
    business_license: imageFromInitial(
      initial,
      "businessLicensePath",
      "businessLicenseUrl",
      "businessLicenseName",
      "businessLicenseSize",
    ),
    bank_account: imageFromInitial(
      initial,
      "bankAccountPath",
      "bankAccountUrl",
      "bankAccountName",
      "bankAccountSize",
    ),
  });
  const [uploadingCount, setUploadingCount] = useState(0);
  const [localError, setLocalError] = useState<string | null>(null);

  const updateImage = (kind: ImageKind, value: ImageValue) => {
    setImages((current) => ({ ...current, [kind]: value }));
  };

  const setUploading = (busy: boolean) => {
    setUploadingCount((count) => Math.max(0, count + (busy ? 1 : -1)));
  };

  const submit = () => {
    if (!name.trim()) {
      setLocalError("请填写公司名称");
      return;
    }
    setLocalError(null);
    onSubmit({
      name: name.trim(),
      shortName: shortName.trim() || null,
      creditCode: creditCode.trim() || null,
      legalPerson: legalPerson.trim() || null,
      address: address.trim() || null,
      contactName: contactName.trim() || null,
      contactPhone: contactPhone.trim() || null,
      status,
      remark: remark.trim() || null,
      sealPath: images.seal.path,
      sealName: images.seal.name,
      sealSize: images.seal.size,
      businessLicensePath: images.business_license.path,
      businessLicenseName: images.business_license.name,
      businessLicenseSize: images.business_license.size,
      bankAccountPath: images.bank_account.path,
      bankAccountName: images.bank_account.name,
      bankAccountSize: images.bank_account.size,
    });
  };

  const busy = saving || uploadingCount > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6">
      <div className="flex max-h-full w-full max-w-[720px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
          <h2 className="text-[15px] font-semibold text-ink">
            {mode === "create" ? "新增公司" : "编辑公司"}
          </h2>
          <button
            type="button"
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface"
            onClick={onClose}
            aria-label="关闭"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {error || localError ? (
            <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
              {error ?? localError}
            </p>
          ) : null}

          <div className="space-y-3">
            <SectionTitle>基础信息</SectionTitle>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">
                公司全称 <span className="text-status-danger">*</span>
              </span>
              <input
                className="input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="营业执照上的公司全称"
                autoComplete="off"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">公司简称</span>
                <input
                  className="input"
                  value={shortName}
                  onChange={(event) => setShortName(event.target.value)}
                  placeholder="公司简称"
                  autoComplete="off"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">统一社会信用代码</span>
                <input
                  className="input"
                  value={creditCode}
                  onChange={(event) => setCreditCode(event.target.value)}
                  placeholder="统一社会信用代码"
                  autoComplete="off"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">法定代表人</span>
                <input
                  className="input"
                  value={legalPerson}
                  onChange={(event) => setLegalPerson(event.target.value)}
                  placeholder="法定代表人姓名"
                  autoComplete="off"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">状态</span>
                <select
                  className="select w-full"
                  value={status}
                  onChange={(event) => setStatus(event.target.value as CompanyStatus)}
                >
                  <option value="ACTIVE">启用</option>
                  <option value="INACTIVE">停用</option>
                </select>
              </label>
            </div>
          </div>

          <div className="space-y-3">
            <SectionTitle>联系方式与地址</SectionTitle>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">联系人</span>
                <input
                  className="input"
                  value={contactName}
                  onChange={(event) => setContactName(event.target.value)}
                  placeholder="联系人姓名"
                  autoComplete="off"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">联系电话</span>
                <input
                  className="input"
                  value={contactPhone}
                  onChange={(event) => setContactPhone(event.target.value)}
                  placeholder="联系电话"
                  autoComplete="off"
                />
              </label>
            </div>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">注册地址</span>
              <input
                className="input"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
                placeholder="注册地址"
                autoComplete="off"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">备注</span>
              <textarea
                className="input min-h-[56px] resize-y"
                value={remark}
                onChange={(event) => setRemark(event.target.value)}
              />
            </label>
          </div>

          <div className="space-y-3">
            <SectionTitle>证照与账户图片</SectionTitle>
            <ImageUploadField
              kind="seal"
              value={images.seal}
              onChange={(value) => updateImage("seal", value)}
              onUploadingChange={setUploading}
            />
            <ImageUploadField
              kind="business_license"
              value={images.business_license}
              onChange={(value) => updateImage("business_license", value)}
              onUploadingChange={setUploading}
            />
            <ImageUploadField
              kind="bank_account"
              value={images.bank_account}
              onChange={(value) => updateImage("bank_account", value)}
              onUploadingChange={setUploading}
            />
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button onClick={submit} disabled={busy}>
            {saving ? "保存中…" : "保存"}
          </Button>
        </div>
      </div>
    </div>
  );
}
