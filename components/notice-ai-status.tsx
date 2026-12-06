import { cn } from "@/components/cn";
import type { Classification } from "@/components/mocks/types";

const CLASSIFICATION_META: Record<
  Classification,
  { label: string; className: string }
> = {
  SIMPLE: { label: "简单", className: "bg-status-ok/10 text-status-ok" },
  COMPLEX: { label: "复杂", className: "bg-status-warn/10 text-status-warn" },
  UNKNOWN: { label: "未知", className: "bg-surface text-ink-muted" },
};

const BADGE_CLASS =
  "inline-flex h-5 items-center whitespace-nowrap rounded px-1.5 text-[10px] font-medium";

export type NoticeAiStatusFieldKey =
  | "screening"
  | "classification"
  | "completeness";

/**
 * AI 标讯的三个状态：
 * - AI 筛选：分类不是未知且置信度 >= 0.7 视为通过；
 * - AI 分类：取解析结果；
 * - 数据完备：有附件且置信度 >= 0.7。
 * 数据来源后续可替换为真实筛选/完备度结果。
 */
export function getNoticeAiStatus(
  classification?: Classification | null,
  confidence?: number | null,
  hasFiles?: boolean,
  aiScreening?: "PASSED" | "FAILED",
) {
  const cls = classification ?? "UNKNOWN";
  const meta = CLASSIFICATION_META[cls];
  const passed = aiScreening
    ? aiScreening === "PASSED"
    : cls !== "UNKNOWN" && (confidence ?? 0) >= 0.7;
  const complete = Boolean(hasFiles) && (confidence ?? 0) >= 0.7;

  return {
    screening: {
      label: passed ? "通过" : "未通过",
      className: passed
        ? "bg-status-ok/10 text-status-ok"
        : "bg-status-danger/10 text-status-danger",
    },
    classification: {
      label: meta.label,
      className: meta.className,
    },
    completeness: {
      label: complete ? "完备" : "待补充",
      className: complete
        ? "bg-status-ok/10 text-status-ok"
        : "bg-status-warn/10 text-status-warn",
    },
  } as const;
}

export function NoticeAiStatusField({
  field,
  classification,
  confidence,
  hasFiles,
  aiScreening,
}: {
  field: NoticeAiStatusFieldKey;
  classification?: Classification | null;
  confidence?: number | null;
  hasFiles?: boolean;
  aiScreening?: "PASSED" | "FAILED";
}) {
  const status = getNoticeAiStatus(
    classification,
    confidence,
    hasFiles,
    aiScreening,
  );
  const item = status[field];
  return <span className={cn(BADGE_CLASS, item.className)}>{item.label}</span>;
}

/** 详情页用：三个状态平铺成一行。 */
export function NoticeAiStatusBadges({
  classification,
  confidence,
  hasFiles,
  aiScreening,
}: {
  classification?: Classification | null;
  confidence?: number | null;
  hasFiles?: boolean;
  aiScreening?: "PASSED" | "FAILED";
}) {
  const status = getNoticeAiStatus(
    classification,
    confidence,
    hasFiles,
    aiScreening,
  );
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className={cn(BADGE_CLASS, status.screening.className)}>
        筛选{status.screening.label}
      </span>
      <span className={cn(BADGE_CLASS, status.classification.className)}>
        分类 {status.classification.label}
      </span>
      <span className={cn(BADGE_CLASS, status.completeness.className)}>
        数据{status.completeness.label}
      </span>
    </div>
  );
}
