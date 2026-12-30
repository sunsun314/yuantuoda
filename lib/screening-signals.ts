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
  /** 原文明确写明无需缴纳或金额为 0 */
  depositZeroConfirmed: boolean;
  caMentioned: boolean;
  caRequired: boolean | null;
  /** 付款周期最长折算天数（1 个月=30 天，1 年=360 天） */
  paymentCycleMaxDays: number | null;
  /** 付款周期是否 >= 18 个月（540 天） */
  paymentCycleExceedsLimit: boolean | null;
  /** 付款条件中是否提及竣工验收/完工（仅作模型参考，不再作为代码硬性筛选条件） */
  paymentCompletionAcceptanceMentioned: boolean | null;
  depositEvidence: string | null;
  caEvidence: string | null;
  paymentEvidence: string | null;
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
  zeroConfirmed: boolean;
  evidence: string | null;
} {
  const source = text || "";
  const mentioned = source.includes("保证金");
  if (!mentioned) {
    return { mentioned: false, amount: null, required: null, zeroConfirmed: false, evidence: null };
  }

  const firstIndex = source.indexOf("保证金");
  const evidence = evidenceAround(source, firstIndex, 3);
  const compactText = compact(source);

  // 鲁班网平台详情页的「保证金:0元」经常是未填写时的默认值，
  // 而询价书附件中会明确写「保证金金额：2000元」；附件里的明确正金额优先。
  const fieldAmounts: Array<{ value: number; text: string }> = [];
  const fieldRe =
    /(?<!质量|履约|平台|农民工工资|诚信|工资)保证金(?:金额)?\s*[:：]\s*(?:人民币)?\s*([0-9][0-9,，]*(?:\.[0-9]+)?)\s*(万元|万|元)?/g;
  let fieldMatch: RegExpExecArray | null;
  while ((fieldMatch = fieldRe.exec(source))) {
    fieldAmounts.push({
      value: amountToYuan(fieldMatch[1], fieldMatch[2] ?? "元"),
      text: compact(fieldMatch[0]),
    });
  }
  const positiveField = fieldAmounts.find((item) => item.value > 0);
  if (positiveField) {
    return {
      mentioned: true,
      amount: positiveField.value,
      required: true,
      zeroConfirmed: false,
      evidence: positiveField.text.slice(0, 140),
    };
  }
  const zeroField = fieldAmounts.find((item) => item.value === 0);

  // 只有明确提及「投标保证金」时才可能视为需要缴纳；
  // 仅泛泛提及保证金但未明确为投标保证金的，按投标保证金 0 处理。
  const bidMatches = [...compactText.matchAll(/投标保证金/g)];
  if (bidMatches.length === 0) {
    if (zeroField) {
      return {
        mentioned: true,
        amount: 0,
        required: false,
        zeroConfirmed: true,
        evidence: zeroField.text.slice(0, 140),
      };
    }
    return { mentioned: true, amount: 0, required: false, zeroConfirmed: false, evidence };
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
    return { mentioned: true, amount: 0, required: false, zeroConfirmed: true, evidence };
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
    const explicitZero = sawZero || Boolean(zeroField);
    return {
      mentioned: true,
      amount: explicitZero ? 0 : null,
      required: explicitZero ? false : null,
      zeroConfirmed: explicitZero,
      evidence: zeroField?.text.slice(0, 140) ?? evidence,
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
    zeroConfirmed: false,
    evidence,
  };
}
function detectCa(text: string): {
  mentioned: boolean;
  required: boolean | null;
  evidence: string | null;
} {
  const source = text || "";
  const strongRe = /CA证书|CA锁|CA数字证书|\bCA\b|数字证书|UKey|USBKey/gi;
  const weakRe = /电子签章|电子印章/gi;
  const contractContextRe = /合同|智慧印章|签约平台|签约|履约|实体印章/;
  const bidContextRe = /投标|报价|响应|开标|投标文件|报价文件/;

  const sentenceAround = (index: number, length: number): string => {
    const leftBoundary = Math.max(
      source.lastIndexOf("。", index - 1),
      source.lastIndexOf("；", index - 1),
      source.lastIndexOf(";", index - 1),
      source.lastIndexOf("\n", index - 1),
    );
    const rightCandidates = [
      source.indexOf("。", index + length),
      source.indexOf("；", index + length),
      source.indexOf(";", index + length),
      source.indexOf("\n", index + length),
    ].filter((value) => value >= 0);
    const rightBoundary =
      rightCandidates.length > 0
        ? Math.min(...rightCandidates)
        : source.length;
    return source.slice(leftBoundary + 1, rightBoundary + 1);
  };

  const validMatches: Array<{ index: number; length: number; context: string }> = [];
  const scan = (pattern: RegExp, weak: boolean) => {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source))) {
      const context = sentenceAround(match.index, match[0].length);
      const contractContext = contractContextRe.test(context);
      const bidContext = bidContextRe.test(context);
      if (weak) {
        // 电子签章/电子印章仅用于投标/报价/响应等阶段才视为 CA 要求；
        // 合同签订、智慧印章平台等履约阶段描述直接排除。
        if (!bidContext || contractContext) continue;
      } else if (contractContext && !bidContext) {
        continue;
      }
      validMatches.push({
        index: match.index,
        length: match[0].length,
        context,
      });
    }
  };
  scan(strongRe, false);
  scan(weakRe, true);
  validMatches.sort((a, b) => a.index - b.index);

  if (validMatches.length === 0) {
    return { mentioned: false, required: null, evidence: null };
  }

  const first = validMatches[0];
  const evidence = evidenceAround(source, first.index, first.length);
  const contexts = validMatches.map((item) => item.context).join("\n");

  const noCa =
    /(?:无需|不需|不需要|不要求|不办理|无需办理|无需使用|免办|不采用|不用)[^。；\n，,]{0,20}(?:CA|数字证书|电子签章|电子印章|UKey|USBKey)/i.test(
      contexts,
    ) ||
    /(?:CA|数字证书|电子签章|电子印章|UKey|USBKey)[^。；\n，,]{0,12}(?:无需|不需要|不要求|不办理|免办)/i.test(
      contexts,
    );
  if (noCa) {
    return { mentioned: true, required: false, evidence };
  }

  const required =
    /(?:需要|需|须|必须|应|要求|办理|申请|购买|使用|采用)[^。；\n]{0,20}(?:CA证书|CA锁|CA数字证书|\bCA\b|数字证书|电子签章|电子印章|UKey|USBKey)/i.test(
      contexts,
    ) ||
    /(?:CA证书|CA锁|CA数字证书|\bCA\b|数字证书|电子签章|电子印章|UKey|USBKey)[^。；\n]{0,12}(?:办理|购买|使用|申请|签章|加密|锁)/i.test(
      contexts,
    );

  return { mentioned: true, required: required ? true : null, evidence };
}

