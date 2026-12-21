/** AI 标讯展示用字典：字段标签与分类文案。 */
import type { Classification } from "@/components/app-types";
import type { ParsedFields } from "@/lib/types";

export type ParseFieldKind = "text" | "textarea" | "select";

export interface ParseFieldOption {
  value: string;
  label: string;
}

export interface ParseFieldDef {
  key: string;
  label: string;
  /** ai：可由文档解析填写；manual：只允许人工填写 */
  source: "ai" | "manual";
  kind?: ParseFieldKind;
  options?: ParseFieldOption[];
}

export const COMPLETION_ACCEPTANCE_OPTIONS: ParseFieldOption[] = [
  { value: "", label: "未识别" },
  { value: "true", label: "是" },
  { value: "false", label: "否" },
];

export const BID_VALIDITY_OPTIONS: ParseFieldOption[] = [
  { value: "", label: "未识别" },
  { value: "true", label: "有效" },
  { value: "false", label: "无效" },
];

export const PARSE_FIELD_LABELS: ParseFieldDef[] = [
  { key: "bidDeadline", label: "投标截止时间", source: "ai" },
  {
    key: "bidValidity",
    label: "投标有效性",
    source: "ai",
    kind: "select",
    options: BID_VALIDITY_OPTIONS,
  },
  { key: "projectName", label: "项目名称", source: "ai" },
  { key: "projectLocation", label: "项目地点", source: "ai" },
  { key: "contactName", label: "项目联系人", source: "ai" },
  { key: "contactPhone", label: "项目联系电话", source: "ai" },
  { key: "batch", label: "供货批次", source: "manual" },
  { key: "shippingCycle", label: "供货周期", source: "ai" },
  { key: "payment", label: "付款方式", source: "ai" },
  { key: "paymentCycle", label: "付款周期", source: "ai" },
  { key: "gracePeriod", label: "宽限期", source: "ai" },
  {
    key: "completionAcceptanceMentioned",
    label: "是否提及竣工验收",
    source: "ai",
    kind: "select",
    options: COMPLETION_ACCEPTANCE_OPTIONS,
  },
  { key: "specialNotes", label: "特殊情况", source: "manual", kind: "textarea" },
];

export const AI_PARSE_FIELD_LABELS = PARSE_FIELD_LABELS.filter(
  (field) => field.source === "ai",
).map((field) => field.label);

export const MANUAL_PARSE_FIELD_KEYS = PARSE_FIELD_LABELS.filter(
  (field) => field.source === "manual",
).map((field) => field.key);

export function fieldLabel(key: string): string {
  return PARSE_FIELD_LABELS.find((field) => field.key === key)?.label ?? key;
}

export function readParsedField(
  fields: Record<string, string> | undefined,
  key: string,
): string {
  if (!fields) return "";
  return fields[key] ?? "";
}

export function formatParsedFieldValue(
  key: string,
  value: string | null | undefined,
): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (key === "depositAmount") {
    const amount = Number(value);
    return Number.isFinite(amount)
      ? `${amount.toLocaleString("zh-CN")} 元`
      : value;
  }
  if (key === "completionAcceptanceMentioned") {
    if (value === "true") return "是";
    if (value === "false") return "否";
  }
  if (key === "bidValidity") {
    if (value === "true") return "有效";
    if (value === "false") return "无效";
  }
  return value;
}

export function serializeParsedFields(
  formFields: Record<string, string>,
): Partial<ParsedFields> {
  const next: Record<string, string | number | boolean | null> = {};
  for (const field of PARSE_FIELD_LABELS) {
    const raw = readParsedField(formFields, field.key).trim();
    if (!raw) {
      next[field.key] = null;
      continue;
    }
    if (field.key === "depositAmount") {
      const amount = Number(raw.replace(/,/g, ""));
      next.depositAmount = Number.isFinite(amount) ? amount : raw;
      continue;
    }
    if (
      field.key === "completionAcceptanceMentioned" ||
      field.key === "bidValidity"
    ) {
      next[field.key] = raw === "true" ? true : raw === "false" ? false : null;
      continue;
    }
    next[field.key] = raw;
  }
  return next as Partial<ParsedFields>;
}

export function missingFromParsedFields(
  formFields: Record<string, string>,
): string[] {
  return PARSE_FIELD_LABELS.filter(
    (field) => field.source === "ai" && !readParsedField(formFields, field.key).trim(),
  ).map((field) => field.label);
}

export const CLASSIFICATION_LABELS: Record<Classification, string> = {
  SIMPLE: "简单",
  COMPLEX: "复杂",
  UNKNOWN: "未识别",
};
