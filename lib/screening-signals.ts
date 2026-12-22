/**
 * 标讯筛选结构化信号：保证金 / CA。
 *
 * 招标公告正文通常只有栏目和倒计时，真正的保证金、CA 要求往往写在附件里。
 * 这里从“已经提取出的招标文件文本”中做确定性识别，作为 AI 筛选的输入和兜底。
 */
import { noticeSourceName } from "./dictionaries";
import type { ParsedFields } from "./types";

export interface ScreeningSignals {
  depositMentioned: boolean;
  depositAmount: number | null;
  depositRequired: boolean | null;
  caMentioned: boolean;
  caRequired: boolean | null;
  depositEvidence: string | null;
  caEvidence: string | null;
}

export interface ScreeningRuleDecision {
  status: "PASSED" | "FAILED";
  reason: string;
}

const NON_DEPOSIT_CONTEXT =
  /标的额|预算|合同额|合同价|注册资金|注册资本|最高限价|控制价|报价|总价|概算|投资额/;

function compact(value: string): string {
  return value.replace(/\s+/g, " ");
}

function collapseRepeatedDigits(raw: string): string {
  // PDF 表格中同一数字常被叠印一次，例如 3500035000、6862636.526862636.52。
  for (let size = 1; size <= raw.length / 2; size += 1) {
    if (raw.length % size !== 0) continue;
    const part = raw.slice(0, size);
    if (part.repeat(raw.length / size) === raw) return part;
  }
  return raw;
}

function amountToYuan(raw: string, unit: string): number {
  const normalized = collapseRepeatedDigits(raw.replace(/[,，]/g, ""));
  const value = Number(normalized);
  if (!Number.isFinite(value)) return 0;
  return unit === "万元" || unit === "万" ? value * 10000 : value;
}

function evidenceAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 45);
  const end = Math.min(text.length, index + length + 95);
  return compact(text.slice(start, end));
}

function detectDeposit(text: string): {
  mentioned: boolean;
  amount: number | null;
  required: boolean | null;
  evidence: string | null;
} {
  const source = text || "";
  const mentioned = source.includes("保证金");
  if (!mentioned) {
    return { mentioned: false, amount: null, required: null, evidence: null };
  }

  const firstIndex = source.indexOf("保证金");
  const evidence = evidenceAround(source, firstIndex, 3);
  const compactText = compact(source);

  // 只有明确提及「投标保证金」时才可能视为需要缴纳；
  // 仅泛泛提及保证金但未明确为投标保证金的，按投标保证金 0 处理。
  const bidMatches = [...compactText.matchAll(/投标保证金/g)];
  if (bidMatches.length === 0) {
    return { mentioned: true, amount: 0, required: false, evidence };
  }

  // 明确无需缴纳 / 不收取 / 免缴 / 保证金为 0。
  const noDeposit =
    /(?:无需|不需(?:要)?|不收取|不收|免收|免缴|不要求|不缴纳|不提交|不设|无)[^。；]{0,20}?(?:缴纳|提交|交纳|递交|提供|收取)?[^。；]{0,12}?投标保证金/.test(
      compactText,
    ) ||
    /投标保证金[^。；]{0,35}?(?:(?:无需|不需(?:要)?|不收取|免收|免缴|不要求|不缴纳|不提交|不设)[^。；]{0,10}?(?:缴纳|提交|交纳|递交|提供|收取)?|[:：]?\s*(?:无|零|(?<![0-9])0(?:\.0+)?(?![0-9.]))\s*(?:元|万元)?)/.test(
      compactText,
    );
  if (noDeposit) {
    return { mentioned: true, amount: 0, required: false, evidence };
  }

  const candidates: Array<{
    value: number;
    index: number;
    preceding: string;
  }> = [];
  let sawZero = false;
  for (const keyword of bidMatches) {
    const start = keyword.index ?? 0;
    const end = Math.min(compactText.length, start + 240);
    const windowText = compactText.slice(start, end);
    const amountRe = /(?:人民币)?\s*([0-9][0-9,，]*(?:\.[0-9]+)?)\s*(万元|万|元)/g;
    let amount: RegExpExecArray | null;
    while ((amount = amountRe.exec(windowText))) {
      const absolute = start + amount.index;
      const preceding = compactText.slice(Math.max(0, absolute - 55), absolute);
      // 已经跨到下一句，通常不是同一个保证金条款。
      if (/[。；]/.test(compactText.slice(start, absolute)) && absolute - start > 90) {
        continue;
      }
      if (NON_DEPOSIT_CONTEXT.test(preceding)) continue;
      // 排除其他类型保证金的金额干扰。
      if (/履约保证金|质量保证金|平台保证金|农民工工资保证金|诚信保证金/.test(preceding)) {
        continue;
      }
      const value = amountToYuan(amount[1], amount[2]);
      if (value === 0) {
        sawZero = true;
        continue;
      }
      candidates.push({ value, index: absolute, preceding });
    }
  }

  const unique = candidates.filter(
    (candidate, index) =>
      candidate.value > 0 &&
      candidates.findIndex((item) => item.index === candidate.index) === index,
  );

  if (unique.length === 0) {
    // 明确金额为 0 视为无需缴纳；只有 depositRequired=true 但无金额时不视为需要保证金。
    return {
      mentioned: true,
      amount: sawZero ? 0 : null,
      required: sawZero ? false : null,
      evidence,
    };
  }

  let selected = unique[0];
  if (unique.length > 1 && /需缴纳\s*投标保证金/.test(compactText)) {
    selected = unique[unique.length - 1];
  } else {
    selected =
      unique.find((candidate) => /投标保证金|缴纳|提交|交纳/.test(candidate.preceding)) ??
      unique[0];
  }

  return {
    mentioned: true,
    amount: selected.value,
    required: selected.value > 0 ? true : null,
    evidence,
  };
}
function detectCa(text: string): {
  mentioned: boolean;
  required: boolean | null;
  evidence: string | null;
} {
  const caRe =
    /CA证书|CA锁|CA数字证书|\bCA\b|数字证书|电子签章|电子印章|UKey|USBKey/i;
  const match = caRe.exec(text);
  const mentioned = Boolean(match);
  if (!mentioned || !match) {
    return { mentioned: false, required: null, evidence: null };
  }

  const evidence = evidenceAround(text, match.index, match[0].length);
  const noCa =
    /(?:无需|不需|不需要|不要求|不办理|无需办理|无需使用|免办|不采用|不用)[^。；\n，,]{0,20}(?:CA|数字证书|电子签章|电子印章|UKey|USBKey)/i.test(
      text,
    ) ||
    /(?:CA|数字证书|电子签章|电子印章|UKey|USBKey)[^。；\n，,]{0,12}(?:无需|不需要|不要求|不办理|免办)/i.test(
      text,
    );
  if (noCa) {
    return { mentioned: true, required: false, evidence };
  }

  const required =
    /(?:需要|需|须|必须|应|要求|办理|申请|购买|使用|采用)[^。；\n]{0,20}(?:CA证书|CA锁|CA数字证书|\bCA\b|数字证书|电子签章|电子印章|UKey|USBKey)/i.test(
      text,
    ) ||
    /(?:CA证书|CA锁|CA数字证书|\bCA\b|数字证书|电子签章|电子印章|UKey|USBKey)[^。；\n]{0,12}(?:办理|购买|使用|申请|签章|加密|锁)/i.test(
      text,
    );

  return { mentioned: true, required: required ? true : null, evidence };
}

