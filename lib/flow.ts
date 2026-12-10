import type { Stage } from "./types";

/**
 * 状态流转与门禁（纯函数，前后端共用）。
 * 规则来源：docs/demo-contracts.md 第 6 节 + flow-guard skill。
 * 这里不依赖 Prisma，前端可以直接 import 用于按钮禁用与 Tooltip 文案。
 */

export const STAGES: Stage[] = [
  "NEW",
  "SHORTLISTED",
  "SOURCING",
  "QUOTED",
  "SUPPLIER_SELECTED",
  "VERIFIED",
  "PRICED",
  "DOC_READY",
  "SUBMITTED",
  "WON",
  "LOST",
  "ABANDONED",
  "FAILED",
];

/** 主流程允许的跳转；ABANDONED / FAILED 由契约的“任意阶段可转 + 必须填原因”单独处理。 */
const TRANSITIONS: Record<Stage, Stage[]> = {
  NEW: ["SHORTLISTED"],
  SHORTLISTED: ["SOURCING"],
  SOURCING: ["QUOTED"],
  QUOTED: ["SUPPLIER_SELECTED"],
  SUPPLIER_SELECTED: ["VERIFIED"],
  VERIFIED: ["PRICED"],
  PRICED: ["DOC_READY"],
  DOC_READY: ["SUBMITTED"],
  SUBMITTED: ["WON", "LOST"],
  WON: [],
  LOST: [],
  ABANDONED: [],
  FAILED: [],
};

/** 主流程阶段（不含终态），阶段条按这个顺序渲染。 */
export const MAIN_FLOW_STAGES: Stage[] = STAGES.slice(0, 10);

export const TERMINAL_STAGES: Stage[] = [
  "WON",
  "LOST",
  "ABANDONED",
  "FAILED",
];

export const STAGE_LABELS: Record<Stage, string> = {
  NEW: "新建",
  SHORTLISTED: "待询价",
  SOURCING: "询价中",
  QUOTED: "已报价",
  SUPPLIER_SELECTED: "已定商",
  VERIFIED: "已核实",
  PRICED: "已定价",
  DOC_READY: "文件就绪",
  SUBMITTED: "已投标",
  WON: "中标",
  LOST: "未中标",
  ABANDONED: "已放弃",
  FAILED: "流标",
};

// ------------------------------------------------------------
// 模块开放规则：未到达的步骤不展示入口，直接访问也显示锁定态
// ------------------------------------------------------------

export type OpportunityModule =
  | "overview"
  | "original"
  | "match"
  | "quotes"
  | "cost"
  | "documents";

export interface OpportunityWorkflowState {
  stage: Stage | string;
  /** 有效报价数：SOURCING 阶段收到 3 家后即可进入报价推荐 */
  validQuoteCount?: number;
}

export const OPPORTUNITY_MODULES: Array<{
  module: OpportunityModule;
  label: string;
  segment: string;
}> = [
  { module: "overview", label: "商机详情", segment: "" },
  { module: "original", label: "原始信息", segment: "/original" },
  { module: "match", label: "供应商匹配", segment: "/match" },
  { module: "quotes", label: "询价与报价", segment: "/quotes" },
  { module: "cost", label: "推荐与成本", segment: "/cost" },
  { module: "documents", label: "报价文件", segment: "/documents" },
];

/** 主流程阶段序号；ABANDONED / FAILED 不参与前进解锁。 */
const STAGE_RANK: Record<string, number> = {
  NEW: 0,
  SHORTLISTED: 1,
  SOURCING: 2,
  QUOTED: 3,
  SUPPLIER_SELECTED: 4,
  VERIFIED: 5,
  PRICED: 6,
  DOC_READY: 7,
  SUBMITTED: 8,
  WON: 9,
  LOST: 9,
  ABANDONED: -1,
  FAILED: -1,
};

/** 是否已开放某个模块。overview 永远可看；终态只允许查看商机详情。 */
export function isModuleUnlocked(
  module: OpportunityModule,
  state: OpportunityWorkflowState,
): boolean {
  if (module === "overview" || module === "original") return true;
  const stage = String(state.stage ?? "NEW") as Stage;
  if (stage === "ABANDONED" || stage === "FAILED") return false;
  if (stage === "WON" || stage === "LOST") return true;

  const rank = STAGE_RANK[stage] ?? 0;
  switch (module) {
    case "match":
      return rank >= 1; // SHORTLISTED
    case "quotes":
      return rank >= 2; // SOURCING
    case "cost":
      // 必须先在询价页点击「下一步：报价推荐」，阶段推进到 QUOTED 后才开放
      return rank >= 3;
    case "documents":
      return rank >= 6; // PRICED
    default:
      return false;
  }
}

