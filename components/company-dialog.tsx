"use client";

/**
 * 公司主体新增 / 编辑弹窗。
 */
import { useState } from "react";
import { Button } from "@/components/button";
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
  const [localError, setLocalError] = useState<string | null>(null);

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
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6">
      <div className="flex max-h-full w-full max-w-[620px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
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

        <div className="space-y-3 overflow-y-auto px-5 py-4">
          {error || localError ? (
            <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
              {error ?? localError}
            </p>
          ) : null}

          <label className="flex flex-col gap-1">
            <span className="text-[12px] text-ink-muted">
              公司名称 <span className="text-status-danger">*</span>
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
          </div>

          <div className="grid grid-cols-2 gap-3">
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
            <span className="text-[12px] text-ink-muted">备注</span>
            <textarea
              className="input min-h-[64px] resize-y"
              value={remark}
              onChange={(event) => setRemark(event.target.value)}
            />
          </label>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? "保存中…" : "保存"}
          </Button>
        </div>
      </div>
    </div>
  );
}
