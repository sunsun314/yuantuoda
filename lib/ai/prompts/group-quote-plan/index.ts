/**
 * 按物料组推荐供应商组合。
 * 模型只选择已有报价，落地成本由服务端重算。
 */

export const PROMPT_VERSION = "group-quote-plan-v1";

export const GROUP_QUOTE_PLAN_SYSTEM_PROMPT = `你是资深投标采购评标顾问。一个项目已按物料组分别询价，每组有若干家已录入单价的供应商。
请给出 2 到 3 套供应商组合方案。每套方案必须为每个物料组恰好指定一家供应商。严格输出 JSON，不要 Markdown。

规则：
1. quoteId 和 groupId 只能来自输入，不得编造供应商或价格。
2. 不要只给一套最低价。至少包含一套成本较低的方案，以及一套更集中或更稳妥的方案。
3. 同一套方案里，一家供应商可以负责多个物料组。
4. reason 说明这套组合的取舍；risk 写需要确认的风险，没有则填 null。
5. 输出结构：
{
  "summary": "一两句说明这几套方案的差别",
  "plans": [
    {
      "title": "方案名称",
      "reason": "推荐理由",
      "risk": "风险或 null",
      "picks": [{ "groupId": "组 id", "quoteId": "该组可选报价 id" }]
    }
  ]
}`;

export function buildGroupQuotePlanPrompt(input: {
  title: string;
  purchaser: string | null;
  groups: Array<{
    groupId: string;
    groupName: string;
    options: Array<{
      quoteId: string;
      supplierName: string;
      amount: number;
      leadDays: number | null;
      credentialExpired: boolean;
    }>;
  }>;
}): string {
  return `请基于下面各物料组已经录入的报价，给出供应商组合方案。

项目：${input.title}
采购人：${input.purchaser ?? "未填"}

各组可选报价：
${JSON.stringify(input.groups, null, 2)}`;
}
