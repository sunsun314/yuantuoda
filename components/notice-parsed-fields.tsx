"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/button";
import { cn } from "@/components/cn";
import { readDemoUser } from "@/components/demo-user";
import { formatDateTime } from "@/components/format";
import { useToast } from "@/components/toast";
import {
  PARSE_FIELD_LABELS,
  formatParsedFieldValue,
  missingFromParsedFields,
  readParsedField,
  serializeParsedFields,
} from "@/lib/notice-display";
import { updateNotice } from "@/lib/actions/notice";

export function NoticeParsedFieldsEditor({
  noticeId,
  fields,
  missing,
  parsedAt,
  parseModel,
  layout = "split",
}: {
  noticeId: string;
  fields: Record<string, string>;
  missing: string[];
  parsedAt?: string;
  parseModel?: string;
  /** single：单列按固定顺序展示全部字段，不再区分已确定 / 缺失两栏 */
  layout?: "split" | "single";
}) {
  const router = useRouter();
  const { show } = useToast();
  const initial = useMemo(() => ({ ...fields }), [fields]);
  const [draft, setDraft] = useState<Record<string, string>>(initial);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(initial);
  }, [initial, editing]);

  // 按当前已有值分组，避免编辑过程中字段在两列之间来回跳动
  const confirmedFields = PARSE_FIELD_LABELS.filter((field) =>
    Boolean(readParsedField(initial, field.key).trim()),
  );
  const pendingFields = PARSE_FIELD_LABELS.filter(
    (field) => !readParsedField(initial, field.key).trim(),
  );
  const isPending = (key: string) => !readParsedField(initial, key).trim();

  const updateField = (key: string, value: string) => {
    if (!editing) return;
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const startEdit = () => {
    setDraft(initial);
    setEditing(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const result = await updateNotice({
        id: noticeId,
        fields: serializeParsedFields(draft),
        missing: missingFromParsedFields(draft),
        actorId: readDemoUser()?.id,
      });
      if (!result.ok) {
        show(result.error, "error");
        return;
      }
      show("解析字段已保存");
      setEditing(false);
      router.refresh();
    } catch {
      show("保存失败，请稍后重试", "error");
    } finally {
      setSaving(false);
    }
  };

  const renderField = (
    field: (typeof PARSE_FIELD_LABELS)[number],
    pending: boolean,
  ) => {
    const value = readParsedField(draft, field.key);
    const displayValue = formatParsedFieldValue(field.key, value);
    const kind = field.kind ?? "text";
    const inputClass = cn(
      "min-w-0 flex-1 rounded border px-2 py-1 text-[13px] leading-5 focus:outline-none",
      editing
        ? "border-line bg-white text-ink focus:border-brand"
        : "border-transparent bg-transparent text-ink",
      kind === "textarea" && "min-h-[72px] resize-y",
      !editing && "cursor-default",
    );

    return (
      <div key={field.key} className="px-3 py-2">
        <div className="flex items-start gap-2">
          <span className="w-[108px] shrink-0 pt-1 text-[12px] leading-5 text-ink-muted">
            {field.label}
            {field.source === "manual" ? (
              <span className="mt-0.5 block text-[10px] text-ink-faint">
                手工填写
              </span>
            ) : null}
          </span>
          {editing ? (
            kind === "select" ? (
              <select
                className={cn(inputClass, "h-8")}
                value={value}
                onChange={(event) => updateField(field.key, event.target.value)}
                aria-label={field.label}
              >
                {(field.options ?? []).map((option) => (
                  <option key={option.value || "empty"} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : kind === "textarea" ? (
              <textarea
                className={inputClass}
                value={value}
                onChange={(event) => updateField(field.key, event.target.value)}
                placeholder="需手工填写，AI 不会自动填入"
                aria-label={field.label}
              />
            ) : (
              <input
                className={cn(inputClass, "h-8")}
                value={value}
                onChange={(event) => updateField(field.key, event.target.value)}
                placeholder={
                  field.source === "manual"
                    ? "需手工填写，AI 不会自动填入"
                    : "AI 未识别时可手工补充"
                }
                aria-label={field.label}
              />
            )
          ) : (
            <span
              className={cn(
                "min-w-0 flex-1 pt-1 text-[13px] leading-5",
                displayValue ? "text-ink" : "text-ink-faint",
              )}
              aria-label={field.label}
            >
              {displayValue ?? (pending ? "待补充" : "—")}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {layout === "single" ? (
        <section className="overflow-hidden rounded-md border border-line">
          <div className="flex h-9 items-center justify-between border-b border-line bg-surface px-3">
            <span className="text-[13px] font-medium text-ink">
              解析字段 · 已识别 {confirmedFields.length} /{" "}
              {PARSE_FIELD_LABELS.length} 项
            </span>
            <span className="text-[11px] text-ink-muted">
              {editing
                ? "可直接修改或补充"
                : pendingFields.length > 0
                  ? `待补充 ${pendingFields.length} 项`
                  : "已识别完整"}
            </span>
          </div>
          <div className="divide-y divide-line">
            {PARSE_FIELD_LABELS.map((field) =>
              renderField(field, isPending(field.key)),
            )}
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="overflow-hidden rounded-md border border-line">
            <div className="flex h-9 items-center justify-between border-b border-line bg-status-ok/5 px-3">
              <span className="text-[13px] font-medium text-status-ok">
                已确定字段 · {confirmedFields.length} 项
              </span>
              <span className="text-[11px] text-ink-muted">
                {editing ? "编辑中" : "只读"}
              </span>
            </div>
            {confirmedFields.length > 0 ? (
              <div className="divide-y divide-line">
                {confirmedFields.map((field) => renderField(field, false))}
              </div>
            ) : (
              <p className="px-3 py-6 text-center text-[13px] text-ink-faint">
                暂无已确定的字段
              </p>
            )}
          </section>

          <section className="overflow-hidden rounded-md border border-line">
            <div className="flex h-9 items-center justify-between border-b border-line bg-status-danger/5 px-3">
              <span className="text-[13px] font-medium text-status-danger">
                缺失 / 待补充 · {pendingFields.length} 项
              </span>
              <span className="text-[11px] text-ink-muted">
                {editing ? "可在下方手工补充" : "点击「手工更正」后可补充"}
              </span>
            </div>
            {pendingFields.length > 0 ? (
              <div className="divide-y divide-line">
                {pendingFields.map((field) => renderField(field, true))}
              </div>
            ) : (
              <div className="px-3 py-6 text-center">
                <p className="text-[13px] font-medium text-status-ok">
                  关键字段已识别完整
                </p>
                <p className="mt-1 text-[12px] text-ink-faint">
                  可直接立项并询价
                </p>
              </div>
            )}
          </section>
        </div>
      )}

      <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
        <span className="text-[11px] leading-4 text-ink-faint">
          {formatDateTime(parsedAt)} · {parseModel}
        </span>
        {editing ? (
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setDraft(initial);
                setEditing(false);
              }}
              disabled={saving}
            >
              取消
            </Button>
            <Button size="sm" onClick={handleSave} disabled={saving}>
              {saving ? "保存中…" : "保存"}
            </Button>
          </div>
        ) : (
          <Button variant="secondary" size="sm" onClick={startEdit}>
            手工更正
          </Button>
        )}
      </div>
    </>
  );
}
