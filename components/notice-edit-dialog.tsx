"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/button";
import { cn } from "@/components/cn";
import {
  PARSE_FIELD_LABELS,
  missingFromParsedFields,
  readParsedField,
  serializeParsedFields,
} from "@/lib/notice-display";
import type {
  Classification,
  NoticeDetail,
  RequirementLine,
} from "@/components/app-types";
import { useToast } from "@/components/toast";
import { CATEGORY_OPTIONS, REGION_OPTIONS } from "@/lib/dictionaries";
import { updateNotice } from "@/lib/actions/notice";

type TabKey = "basic" | "parsed" | "requirements";

interface RequirementDraft {
  name: string;
  spec: string;
  unit: string;
  qty: string;
  unitPrice: string;
}

interface FormState {
  title: string;
  projectCode: string;
  purchaser: string;
  agency: string;
  regionCode: string;
  categoryCode: string;
  budgetAmount: string;
  publishAt: string;
  signupDeadline: string;
  bidDeadline: string;
  openAt: string;
  depositRequired: boolean;
  caRequired: boolean;
  classification: Classification;
  classificationReason: string;
  fields: Record<string, string>;
  missing: string;
  requirements: RequirementDraft[];
}

function toLocalInput(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function toIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toForm(notice: NoticeDetail): FormState {
  const parsed = notice.parsedJson;
  return {
    title: notice.title,
    projectCode: notice.projectCode,
    purchaser: notice.purchaser === "—" ? "" : notice.purchaser,
    agency: notice.agency === "—" ? "" : notice.agency,
    regionCode: notice.regionCode,
    categoryCode: notice.categoryCode ?? "",
    budgetAmount: String(notice.budgetAmount || ""),
    publishAt: toLocalInput(notice.publishAt),
    signupDeadline: toLocalInput(notice.signupDeadline),
    bidDeadline: toLocalInput(notice.bidDeadline),
    openAt: toLocalInput(notice.openAt),
    depositRequired: Boolean(notice.depositRequired),
    caRequired: Boolean(notice.caRequired),
    classification: parsed.classification,
    classificationReason: parsed.classificationReason,
    fields: { ...parsed.fields },
    missing: parsed.missing.join("、"),
    requirements: (notice.requirements ?? []).map((line: RequirementLine) => ({
      name: line.name,
      spec: line.spec,
      unit: line.unit,
      qty: String(line.quantity ?? ""),
      unitPrice: "",
    })),
  };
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
    <label className={cn("flex min-w-0 flex-col gap-1", className)}>
      <span className="text-[12px] leading-4 text-ink-muted">{label}</span>
      {children}
      {hint ? <span className="text-[11px] leading-4 text-ink-faint">{hint}</span> : null}
    </label>
  );
}

