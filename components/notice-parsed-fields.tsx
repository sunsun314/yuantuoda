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
  fieldSources,
  parsedAt,
  parseModel,
}: {
  noticeId: string;
  fields: Record<string, string>;
  missing: string[];
  fieldSources?: Record<string, string>;
  parsedAt?: string;
  parseModel?: string;
}) {
  const router = useRouter();
  const { show } = useToast();
  const initial = useMemo(() => {
    const next: Record<string, string> = { ...fields };
    if (!next.batch && next.shippingBatch) next.batch = next.shippingBatch;
    return next;
  }, [fields]);
  const [draft, setDraft] = useState<Record<string, string>>(initial);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(initial);
  }, [initial, editing]);

  const visibleMissing = missing.filter((item) =>
    PARSE_FIELD_LABELS.some((field) => field.label === item && field.source === "ai"),
  );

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

  return (
    <>
      {visibleMissing.length > 0 ? (
        <div className="rounded-md border border-status-danger/20 bg-status-danger/5 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-status-danger">
              缺失项 · {visibleMissing.length} 项
            </span>
            <span className="text-[11px] text-status-danger/80">
              {editing ? "可在下方手工补充" : "点击「手工更正」后可补充"}
            </span>
          </div>
          <ul className="mt-1.5 space-y-1">
            {visibleMissing.map((item) => (
              <li key={item} className="flex items-center gap-1.5 text-[12px] text-status-danger">
                <span className="h-1 w-1 rounded-full bg-status-danger" />
                {item}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="rounded-md border border-status-ok/20 bg-status-ok/5 px-3 py-2 text-[12px] text-status-ok">
          关键字段已识别完整，可直接立项并询价
        </div>
      )}

      <div className="overflow-hidden rounded-md border border-line">
        <div className="flex h-8 items-center justify-between bg-surface/70 px-3 text-[11px] text-ink-muted">
          <span>字段</span>
          <span>{editing ? "编辑中" : "只读"}</span>
        </div>
        <div className="divide-y divide-line">
          {PARSE_FIELD_LABELS.map((field) => {
            const value = readParsedField(draft, field.key);
            const displayValue = formatParsedFieldValue(field.key, value);
            const excerpt = fieldSources?.[field.key];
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
                      <span className="mt-0.5 block text-[10px] text-ink-faint">手工填写</span>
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
                      {displayValue ?? "—"}
                    </span>
                  )}
                </div>
                {excerpt ? (
                  <p
                    className="mt-0.5 truncate pl-[116px] text-[11px] leading-4 text-ink-faint"
                    title={excerpt}
                  >
                    {excerpt}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-line pt-3">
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