/** 未开放时给用户看的中文原因。 */
export function moduleLockHint(
  module: OpportunityModule,
  state: OpportunityWorkflowState,
): string {
  const stage = String(state.stage ?? "NEW") as Stage;
  if (stage === "ABANDONED" || stage === "FAILED") {
    return "项目已结束，仅保留商机详情与操作日志可查看。";
  }
  switch (module) {
    case "match":
      return "立项审批通过后开放。";
    case "quotes":
      return "标记已发送询价后开放。";
    case "cost": {
      const count = state.validQuoteCount ?? 0;
      if (stage === "NEW" || stage === "SHORTLISTED") {
        return "先完成立项审批并标记已发送询价，收到至少 3 家有效报价后开放。";
      }
      if (stage === "SOURCING") {
        return count >= 3
          ? "有效报价已满足，请在询价页点击「下一步：报价推荐」进入。"
          : `还差 ${Math.max(3 - count, 0)} 家有效报价，收到 3 家后才能进入报价推荐。`;
      }
      return "完成询价并收到至少 3 家有效报价后开放。";
    }
    case "documents":
      return "最终核价审批通过、阶段推进为「已定价」后开放。";
    default:
      return "当前阶段暂未开放。";
  }
}

/** 当前真正该操作的模块（用于锁定页的“去当前步骤”和主按钮）。 */
export function currentWorkflowStep(
  id: string,
  state: OpportunityWorkflowState,
): { module: OpportunityModule; label: string; href: string } {
  const stage = String(state.stage ?? "NEW") as Stage;
  const base = `/opportunities/${id}`;
  const quotes = { module: "quotes" as const, label: "询价与报价", href: `${base}/quotes` };
  const match = { module: "match" as const, label: "供应商匹配", href: `${base}/match` };
  const cost = { module: "cost" as const, label: "推荐与成本", href: `${base}/cost` };
  const documents = { module: "documents" as const, label: "报价文件", href: `${base}/documents` };
  const overview = { module: "overview" as const, label: "商机详情", href: base };

  if (stage === "NEW") return overview;
  if (stage === "SHORTLISTED") return match;
  if (stage === "SOURCING") {
    return isModuleUnlocked("cost", state) ? cost : quotes;
  }
  if (["QUOTED", "SUPPLIER_SELECTED", "VERIFIED"].includes(stage)) return cost;
  if (["PRICED", "DOC_READY", "SUBMITTED", "WON", "LOST"].includes(stage)) {
    return documents;
  }
  return overview;
}

/** 由 URL 反推当前模块，供布局统一拦截直接访问。 */
export function moduleFromPath(
  id: string,
  pathname: string,
): OpportunityModule | null {
  const base = `/opportunities/${id}`;
  if (pathname !== base && !pathname.startsWith(`${base}/`)) return null;
  const rest = pathname.slice(base.length);
  if (!rest || rest === "/") return "overview";
  if (rest.startsWith("/original")) return "original";
  if (rest.startsWith("/match")) return "match";
  if (rest.startsWith("/quotes")) return "quotes";
  if (rest.startsWith("/cost")) return "cost";
  if (rest.startsWith("/documents")) return "documents";
  return null;
}

export function moduleLabel(module: OpportunityModule): string {
  return OPPORTUNITY_MODULES.find((item) => item.module === module)?.label ?? module;
}

export function isTerminal(stage: Stage): boolean {
  return TERMINAL_STAGES.includes(stage);
}

export function stageLabel(stage: Stage | string | null | undefined): string {
  if (!stage) return "-";
  return STAGE_LABELS[stage as Stage] ?? String(stage);
}

export interface TransitionContext {
  /** 转 ABANDONED / FAILED 时必填的原因 */
  reason?: string | null;
}

/**
 * 是否允许从 from 到 to。
 * - 主流程只看转移表；
 * - 任意非终态阶段可转 ABANDONED / FAILED，但必须带原因（契约第 6 节）。
 */
export function canTransition(
  from: Stage,
  to: Stage,
  ctx: TransitionContext = {},
): boolean {
  if (from === to) return false;
  if (isTerminal(from)) return false;
  if (to === "ABANDONED" || to === "FAILED") {
    return Boolean(ctx.reason && ctx.reason.trim().length > 0);
  }
  return TRANSITIONS[from]?.includes(to) ?? false;
}

