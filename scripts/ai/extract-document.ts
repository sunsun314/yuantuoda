import { normalizeRequirements } from "../../lib/mappers";
import type { Classification, ParsedFields, ParsedNotice } from "../../lib/types";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringOrNull(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function numberOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function booleanOrNull(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "是", "需要", "有", "要求"].includes(normalized)) return true;
    if (["false", "0", "否", "不需要", "无", "不要求"].includes(normalized)) {
      return false;
    }
  }
  return null;
}

const CLASSIFICATIONS: Classification[] = ["SIMPLE", "COMPLEX", "UNKNOWN"];
const FIELD_LABELS = [
  "投标截止时间",
  "项目地点",
  "采购品类",
  "规格要求",
  "计量单位",
  "数量",
  "供货批次",
  "运输批次",
  "运输周期",
  "交付时间",
  "验收方式",
  "付款方式",
  "付款周期",
  "项目联系人",
  "联系电话",
];

export function parseExtraction(value: unknown): ParsedNotice {
  const root = asRecord(value);
  const rawFields = asRecord(root.fields);

  const fields: ParsedFields = {
    bidDeadline: stringOrNull(rawFields.bidDeadline),
    projectLocation: stringOrNull(rawFields.projectLocation),
    product: stringOrNull(rawFields.product),
    specification: stringOrNull(rawFields.specification),
    unit: stringOrNull(rawFields.unit),
    quantity: numberOf(rawFields.quantity),
    batch: stringOrNull(rawFields.batch),
    shippingBatch: stringOrNull(rawFields.shippingBatch),
    shippingCycle: stringOrNull(rawFields.shippingCycle),
    delivery: stringOrNull(rawFields.delivery),
    acceptance: stringOrNull(rawFields.acceptance),
    payment: stringOrNull(rawFields.payment),
    paymentCycle: stringOrNull(rawFields.paymentCycle),
    contactName: stringOrNull(rawFields.contactName),
    contactPhone: stringOrNull(rawFields.contactPhone),
    depositMentioned: booleanOrNull(rawFields.depositMentioned),
    depositAmount: numberOf(rawFields.depositAmount),
    depositRequired: booleanOrNull(rawFields.depositRequired),
    caMentioned: booleanOrNull(rawFields.caMentioned),
    caRequired: booleanOrNull(rawFields.caRequired),
  };

  const missingRaw = Array.isArray(root.missing) ? root.missing : [];
  const missing = Array.from(
    new Set(
      missingRaw
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter((item) => FIELD_LABELS.includes(item)),
    ),
  );

  const rawRequirements = Array.isArray(root.requirements)
    ? root.requirements.slice(0, 100).map((item) => {
        const row = asRecord(item);
        return {
          ...row,
          qty: row.qty ?? row.quantity,
        };
      })
    : [];
  const requirements = normalizeRequirements(rawRequirements);

  const classification = CLASSIFICATIONS.includes(
    root.classification as Classification,
  )
    ? (root.classification as Classification)
    : "UNKNOWN";

  const confidenceRaw = numberOf(root.confidence) ?? 0.5;

  return {
    classification,
    classificationReason:
      stringOrNull(root.classificationReason) ?? "AI 未给出分类理由",
    confidence: Math.min(1, Math.max(0, confidenceRaw)),
    model: "deepseek",
    parsedAt: new Date().toISOString(),
    fields,
    missing,
    requirements,
  };
}