const CN_DIGITS: Record<string, number> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

function parseChineseNumber(raw: string): number | null {
  const value = raw.trim();
  if (!value) return null;
  if (value === "半") return 0.5;
  if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value);
  let total = 0;
  let current = 0;
  let seen = false;
  for (const char of value) {
    if (char === "十") {
      total += (current || 1) * 10;
      current = 0;
      seen = true;
    } else if (char in CN_DIGITS) {
      current = CN_DIGITS[char];
      seen = true;
    } else {
      return null;
    }
  }
  return seen ? total + current : null;
}

function durationToDays(value: number, unit: string): number {
  if (unit === "年") return value * 360;
  if (unit === "个月" || unit === "月") return value * 30;
  if (unit === "周") return value * 7;
  return value;
}

/** 从付款周期文本中取最长期限并折算为天。 */
export function parsePaymentDurationDays(
  text: string,
): { maxDays: number | null; matched: string | null } {
  if (!text) return { maxDays: null, matched: null };
  const pattern = /(\d+(?:\.\d+)?|[零一二两三四五六七八九十半]+)\s*(个月|年|月|周|天|日)/g;
  let maxDays: number | null = null;
  let matched: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const value = parseChineseNumber(match[1]);
    if (value === null || !Number.isFinite(value) || value <= 0) continue;
    // 排除 2026年/12月 这类日期
    if (
      match[2] === "年" &&
      value >= 100 &&
      value <= 2100
    ) {
      continue;
    }
    const days = durationToDays(value, match[2]);
    if (days > (maxDays ?? 0)) {
      maxDays = Math.round(days * 100) / 100;
      matched = match[0];
    }
  }
  // 识别分期付款：例如“剩余20%分三期支付，每期时间间隔12个月”应累计为 36 个月。
  const installmentPatterns = [
    /分\s*(\d+(?:\.\d+)?|[零一二两三四五六七八九十]+)\s*期[^。；;\n]{0,60}?每期[^。；;\n]{0,30}?(\d+(?:\.\d+)?|[零一二两三四五六七八九十半]+)\s*(个月|年|月|周|天|日)/g,
    /每期[^。；;\n]{0,30}?(\d+(?:\.\d+)?|[零一二两三四五六七八九十半]+)\s*(个月|年|月|周|天|日)[^。；;\n]{0,30}?共\s*(\d+(?:\.\d+)?|[零一二两三四五六七八九十]+)\s*期/g,
  ];
  for (const installmentPattern of installmentPatterns) {
    let installmentMatch: RegExpExecArray | null;
    while ((installmentMatch = installmentPattern.exec(text))) {
      const isIntervalFirst = installmentPattern === installmentPatterns[0];
      const count = parseChineseNumber(
        isIntervalFirst ? installmentMatch[1] : installmentMatch[3],
      );
      const each = parseChineseNumber(
        isIntervalFirst ? installmentMatch[2] : installmentMatch[1],
      );
      const unit = isIntervalFirst ? installmentMatch[3] : installmentMatch[2];
      if (
        count === null ||
        each === null ||
        !Number.isFinite(count) ||
        !Number.isFinite(each) ||
        count <= 0 ||
        each <= 0
      ) {
        continue;
      }
      const days = durationToDays(count * each, unit);
      if (days > (maxDays ?? 0)) {
        maxDays = Math.round(days * 100) / 100;
        matched = installmentMatch[0];
      }
    }
  }
  return { maxDays, matched };
}

