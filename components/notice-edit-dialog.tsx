"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/button";
import { cn } from "@/components/cn";
import {
  PARSE_FIELD_LABELS,
  SCREENING_STATUS_LABELS,
  missingFromParsedFields,
  readParsedField,
  serializeParsedFields,
  type ScreeningStatus,
} from "@/lib/notice-display";
import type {
  Classification,
  NoticeDetail,
} from "@/components/app-types";
import { useToast } from "@/components/toast";
import { updateNotice } from "@/lib/actions/notice";

type TabKey = "basic" | "parsed";

interface FormState {
  title: string;
  tenderCode: string;
  purchaser: string;
  sourceUrl: string;
  publishAt: string;
  bidDeadline: string;
  classification: Classification;
  aiScreening: ScreeningStatus;
  classificationReason: string;
  fields: Record<string, string>;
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
    tenderCode:
      notice.tenderCode ??
      (notice.projectCode && !notice.projectCode.startsWith("BID-")
        ? notice.projectCode
        : ""),
    purchaser: notice.purchaser === "—" ? "" : notice.purchaser,
    sourceUrl: notice.sourceUrl ?? "",
    publishAt: toLocalInput(notice.publishAt),
    bidDeadline: toLocalInput(notice.bidDeadline),
    classification: parsed.classification,
    aiScreening: parsed.aiScreening ?? "UNKNOWN",
    classificationReason: parsed.classificationReason,
    fields: { ...parsed.fields },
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

  const handleSave = async () => {
    if (!form.title.trim()) {
      setError("标讯名称不能为空");
      setTab("basic");
      return;
    }
    const missing = missingFromParsedFields(form.fields);

    const fields = serializeParsedFields({
      ...form.fields,
      bidDeadline: form.bidDeadline ? form.bidDeadline.replace("T", " ") : "",
    });

    setSaving(true);
    setError(null);
    try {
      const result = await updateNotice({
        id: notice.id,
        title: form.title.trim(),
        tenderCode: form.tenderCode.trim() || null,
        purchaser: form.purchaser.trim() || null,
        sourceUrl: form.sourceUrl.trim() || null,
        publishAt: toIso(form.publishAt),
        bidDeadline: toIso(form.bidDeadline),
        classification: form.classification,
        aiScreening: form.aiScreening,
        classificationReason: form.classificationReason.trim() || null,
        fields,
        missing,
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
                  按标讯详情展示字段维护基本信息与 AI 解析结果；保存后写入操作日志。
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
                  <Field label="标讯名称" className="col-span-2">
                    <input
                      className="input"
                      value={form.title}
                      onChange={(event) => update("title", event.target.value)}
                    />
                  </Field>
                  <Field label="招标编号">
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
                  <Field label="标讯来源">
                    <input className="input bg-surface" value={notice.sourceLabel} readOnly />
                  </Field>
                  <Field label="发布时间">
                    <input
                      type="datetime-local"
                      className="input"
                      value={form.publishAt}
                      onChange={(event) => update("publishAt", event.target.value)}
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
                  <Field label="原文链接" className="col-span-2">
                    <input
                      className="input"
                      value={form.sourceUrl}
                      onChange={(event) => update("sourceUrl", event.target.value)}
                      placeholder="https://"
                    />
                  </Field>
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
                    <Field
                      label="AI 筛选"
                      hint="人工调整后会清空旧筛选理由，可重新执行 AI 筛选"
                    >
                      <select
                        className="select w-full"
                        value={form.aiScreening}
                        onChange={(event) =>
                          update(
                            "aiScreening",
                            event.target.value as ScreeningStatus,
                          )
                        }
                      >
                        {(
                          Object.keys(SCREENING_STATUS_LABELS) as ScreeningStatus[]
                        ).map((value) => (
                          <option key={value} value={value}>
                            {SCREENING_STATUS_LABELS[value]}
                          </option>
                        ))}
                      </select>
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
                      const isSyncedBidDeadline = field.key === "bidDeadline";
                      const value = isSyncedBidDeadline
                        ? form.bidDeadline
                          ? form.bidDeadline.replace("T", " ")
                          : ""
                        : readParsedField(form.fields, field.key);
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
                          {isSyncedBidDeadline ? (
                            <input
                              className="input bg-surface text-ink-muted"
                              value={value}
                              readOnly
                              placeholder="由基本信息中的投标截止同步"
                            />
                          ) : kind === "select" ? (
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