export function extractScreeningSignals(text: string): ScreeningSignals {
  const source = text || "";
  const deposit = detectDeposit(source);
  const ca = detectCa(source);
  return {
    depositMentioned: deposit.mentioned,
    depositAmount: deposit.amount,
    depositRequired: deposit.required,
    caMentioned: ca.mentioned,
    caRequired: ca.required,
    depositEvidence: deposit.evidence,
    caEvidence: ca.evidence,
  };
}

export function screeningSignalsToFields(
  signals: ScreeningSignals,
): Partial<ParsedFields> {
  return {
    depositMentioned: signals.depositMentioned,
    depositAmount: signals.depositAmount,
    depositRequired: signals.depositRequired,
    caMentioned: signals.caMentioned,
    caRequired: signals.caRequired,
  };
}

export function mergeScreeningSignals(
  fields: ParsedFields,
  signals: ScreeningSignals,
): ParsedFields {
  const depositAmount =
    signals.depositAmount ?? fields.depositAmount ?? null;
  // v7：只有明确金额 > 0 才认为需要缴纳；仅 depositRequired=true 但金额为空/0 归一化为 null/false。
  const explicitNoDeposit =
    signals.depositRequired === false ||
    fields.depositRequired === false ||
    depositAmount === 0;
  const depositRequired =
    depositAmount !== null && depositAmount > 0
      ? true
      : explicitNoDeposit
        ? false
        : null;
  return {
    ...fields,
    depositMentioned:
      signals.depositMentioned || fields.depositMentioned === true,
    depositAmount,
    depositRequired,
    caMentioned: signals.caMentioned || fields.caMentioned === true,
    caRequired: signals.caRequired ?? fields.caRequired ?? null,
  };
}

function formatAmount(value: number): string {
  return value.toLocaleString("zh-CN", {
    maximumFractionDigits: 2,
  });
}

/**
 * 按来源执行确定性筛选规则。
 * 返回 null 表示没有命中确定性规则，继续交给 AI 处理。
 */
export function screeningRuleDecision(
  source: string,
  signals: ScreeningSignals,
): ScreeningRuleDecision | null {
  const label = noticeSourceName(source);
  // v7：仅显式投标保证金金额 > 0 才判定为有保证金；depositRequired=true 但无金额不拦截。
  const depositPositive = (signals.depositAmount ?? 0) > 0;
  const amountText =
    signals.depositAmount && signals.depositAmount > 0
      ? `（${formatAmount(signals.depositAmount)} 元）`
      : "";

  if (source === "daqihui" || source === "crecgec") {
    if (depositPositive) {
      return {
        status: "FAILED",
        reason: `${label}：提及保证金且不为 0${amountText}`,
      };
    }
    return null;
  }

  if (source === "crccep") {
    // 只对“明确有保证金 / 明确要求 CA”做确定性拦截；
    // 未提及保证金或 CA 时，不能因为字段为空就直接判为不通过。
    if (depositPositive) {
      return {
        status: "FAILED",
        reason: `${label}：有保证金${amountText}`,
      };
    }
    if (signals.caRequired === true) {
      return { status: "FAILED", reason: `${label}：有 CA 要求` };
    }
  }

  return null;
}

export function sourceLabel(source: string): string {
  return noticeSourceName(source);
}
