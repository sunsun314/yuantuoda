import { cn } from "@/components/cn";

type Kind = "stage" | "quote" | "supplier" | "history" | "user" | "crawl";

type Tone = "gray" | "blue" | "orange" | "green" | "red";

const TONE_CLASS: Record<Tone, string> = {
  gray: "bg-ink-faint/10 text-ink-muted",
  blue: "bg-brand-soft text-brand",
  orange: "bg-status-warn/10 text-status-warn",
  green: "bg-status-ok/10 text-status-ok",
  red: "bg-status-danger/10 text-status-danger",
};

const STAGE: Record<string, { label: string; tone: Tone }> = {
  NEW: { label: "立项", tone: "gray" },
  SHORTLISTED: { label: "供应商匹配", tone: "blue" },
  SOURCING: { label: "询价", tone: "blue" },
  QUOTED: { label: "待定商", tone: "blue" },
  SUPPLIER_SELECTED: { label: "定商", tone: "blue" },
  VERIFIED: { label: "核实", tone: "orange" },
  PRICED: { label: "投递", tone: "blue" },
  DOC_READY: { label: "投递", tone: "green" },
  SUBMITTED: { label: "完成", tone: "green" },
  WON: { label: "中标", tone: "green" },
  LOST: { label: "未中标", tone: "red" },
  ABANDONED: { label: "已放弃", tone: "gray" },
  FAILED: { label: "流标", tone: "red" },
  REVIEWED: { label: "已反馈", tone: "green" },
  UNREVIEWED: { label: "未反馈", tone: "orange" },
};

const QUOTE: Record<string, { label: string; tone: Tone }> = {
  DRAFT: { label: "待录入", tone: "gray" },
  RECEIVED: { label: "已收到", tone: "blue" },
  NORMALIZED: { label: "已归一", tone: "green" },
  INVALID: { label: "无效", tone: "red" },
  SELECTED: { label: "已选定", tone: "green" },
};

/** 供应商档案状态：正常绿 / 拉黑红 / 停用灰 */
const SUPPLIER: Record<string, { label: string; tone: Tone }> = {
  ACTIVE: { label: "正常", tone: "green" },
  BLACKLISTED: { label: "拉黑", tone: "red" },
  INACTIVE: { label: "停用", tone: "gray" },
};

/** 用户状态 */
const USER: Record<string, { label: string; tone: Tone }> = {
  ACTIVE: { label: "启用", tone: "green" },
  DISABLED: { label: "停用", tone: "gray" },
};

/** 爬虫运行状态 */
const CRAWL: Record<string, { label: string; tone: Tone }> = {
  RUNNING: { label: "运行中", tone: "blue" },
  SUCCESS: { label: "成功", tone: "green" },
  PARTIAL: { label: "部分成功", tone: "orange" },
  FAILED: { label: "失败", tone: "red" },
  STOPPED: { label: "已停止", tone: "gray" },
  NEED_MANUAL_LOGIN: { label: "需人工登录", tone: "orange" },
};

/** AI成交反馈状态 */
const HISTORY: Record<string, { label: string; tone: Tone }> = {
  SUBMITTED: { label: "已投标", tone: "green" },
  WON: { label: "中标", tone: "green" },
  LOST: { label: "未中标", tone: "red" },
  EXPIRED: { label: "已过期", tone: "orange" },
  ABANDONED: { label: "已作废", tone: "gray" },
  FAILED: { label: "流标", tone: "red" },
  REVIEWED: { label: "已反馈", tone: "green" },
  UNREVIEWED: { label: "未反馈", tone: "orange" },
};

const DICTIONARY: Record<Kind, Record<string, { label: string; tone: Tone }>> = {
  stage: STAGE,
  quote: QUOTE,
  supplier: SUPPLIER,
  history: HISTORY,
  user: USER,
  crawl: CRAWL,
};

export function StatusTag({
  kind,
  value,
  className,
}: {
  kind: Kind;
  value: string;
  className?: string;
}) {
  const entry = DICTIONARY[kind][value] ?? { label: value || "未知", tone: "gray" as Tone };

  return (
    <span
      className={cn(
        "inline-flex h-7 items-center rounded-md px-2 text-[13px] font-medium leading-none",
        TONE_CLASS[entry.tone],
        className,
      )}
    >
      <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-current" />
      {entry.label}
    </span>
  );
}
