/**
 * 标讯筛选结构化信号：保证金 / CA。
 *
 * 招标公告正文通常只有栏目和倒计时，真正的保证金、CA 要求往往写在附件里。
 * 这里从“已经提取出的招标文件文本”中做确定性识别，作为 AI 筛选的输入和兜底。
 */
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

const SOURCE_LABELS: Record<string, string> = {
  daqihui: "大企汇",
  crecgec: "中铁鲁班网",
  crccep: "中建云采",
};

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
  const mentioned = text.includes("保证金");
  if (!mentioned) {
    return { mentioned: false, amount: null, required: null, evidence: null };
  }

  const noDeposit =
    /(?:无需|不需|不需要|不收取|不收|免收|(?<!可)免缴|不要求|不缴纳|不提交|不设|无)\s*(?:缴纳|提交|交纳|递交|提供|收取)?\s*(?:投标|履约|响应|报价|竞价|谈判|询比|采购)?\s*保证金/.test(
      text,
    ) ||
    /保证金[^。；\n]{0,16}?[：:]\s*(?:无|0|零)/.test(text) ||
    /保证金[^。；\n]{0,16}?(?:为|是)\s*(?:人民币)?\s*(?:0|零)\s*(?:元|万元)?/.test(text);

  const requiredMention =
    /(?:需要|需|须|应|要求|必须)[^。；\n]{0,12}?(?:缴纳|提交|交纳|递交|提供|收取)[^。；\n]{0,12}?保证金/.test(
      text,
    );

  const firstIndex = text.indexOf("保证金");
  const evidence = evidenceAround(text, firstIndex, 3);

  if (noDeposit) {
    return { mentioned: true, amount: 0, required: false, evidence };
  }

  // 把“保证金”附近的金额都找出来，排除标的额、预算、注册资本等干扰项。
  const candidates: Array<{
    value: number;
    index: number;
    preceding: string;
  }> = [];
  const keywordRe = /保证金/g;
  let keyword: RegExpExecArray | null;
  while ((keyword = keywordRe.exec(text))) {
    const start = keyword.index;
    const end = Math.min(text.length, start + 240);
    const windowText = text.slice(start, end);
    const amountRe = /(?:人民币)?\s*([0-9][0-9,，]*(?:\.[0-9]+)?)\s*(万元|万|元)/g;
    let amount: RegExpExecArray | null;
    while ((amount = amountRe.exec(windowText))) {
      const absolute = start + amount.index;
      const preceding = text.slice(Math.max(0, absolute - 55), absolute);
      // 已经跨到下一句，通常不是同一个保证金条款。
      if (/[。；\n]/.test(text.slice(start, absolute)) && absolute - start > 90) {
        continue;
      }
      if (NON_DEPOSIT_CONTEXT.test(preceding)) continue;
      candidates.push({
        value: amountToYuan(amount[1], amount[2]),
        index: absolute,
        preceding,
      });
    }
  }

  const unique = candidates.filter(
    (candidate, index) =>
      candidate.value > 0 &&
      candidates.findIndex((item) => item.index === candidate.index) === index,
  );

  let amount: number | null = null;
  if (unique.length > 0) {
    // 表格里“需缴纳投标保证金（元）”后面经常连续出现标的额、注册资本、保证金，
    // 保证金通常是该段最后一个金额。只有一个候选时直接使用。
    if (unique.length > 1 && /需缴纳\s*投标保证金/.test(text)) {
      amount = unique[unique.length - 1].value;
    } else {
      const labelled = unique.find((candidate) =>
        /保证金|缴纳|提交|交纳/.test(candidate.preceding),
      );
      amount = (labelled ?? unique[0]).value;
    }
  }

  const required =
    amount !== null && amount > 0
      ? true
      : requiredMention
        ? true
        : null;

  return { mentioned: true, amount, required, evidence };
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
  return {
    ...fields,
    depositMentioned:
      signals.depositMentioned || fields.depositMentioned === true,
    depositAmount: signals.depositAmount ?? fields.depositAmount ?? null,
    depositRequired: signals.depositRequired ?? fields.depositRequired ?? null,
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
  const label = SOURCE_LABELS[source] ?? source;
  const depositPositive =
    (signals.depositAmount ?? 0) > 0 || signals.depositRequired === true;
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
        reason: `中建云采：有保证金${amountText}`,
      };
    }
    if (signals.caRequired === true) {
      return { status: "FAILED", reason: "中建云采：有 CA 要求" };
    }
  }

  return null;
}

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}
