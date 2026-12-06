"use client";

/**
 * 公司主体新增 / 编辑弹窗。
 * 分区：基础信息 / 联系方式与地址 / 公司公章。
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
}

const MAX_SEAL_SIZE = 5 * 1024 * 1024;

function SectionTitle({ children }: { children: string }) {
  return (
    <div className="border-b border-line pb-1.5 text-[12px] font-medium tracking-wide text-ink">
      {children}
    </div>
  );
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
  const [sealPath, setSealPath] = useState<string | null>(initial?.sealPath ?? null);
  const [sealName, setSealName] = useState<string | null>(initial?.sealName ?? null);
  const [sealSize, setSealSize] = useState<number | null>(initial?.sealSize ?? null);
  const [sealUrl, setSealUrl] = useState<string | null>(initial?.sealUrl ?? null);
  const [sealUploading, setSealUploading] = useState(false);
  const [sealError, setSealError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSealChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setSealError(null);
    if (file.size > MAX_SEAL_SIZE) {
      setSealError("公章图片不能超过 5MB");
      return;
    }

    setSealUploading(true);
    try {
      const user = readDemoUser();
      const formData = new FormData();
      formData.append("file", file);
      formData.append("actorId", user?.id ?? "");

      const response = await fetch("/api/companies/seal", {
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
        setSealError(payload?.error ?? "公章上传失败，请稍后重试");
        return;
      }

      setSealPath(payload.data.path);
      setSealUrl(payload.data.url);
      setSealName(payload.data.name);
      setSealSize(payload.data.size);
    } catch {
      setSealError("公章上传失败，请稍后重试");
    } finally {
      setSealUploading(false);
    }
  };

  const removeSeal = () => {
    setSealPath(null);
    setSealName(null);
    setSealSize(null);
    setSealUrl(null);
    setSealError(null);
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
      sealPath,
      sealName,
      sealSize,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6">
      <div className="flex max-h-full w-full max-w-[640px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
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
            <SectionTitle>公司公章</SectionTitle>
            <div className="flex items-start gap-4">
              {sealUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={sealUrl}
                  alt="公司公章"
                  className="h-24 w-24 shrink-0 rounded-md border border-line bg-white object-contain"
                />
              ) : (
                <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-md border border-dashed border-line bg-surface/50 text-[11px] text-ink-faint">
                  未上传
                </div>
              )}

              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="inline-flex h-8 items-center rounded-md border border-line px-3 text-[12px] font-medium text-ink transition-colors hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={sealUploading}
                  >
                    {sealUploading ? "上传中…" : sealUrl ? "更换公章" : "上传公章"}
                  </button>
                  {sealUrl ? (
                    <button
                      type="button"
                      className="text-[12px] text-status-danger hover:underline"
                      onClick={removeSeal}
                      disabled={sealUploading}
                    >
                      移除
                    </button>
                  ) : null}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    className="hidden"
                    onChange={handleSealChange}
                  />
                </div>
                <p className="text-[11px] leading-4 text-ink-faint">
                  支持 PNG / JPG / WEBP / SVG，最大 5MB。公章用于投标文件盖章展示，请上传清晰的红章图片。
                </p>
                {sealName ? (
                  <p className="truncate text-[11px] leading-4 text-ink-muted" title={sealName}>
                    {sealName}
                    {sealSize ? ` · ${Math.max(1, Math.round(sealSize / 1024))} KB` : ""}
                  </p>
                ) : null}
                {sealError ? (
                  <p className="text-[12px] text-status-danger">{sealError}</p>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="secondary" onClick={onClose} disabled={saving || sealUploading}>
            取消
          </Button>
          <Button onClick={submit} disabled={saving || sealUploading}>
            {saving ? "保存中…" : "保存"}
          </Button>
        </div>
      </div>
    </div>
  );
}