function extractPaymentSignals(
  text: string,
  fields: ParsedFields,
): {
  maxDays: number | null;
  exceedsLimit: boolean | null;
  completionMentioned: boolean | null;
  evidence: string | null;
} {
  const source = text || "";
  const structuredCycle = (fields.paymentCycle ?? "").trim();
  const paymentSentences = source
    .split(/[。；;\n\r]/)
    .map((line) => compact(line))
    .filter(
      (line) =>
        /付款|支付|账期|结算|回款|发票|质保金|尾款|付清/.test(line) &&
        /(天|日|个月|月|年|周)/.test(line),
    )
    .slice(0, 8);
  const paymentText = [
    fields.payment ?? "",
    fields.paymentCycle ?? "",
    ...paymentSentences,
  ]
    .filter(Boolean)
    .join("；");
  const rawDurationSource = structuredCycle || paymentSentences.join("；");
  // 去掉“质保期2年 / 2年质保期”等质保期限，避免被误当成付款周期
  const durationSource = rawDurationSource
    .replace(
      /(?:质保期|保修期|缺陷责任期)(?:为|是)?\s*(?:\d+(?:\.\d+)?|[零一二两三四五六七八九十半]+)\s*(?:个月|年|月|周|天|日)/g,
      " ",
    )
    .replace(
      /(?:\d+(?:\.\d+)?|[零一二两三四五六七八九十半]+)\s*(?:个月|年|月|周|天|日)\s*(?:的)?(?:质保期|保修期|缺陷责任期)/g,
      " ",
    );
  const duration = parsePaymentDurationDays(durationSource);
  const maxDays = duration.maxDays;
  const exceedsLimit = maxDays === null ? null : maxDays >= 540;
  let completionPaymentSentence = false;
  const completionRe = /竣工验收|完工/g;
  let completionMatch: RegExpExecArray | null;
  while ((completionMatch = completionRe.exec(source))) {
    const window = source.slice(
      Math.max(0, completionMatch.index - 120),
      Math.min(source.length, completionMatch.index + completionMatch[0].length + 120),
    );
    if (/付款|支付|结算|付清|质保金|尾款|验收款|价款|发票|回款/.test(window)) {
      completionPaymentSentence = true;
      break;
    }
  }
  const explicitPaymentCompletion =
    /竣工验收|完工/.test(paymentText) || completionPaymentSentence;
  // 只要拿到了原文/附件文本，就以当前文本的付款语境为准；
  // 避免旧解析结果里 completionAcceptanceMentioned=true 长期残留导致误判。
  const completionMentioned = explicitPaymentCompletion
    ? true
    : source.trim().length > 0
      ? false
      : fields.completionAcceptanceMentioned === true
        ? null
        : false;
  const evidence = duration.matched
    ? paymentText.slice(0, 300)
    : paymentSentences[0]?.slice(0, 300) ?? null;
  return { maxDays, exceedsLimit, completionMentioned, evidence };
}

