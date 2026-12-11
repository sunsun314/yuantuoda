/** AI 标讯展示用字典：字段标签与分类文案。 */
import type { Classification } from "@/components/app-types";

export const PARSE_FIELD_LABELS: Array<{ key: string; label: string }> = [
  { key: "bidDeadline", label: "投标截止时间" },
  { key: "projectLocation", label: "项目地点" },
  { key: "product", label: "采购品类" },
  { key: "specification", label: "规格要求" },
  { key: "unit", label: "计量单位" },
  { key: "quantity", label: "数量" },
  { key: "batch", label: "供货批次" },
  { key: "shippingBatch", label: "运输批次" },
  { key: "shippingCycle", label: "运输周期" },
  { key: "delivery", label: "交付时间" },
  { key: "acceptance", label: "验收方式" },
  { key: "payment", label: "付款方式" },
  { key: "paymentCycle", label: "付款周期" },
  { key: "contactName", label: "项目联系人" },
  { key: "contactPhone", label: "联系电话" },
  { key: "depositAmount", label: "保证金金额" },
];

export function fieldLabel(key: string): string {
  return PARSE_FIELD_LABELS.find((field) => field.key === key)?.label ?? key;
}

export const CLASSIFICATION_LABELS: Record<Classification, string> = {
  SIMPLE: "简单",
  COMPLEX: "复杂",
  UNKNOWN: "未识别",
};