/** 给定阶段可以走的下一步（用于画按钮）。 */
export function nextStages(from: Stage): Stage[] {
  const manual: Stage[] = isTerminal(from) ? [] : ["ABANDONED", "FAILED"];
  return [...(TRANSITIONS[from] ?? []), ...manual];
}

export interface GateContext {
  /** SOURCING → QUOTED：已发出询价的供应商数 */
  inquiryCount?: number;
  /** QUOTED → SUPPLIER_SELECTED：有效报价条数（RECEIVED / NORMALIZED） */
  validQuoteCount?: number;
  /** SUPPLIER_SELECTED → VERIFIED：一致性核对未通过项数 */
  verificationPending?: number;
  /** VERIFIED → PRICED：成本卡是否已签署 */
  costSigned?: boolean;
  /** VERIFIED → PRICED：投标负责人最终核价是否已通过 */
  priceApproved?: boolean;
  /** PRICED → DOC_READY：报价文件是否已生成 */
  documentGenerated?: boolean;
  /** DOC_READY → SUBMITTED：合规自检未通过项数 */
  complianceFailed?: number;
}

export type GateResult =
  | { ok: true }
  | { ok: false; code: "GATE_BLOCKED"; error: string };

/** 有效报价门槛（契约：QUOTED → SUPPLIER_SELECTED 需 ≥ 3 条） */
export const MIN_VALID_QUOTES = 3;

/**
 * 进入 to 阶段前的门禁检查。
 * 不满足时返回中文缺项，供 Action 原样返回给前端做 Tooltip。
 */
export function assertGate(
  _opp: { stage: Stage | string },
  to: Stage,
  ctx: GateContext = {},
): GateResult {
  switch (to) {
    case "QUOTED": {
      const count = ctx.inquiryCount ?? 0;
      if (count < 1) {
        return { ok: false, code: "GATE_BLOCKED", error: "还没有发出询价" };
      }
      return { ok: true };
    }
    case "SUPPLIER_SELECTED": {
      const count = ctx.validQuoteCount ?? 0;
      if (count < MIN_VALID_QUOTES) {
        return {
          ok: false,
          code: "GATE_BLOCKED",
          error: `还差 ${MIN_VALID_QUOTES - count} 家有效报价`,
        };
      }
      return { ok: true };
    }
    case "VERIFIED": {
      const pending = ctx.verificationPending ?? 0;
      if (pending > 0) {
        return {
          ok: false,
          code: "GATE_BLOCKED",
          error: `还有 ${pending} 项未核对`,
        };
      }
      return { ok: true };
    }
    case "PRICED": {
      if (!ctx.costSigned) {
        return { ok: false, code: "GATE_BLOCKED", error: "成本卡未签署" };
      }
      if (!ctx.priceApproved) {
        return {
          ok: false,
          code: "GATE_BLOCKED",
          error: "最终核价未审批通过",
        };
      }
      return { ok: true };
    }
    case "DOC_READY": {
      if (!ctx.documentGenerated) {
        return { ok: false, code: "GATE_BLOCKED", error: "报价文件未生成" };
      }
      return { ok: true };
    }
    case "SUBMITTED": {
      const failed = ctx.complianceFailed ?? 0;
      if (failed > 0) {
        return {
          ok: false,
          code: "GATE_BLOCKED",
          error: `还有 ${failed} 项自检未通过`,
        };
      }
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}

/** 进入某阶段后的下一次跟进时间（Demo 用固定节奏，正式版按工作日规则）。 */
export function nextDueFor(stage: Stage, from: Date = new Date()): Date | null {
  const days: Partial<Record<Stage, number>> = {
    NEW: 5,
    SHORTLISTED: 3,
    SOURCING: 2,
    QUOTED: 1,
    SUPPLIER_SELECTED: 2,
    VERIFIED: 1,
    PRICED: 1,
    DOC_READY: 1,
    SUBMITTED: 7,
  };
  const offset = days[stage];
  if (offset === undefined) return null;
  return new Date(from.getTime() + offset * 86_400_000);
}

/** 有效报价判定：状态为 RECEIVED 或 NORMALIZED。 */
export function isEffectiveQuote(status: string): boolean {
  return status === "RECEIVED" || status === "NORMALIZED";
}