export function extractScreeningSignals(
  text: string,
  fields: ParsedFields = {},
): ScreeningSignals {
  const source = text || "";
  const deposit = detectDeposit(source);
  const ca = detectCa(source);
  const payment = extractPaymentSignals(source, fields);
  return {
    depositMentioned: deposit.mentioned,
    depositAmount: deposit.amount,
    depositRequired: deposit.required,
    depositZeroConfirmed: deposit.zeroConfirmed,
    caMentioned: ca.mentioned,
    caRequired: ca.required,
    paymentCycleMaxDays: payment.maxDays,
    paymentCycleExceedsLimit: payment.exceedsLimit,
    paymentCompletionAcceptanceMentioned: payment.completionMentioned,
    depositEvidence: deposit.evidence,
    caEvidence: ca.evidence,
    paymentEvidence: payment.evidence,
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
  const fieldAmount =
    typeof fields.depositAmount === "number" ? fields.depositAmount : null;
  const signalAmount =
    typeof signals.depositAmount === "number" ? signals.depositAmount : null;
  // 明确的结构化正金额不能被“未明确投标保证金”的兜底 0 覆盖；
  // 原文明确无需缴纳/0 元时以明确 0 为准。
  const depositAmount = signals.depositZeroConfirmed
    ? 0
    : signalAmount !== null && signalAmount > 0
      ? signalAmount
      : fieldAmount !== null && fieldAmount > 0
        ? fieldAmount
        : signalAmount ?? fieldAmount ?? null;
  // v7：只有明确金额 > 0 才认为需要缴纳；仅 depositRequired=true 但金额为空/0 归一化为 null/false。
  const explicitNoDeposit =
    depositAmount === 0 || signals.depositZeroConfirmed;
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
    // CA 只认当前原文的确定性识别结果，清除历史解析残留的误判字段
    caMentioned: signals.caMentioned,
    caRequired: signals.caMentioned ? signals.caRequired : null,
    paymentCycleMaxDays:
      signals.paymentCycleMaxDays ?? fields.paymentCycleMaxDays ?? null,
    paymentCycleExceedsLimit:
      signals.paymentCycleExceedsLimit ?? fields.paymentCycleExceedsLimit ?? null,
    paymentCompletionAcceptanceMentioned:
      signals.paymentCompletionAcceptanceMentioned ??
      fields.paymentCompletionAcceptanceMentioned ??
      null,
    completionAcceptanceMentioned:
      signals.paymentCompletionAcceptanceMentioned === true
        ? true
        : signals.paymentCompletionAcceptanceMentioned === false
          ? false
          : fields.completionAcceptanceMentioned ?? null,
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
    if (
      signals.paymentCycleExceedsLimit === true &&
      signals.paymentCycleMaxDays !== null
    ) {
      return {
        status: "FAILED",
        reason: `${label}：付款周期最长 ${signals.paymentCycleMaxDays} 天（≥18个月）`,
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

/** 纠正 AI 因付款周期天数换算误判产生的搞笑理由；竣工验收/完工付款交由模型综合判断。 */
export function correctAiScreeningResult(
  source: string,
  status: "PASSED" | "FAILED" | "UNKNOWN",
  reason: string,
  signals: ScreeningSignals,
): { status: "PASSED" | "FAILED" | "UNKNOWN"; reason: string } {
  if (status !== "FAILED") return { status, reason };
  const label = noticeSourceName(source);
  const invalidPayment =
    signals.paymentCycleExceedsLimit === false &&
    /(?:付款周期|账期|18\s*个月|540\s*天)/.test(reason);
  if (!invalidPayment) return { status, reason };

  const otherBlockingRule =
    /保证金|CA\s*(?:要求|证书)|国企|央企|租赁|劳务|宽限期|质保期超过|截止时间已过|投标截止已过|品类不符|业务范围|信息严重缺失/.test(
      reason,
    );
  if (otherBlockingRule) return { status, reason };

  const corrections: string[] = [];
  if (invalidPayment) {
    const days = signals.paymentCycleMaxDays;
    if (days !== null) {
      const months = Math.round((days / 30) * 10) / 10;
      corrections.push(
        `付款周期最长 ${days} 天（约 ${months} 个月），不足 18 个月，未命中付款周期不通过规则`,
      );
    } else {
      corrections.push("付款周期不足 18 个月，未命中付款周期不通过规则");
    }
  }
  return {
    status: "PASSED",
    reason: `${label}：${corrections.join("；")}。`,
  };
}

export function sourceLabel(source: string): string {
  return noticeSourceName(source);
}
