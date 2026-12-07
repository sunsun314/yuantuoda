/** AI 标讯展示用字典：字段标签与分类文案。 */
import type { Classification } from "@/components/app-types";

export const PARSE_FIELD_LABELS: Array<{ key: string; label: string }> = [
  { key: "projectLocation", label: "项目地点" },
  { key: "product", label: "采购品类" },
  { key: "specification", label: "规格要求" },
  { key: "unit", label: "计量单位" },
  { key: "quantity", label: "数量" },
  { key: "batch", label: "供货批次" },
  { key: "delivery", label: "交付时间" },
  { key: "acceptance", label: "验收方式" },
  { key: "payment", label: "付款方式" },
];

export function fieldLabel(key: string): string {
  return PARSE_FIELD_LABELS.find((field) => field.key === key)?.label ?? key;
}

export const CLASSIFICATION_LABELS: Record<Classification, string> = {
  SIMPLE: "简单",
  COMPLEX: "复杂",
  UNKNOWN: "未识别",
};
