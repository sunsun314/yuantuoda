/**
 * 鲁班网详情页 / 供应商页的保证金字段解析。
 * 页面原文格式示例：
 *   保证金:2300元
 *   保证金:0元
 *   保证金：1.5万元
 */
export interface CrecgecDepositInfo {
  mentioned: boolean;
  amount: number | null;
  required: boolean | null;
  raw: string | null;
}

function toYuan(rawAmount: string, unit?: string | null): number {
  const value = Number(rawAmount.replace(/[,，]/g, ""));
  if (!Number.isFinite(value)) return 0;
  return unit === "万元" || unit === "万" ? value * 10000 : value;
}

export function parseCrecgecDeposit(text: string): CrecgecDepositInfo {
  const source = text || "";
  if (!/保证金/.test(source)) {
    return { mentioned: false, amount: null, required: null, raw: null };
  }
  const match = source.match(
    /(?:^|\r?\n)\s*保证金(?:金额)?\s*[:：]\s*(?:人民币)?\s*([0-9][0-9,，]*(?:\.[0-9]+)?)\s*(万元|万|元)?/,
  );
  if (match) {
    const amount = toYuan(match[1], match[2]);
    return {
      mentioned: true,
      amount,
      required: amount > 0,
      raw: match[0].trim(),
    };
  }
  if (/(?:无|不需要?|无需|免缴|免收|不收取|不缴纳)[^\n]{0,12}保证金/.test(source)) {
    return { mentioned: true, amount: 0, required: false, raw: null };
  }
  return { mentioned: true, amount: null, required: null, raw: null };
}
