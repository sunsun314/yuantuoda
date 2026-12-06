"use client";

/**
 * 公司资质新增 / 编辑弹窗。
 * 只负责表单与前端基础校验，服务端错误回传展示。
 */
import { useState } from "react";
import { Button } from "@/components/button";
import { COMPANY_QUALIFICATION_TYPES } from "@/lib/dictionaries";
import type {
  CompanyQualificationItem,
  CompanyQualificationStatus,
} from "@/lib/types";

export interface CompanyQualificationFormInput {
  companyId: string;
  type: string;
  name: string;
  number: string | null;
  issuer: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  status: CompanyQualificationStatus;
  remark: string | null;
}

function dateValue(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

export function CompanyQualificationDialog({
  mode,
  initial,
  companies,
  defaultCompanyId,
  saving,
  error,
  onClose,
  onSubmit,
}: {
  mode: "create" | "edit";
  initial: CompanyQualificationItem | null;
  companies: Array<{ id: string; name: string }>;
  defaultCompanyId?: string;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (input: CompanyQualificationFormInput) => void;
}) {
  const [companyId, setCompanyId] = useState(
    initial?.companyId ?? defaultCompanyId ?? companies[0]?.id ?? "",
  );
  const [type, setType] = useState(initial?.type ?? "BUSINESS_LICENSE");
  const [name, setName] = useState(initial?.name ?? "");
  const [number, setNumber] = useState(initial?.number ?? "");
  const [issuer, setIssuer] = useState(initial?.issuer ?? "");
  const [issuedAt, setIssuedAt] = useState(dateValue(initial?.issuedAt ?? null));
  const [expiresAt, setExpiresAt] = useState(dateValue(initial?.expiresAt ?? null));
  const [status, setStatus] = useState<CompanyQualificationStatus>(
    initial?.status ?? "ACTIVE",
  );
  const [remark, setRemark] = useState(initial?.remark ?? "");
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = () => {
    if (!companyId) {
      setLocalError("请先选择归属公司");
      return;
    }
    if (!name.trim()) {
      setLocalError("请填写资质名称");
      return;
    }
    if (issuedAt && expiresAt && issuedAt > expiresAt) {
      setLocalError("有效期不能早于发证日期");
      return;
    }
    setLocalError(null);
    onSubmit({
      companyId,
      type,
      name: name.trim(),
      number: number.trim() || null,
      issuer: issuer.trim() || null,
      issuedAt: issuedAt || null,
      expiresAt: expiresAt || null,
      status,
      remark: remark.trim() || null,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6">
      <div className="flex max-h-full w-full max-w-[600px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
          <h2 className="text-[15px] font-semibold text-ink">
            {mode === "create" ? "新增公司资质" : "编辑公司资质"}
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

        <div className="space-y-3 overflow-y-auto px-5 py-4">
          {error || localError ? (
            <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
              {error ?? localError}
            </p>
          ) : null}

          {companies.length === 0 ? (
            <p className="rounded-md border border-status-warn/30 bg-status-warn/5 px-3 py-2 text-[12px] text-status-warn">
              还没有公司主体，请先在页面新增公司，再维护资质。
            </p>
          ) : null}

          <label className="flex flex-col gap-1">
            <span className="text-[12px] text-ink-muted">
              归属公司 <span className="text-status-danger">*</span>
            </span>
            <select
              className="select w-full"
              value={companyId}
              onChange={(event) => setCompanyId(event.target.value)}
              disabled={companies.length === 0}
            >
              <option value="">请选择公司</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">资质类型</span>
              <select
                className="select w-full"
                value={type}
                onChange={(event) => setType(event.target.value)}
              >
                {COMPANY_QUALIFICATION_TYPES.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">状态</span>
              <select
                className="select w-full"
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value as CompanyQualificationStatus)
                }
              >
                <option value="ACTIVE">启用</option>
                <option value="INACTIVE">停用</option>
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[12px] text-ink-muted">
              资质名称 <span className="text-status-danger">*</span>
            </span>
            <input
              className="input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：营业执照（副本）"
              autoComplete="off"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">证书编号</span>
              <input
                className="input"
                value={number}
                onChange={(event) => setNumber(event.target.value)}
                placeholder="统一社会信用代码 / 证书号"
                autoComplete="off"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">发证机构</span>
              <input
                className="input"
                value={issuer}
                onChange={(event) => setIssuer(event.target.value)}
                autoComplete="off"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">发证日期</span>
              <input
                type="date"
                className="input"
                value={issuedAt}
                onChange={(event) => setIssuedAt(event.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] text-ink-muted">
                有效期至 <span className="text-ink-faint">（留空为长期有效）</span>
              </span>
              <input
                type="date"
                className="input"
                value={expiresAt}
                onChange={(event) => setExpiresAt(event.target.value)}
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[12px] text-ink-muted">备注</span>
            <textarea
              className="input min-h-[72px] resize-y"
              value={remark}
              onChange={(event) => setRemark(event.target.value)}
              placeholder="适用范围、年检提醒等"
            />
          </label>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button onClick={submit} disabled={saving || companies.length === 0}>
            {saving ? "保存中…" : "保存"}
          </Button>
        </div>
      </div>
    </div>
  );
}
