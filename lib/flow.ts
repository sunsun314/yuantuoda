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
  SOURCING: ["SUPPLIER_SELECTED"],
  // QUOTED 为历史兼容阶段，已合并到定商（SUPPLIER_SELECTED）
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
export const MAIN_FLOW_STAGES: Stage[] = STAGES.slice(0, 8);

export const TERMINAL_STAGES: Stage[] = [
  "WON",
  "LOST",
  "ABANDONED",
  "FAILED",
];

export const STAGE_LABELS: Record<Stage, string> = {
  NEW: "立项",
  SHORTLISTED: "供应商匹配",
  SOURCING: "询价",
  // QUOTED 为历史兼容阶段，展示上并入定商
  QUOTED: "定商",
  SUPPLIER_SELECTED: "定商",
  VERIFIED: "核实",
  PRICED: "投递",
  DOC_READY: "投递",
  SUBMITTED: "完成",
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
  | "selection"
  | "cost"
  | "documents";

export interface OpportunityWorkflowState {
  stage: Stage | string;
  /** 有效报价数：SOURCING 阶段收到 1 家后即可进入报价推荐 */
  validQuoteCount?: number;
  /** 是否已采用报价/供应商组合（用于区分定商阶段是否已选商） */
  hasSelection?: boolean;
}

export const OPPORTUNITY_MODULES: Array<{
  module: OpportunityModule;
  label: string;
  segment: string;
}> = [
  // 商机详情已合并原「原始信息」内容，保留一个入口用于随时切回查看
  { module: "overview", label: "立项", segment: "" },
  { module: "match", label: "供应商匹配", segment: "/match" },
  { module: "quotes", label: "询价", segment: "/quotes" },
  { module: "selection", label: "定商", segment: "/selection" },
  { module: "cost", label: "核实", segment: "/cost" },
  { module: "documents", label: "投递", segment: "/documents" },
];

/** 主流程阶段序号；ABANDONED / FAILED 不参与前进解锁。 */
const STAGE_RANK: Record<string, number> = {
  NEW: 0,
  SHORTLISTED: 1,
  SOURCING: 2,
  // QUOTED 历史兼容，与 SUPPLIER_SELECTED 合并为定商
  QUOTED: 4,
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
    case "selection":
      // 询价完成进入定商后开放定商页，用于查看推荐并采用报价/组合
      return rank >= 4; // SUPPLIER_SELECTED
    case "cost":
      // 定商完成（已采用报价/组合）后开放，用于核价与投标负责人审批
      return rank >= 4 && state.hasSelection !== false;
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
    return "项目已结束，仅保留立项与操作日志可查看。";
  }
  switch (module) {
    case "match":
      return "立项审批通过后开放。";
    case "quotes":
      return "标记已发送询价后开放。";
    case "selection":
      return "完成询价进入定商后开放，用于采用报价或供应商组合。";
    case "cost":
      return "定商完成后开放。先在定商页选择供应商组合，再提交审批进入核实。";
    case "documents":
      return "核实通过、进入投递后开放。";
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
  const quotes = { module: "quotes" as const, label: "询价", href: `${base}/quotes` };
  const match = { module: "match" as const, label: "供应商匹配", href: `${base}/match` };
  const selection = { module: "selection" as const, label: "定商", href: `${base}/selection` };
  const cost = { module: "cost" as const, label: "核实", href: `${base}/cost` };
  const documents = { module: "documents" as const, label: "投递", href: `${base}/documents` };
  const overview = { module: "overview" as const, label: "立项", href: base };

  if (stage === "NEW") return overview;
  if (stage === "SHORTLISTED") return match;
  if (stage === "SOURCING") return quotes;
  if (stage === "QUOTED") return selection;
  if (stage === "SUPPLIER_SELECTED") {
    return state.hasSelection === false ? selection : cost;
  }
  if (stage === "VERIFIED") return cost;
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
  if (rest.startsWith("/selection")) return "selection";
  if (rest.startsWith("/cost")) return "cost";
  if (rest.startsWith("/documents")) return "documents";
  return null;
}

export function moduleLabel(module: OpportunityModule): string {
  if (module === "overview") return "立项";
  if (module === "original") return "原始信息";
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
  /** SOURCING → 定商（历史 QUOTED）：已发出询价的供应商数 */
  inquiryCount?: number;
  /** 进入定商：有效报价条数（RECEIVED / NORMALIZED） */
  validQuoteCount?: number;
  /** SUPPLIER_SELECTED → VERIFIED：一致性核对未通过项数 */
  verificationPending?: number;
  /** VERIFIED → PRICED：最终确认卡是否已签署 */
  costSigned?: boolean;
  /** VERIFIED → PRICED：投标负责人最终核价是否已通过 */
  priceApproved?: boolean;
  /** PRICED → DOC_READY：报价文件是否已生成 */
  documentGenerated?: boolean;
}

export type GateResult =
  | { ok: true }
  | { ok: false; code: "GATE_BLOCKED"; error: string };

/** 有效报价门槛（完成询价进入定商需 ≥ 1 条） */
export const MIN_VALID_QUOTES = 1;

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
      // 历史兼容：旧流程进入该中间阶段时校验已发出询价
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
        return { ok: false, code: "GATE_BLOCKED", error: "最终确认卡未签署" };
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
    case "SUBMITTED":
      return { ok: true };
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