function Tabs({ active, onChange }: { active: TabKey; onChange: (key: TabKey) => void }) {
  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: "basic", label: "基本信息" },
    { key: "parsed", label: "AI 解析结果" },
    { key: "requirements", label: "需求行" },
  ];
  return (
    <div className="flex gap-1 border-b border-line px-5">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          onClick={() => onChange(tab.key)}
          className={cn(
            "h-10 border-b-2 px-3 text-[13px] transition-colors",
            active === tab.key
              ? "border-brand font-medium text-brand"
              : "border-transparent text-ink-muted hover:text-ink",
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function NoticeEditAction({ notice }: { notice: NoticeDetail }) {
  const router = useRouter();
  const { show } = useToast();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<TabKey>("basic");
  const [form, setForm] = useState<FormState>(() => toForm(notice));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm(toForm(notice));
      setError(null);
      setTab("basic");
    }
  }, [open, notice]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saving]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setError(null);
  };

  const updateField = (key: string, value: string) => {
    setForm((current) => ({ ...current, fields: { ...current.fields, [key]: value } }));
  };

  const updateRequirement = (index: number, key: keyof RequirementDraft, value: string) => {
    setForm((current) => ({
      ...current,
      requirements: current.requirements.map((row, i) =>
        i === index ? { ...row, [key]: value } : row,
      ),
    }));
  };

  const addRequirement = () => {
    setForm((current) => ({
      ...current,
      requirements: [
        ...current.requirements,
        { name: "", spec: "", unit: "批", qty: "1", unitPrice: "" },
      ],
    }));
  };

  const removeRequirement = (index: number) => {
    setForm((current) => ({
      ...current,
      requirements: current.requirements.filter((_, i) => i !== index),
    }));
  };

  const handleSave = async () => {
    if (!form.title.trim()) {
      setError("标讯标题不能为空");
      setTab("basic");
      return;
    }
    const budget = form.budgetAmount.trim() === "" ? null : Number(form.budgetAmount);
    if (budget !== null && (!Number.isFinite(budget) || budget < 0)) {
      setError("预算金额必须是非负数字");
      setTab("basic");
      return;
    }

    const requirements = form.requirements
      .map((row, index) => ({
        lineNo: index + 1,
        name: row.name.trim(),
        spec: row.spec.trim(),
        unit: row.unit.trim() || "批",
        qty: Number(row.qty) || 0,
        unitPrice: row.unitPrice.trim() === "" ? null : Number(row.unitPrice),
      }))
      .filter((row) => row.name || row.spec);

    const missing = form.missing.trim()
      ? form.missing
          .split(/[\n,，、]/)
          .map((item) => item.trim())
          .filter(Boolean)
      : missingFromParsedFields(form.fields);

    const fields = serializeParsedFields(form.fields);

    setSaving(true);
    setError(null);
    try {
      const result = await updateNotice({
        id: notice.id,
        title: form.title.trim(),
        projectCode: form.projectCode.trim() || null,
        purchaser: form.purchaser.trim() || null,
        agency: form.agency.trim() || null,
        regionCode: form.regionCode || null,
        categoryCode: form.categoryCode || null,
        budgetAmount: budget,
        publishAt: toIso(form.publishAt),
        signupDeadline: toIso(form.signupDeadline),
        bidDeadline: toIso(form.bidDeadline),
        openAt: toIso(form.openAt),
        depositRequired: form.depositRequired,
        caRequired: form.caRequired,
        classification: form.classification,
        classificationReason: form.classificationReason.trim() || null,
        fields,
        missing,
        requirements,
      });

      if (!result.ok) {
        setError(result.error);
        return;
      }
      show("标讯信息已保存");
      setOpen(false);
      router.refresh();
    } catch {
      setError("保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        编辑
      </Button>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6">
          <div className="flex max-h-full w-full max-w-[920px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
            <div className="flex h-14 items-center justify-between border-b border-line px-5">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">编辑标讯</h2>
                <p className="text-[11px] text-ink-faint">
                  AI 识别失败时在这里人工补充；保存后写入操作日志。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={saving}
                className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink"
                aria-label="关闭"
              >
                ✕
              </button>
            </div>

            <Tabs active={tab} onChange={setTab} />

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {error ? (
                <p className="mb-3 rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
                  {error}
                </p>
              ) : null}

              {tab === "basic" ? (
                <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                  <Field label="标讯标题" className="col-span-2">
                    <input
                      className="input"
                      value={form.title}
                      onChange={(event) => update("title", event.target.value)}
                    />
                  </Field>
                  <Field label="项目编号">
                    <input
                      className="input"
                      value={form.projectCode}
                      onChange={(event) => update("projectCode", event.target.value)}
                    />
                  </Field>
                  <Field label="采集来源">
                    <input className="input bg-surface" value={notice.sourceLabel} readOnly />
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
                    <select
                      className="select w-full"
                      value={form.regionCode}
                      onChange={(event) => update("regionCode", event.target.value)}
                    >
                      <option value="">未填写</option>
                      {REGION_OPTIONS.map((item) => (
                        <option key={item.code} value={item.code}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="品目">
                    <select
                      className="select w-full"
                      value={form.categoryCode}
                      onChange={(event) => update("categoryCode", event.target.value)}
                    >
                      <option value="">未填写</option>
                      {CATEGORY_OPTIONS.map((item) => (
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
                  <div className="col-span-2 flex items-center gap-6 pt-1">
                    <label className="flex items-center gap-2 text-[13px] text-ink">
                      <input
                        type="checkbox"
                        checked={form.depositRequired}
                        onChange={(event) => update("depositRequired", event.target.checked)}
                      />
                      需要保证金
                    </label>
                    <label className="flex items-center gap-2 text-[13px] text-ink">
                      <input
                        type="checkbox"
                        checked={form.caRequired}
                        onChange={(event) => update("caRequired", event.target.checked)}
                      />
                      需要 CA
                    </label>
                  </div>
                </div>
              ) : null}

              {tab === "parsed" ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3">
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
                    <Field label="缺失项" hint="多个用逗号或顿号分隔">
                      <input
                        className="input"
                        value={form.missing}
                        onChange={(event) => update("missing", event.target.value)}
                        placeholder="例如：验收方式、宽限期"
                      />
                    </Field>
                    <Field label="分类理由" className="col-span-2">
                      <input
                        className="input"
                        value={form.classificationReason}
                        onChange={(event) => update("classificationReason", event.target.value)}
                      />
                    </Field>
                  </div>

                  <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                    {PARSE_FIELD_LABELS.map((field) => {
                      const value = readParsedField(form.fields, field.key);
                      const kind = field.kind ?? "text";
                      const placeholder =
                        field.source === "manual"
                          ? "需手工填写，AI 不会自动填入"
                          : "AI 未识别时手工填写";
                      return (
                        <Field
                          key={field.key}
                          label={
                            field.source === "manual"
                              ? `${field.label}（手工）`
                              : field.label
                          }
                          className={kind === "textarea" ? "col-span-2" : undefined}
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
                              placeholder={placeholder}
                            />
                          ) : (
                            <input
                              className="input"
                              value={value}
                              onChange={(event) => updateField(field.key, event.target.value)}
                              placeholder={placeholder}
                            />
                          )}
                        </Field>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {tab === "requirements" ? (
                <div className="space-y-3">
                  <div className="overflow-hidden rounded-md border border-line">
                    <table className="w-full text-[12px]">
                      <thead className="bg-surface/70 text-ink-muted">
                        <tr>
                          <th className="px-2 py-2 text-left">品名</th>
                          <th className="px-2 py-2 text-left">规格</th>
                          <th className="w-20 px-2 py-2 text-left">单位</th>
                          <th className="w-20 px-2 py-2 text-right">数量</th>
                          <th className="w-24 px-2 py-2 text-right">单价</th>
                          <th className="w-14 px-2 py-2" />
                        </tr>
                      </thead>
                      <tbody>
                        {form.requirements.map((row, index) => (
                          <tr key={index} className="border-t border-line">
                            <td className="px-2 py-1.5">
                              <input
                                className="input h-8"
                                value={row.name}
                                onChange={(event) =>
                                  updateRequirement(index, "name", event.target.value)
                                }
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                className="input h-8"
                                value={row.spec}
                                onChange={(event) =>
                                  updateRequirement(index, "spec", event.target.value)
                                }
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                className="input h-8"
                                value={row.unit}
                                onChange={(event) =>
                                  updateRequirement(index, "unit", event.target.value)
                                }
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                className="input h-8 text-right"
                                inputMode="decimal"
                                value={row.qty}
                                onChange={(event) =>
                                  updateRequirement(index, "qty", event.target.value)
                                }
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <input
                                className="input h-8 text-right"
                                inputMode="decimal"
                                value={row.unitPrice}
                                onChange={(event) =>
                                  updateRequirement(index, "unitPrice", event.target.value)
                                }
                              />
                            </td>
                            <td className="px-2 py-1.5 text-center">
                              <button
                                type="button"
                                className="text-[12px] text-status-danger hover:underline"
                                onClick={() => removeRequirement(index)}
                              >
                                删除
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Button variant="secondary" onClick={addRequirement}>
                    添加需求行
                  </Button>
                  <p className="text-[11px] leading-4 text-ink-faint">
                    保存时会按“数量 × 单价”重算金额；空行不会提交。
                  </p>
                </div>
              ) : null}
            </div>

            <div className="flex h-14 items-center justify-end gap-2 border-t border-line px-5">
              <Button variant="secondary" onClick={() => setOpen(false)} disabled={saving}>
                取消
              </Button>
              <Button onClick={handleSave} disabled={saving}>
                {saving ? "保存中…" : "保存"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
