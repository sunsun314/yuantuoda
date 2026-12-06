/**
 * AI 报价建议冒烟：
 * 1) 无 Key 时规则兜底必须可用；
 * 2) 有 Key 时走 DeepSeek，推荐 ID 必须属于有效报价；
 * 3) 结果可回读，报价变更后缓存失效。
 *
 * 用法：DATABASE_URL=mysql://user:pass@127.0.0.1:3306/bidops_smoke npx tsx --env-file=.env scripts/smoke-quote-advice.ts
 */
import { prisma } from "../lib/db";
import { generateQuoteAdvice, getQuoteAdvice } from "../lib/actions/quote-advice";
import { recommendQuotes, upsertQuote } from "../lib/actions/quote";

function assertOrThrow(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[smoke-quote-advice] 失败：${message}`);
}

async function main(): Promise<void> {
  const opportunity = await prisma.opportunity.findFirstOrThrow({
    where: { externalId: "DEMO-001" },
  });
  const quotes = await recommendQuotes({ opportunityId: opportunity.id });
  assertOrThrow(quotes.ok && quotes.data.items.length >= 3, "应至少有 3 条有效报价");
  const validIds = new Set(quotes.ok ? quotes.data.items.map((item) => item.id) : []);

  const before = await getQuoteAdvice({ opportunityId: opportunity.id });
  assertOrThrow(before.ok && before.data === null, "初始不应有缓存建议");

  const apiKey = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "";

  const fallback = await generateQuoteAdvice({ opportunityId: opportunity.id });
  assertOrThrow(fallback.ok, `规则兜底应成功：${fallback.ok ? "" : fallback.error}`);
  if (!fallback.ok) return;
  assertOrThrow(fallback.data.source === "RULE", "无 Key 时应为规则兜底");
  assertOrThrow(
    Boolean(
      fallback.data.recommendedQuoteId &&
        validIds.has(fallback.data.recommendedQuoteId),
    ),
    "兜底推荐 ID 必须属于有效报价",
  );
  assertOrThrow(
    fallback.data.items.length === validIds.size,
    "兜底建议应覆盖全部有效报价",
  );
  console.log(
    `[smoke-quote-advice] 规则兜底推荐 quoteId=${fallback.data.recommendedQuoteId}，${fallback.data.summary}`,
  );

  if (!apiKey) {
    console.log("[smoke-quote-advice] 未配置 DEEPSEEK_API_KEY，跳过 AI 用例");
    return;
  }

  process.env.DEEPSEEK_API_KEY = apiKey;
  const ai = await generateQuoteAdvice({ opportunityId: opportunity.id });
  assertOrThrow(ai.ok, `AI 生成应成功：${ai.ok ? "" : ai.error}`);
  if (!ai.ok) return;
  assertOrThrow(ai.data.source === "AI", "配置 Key 后应走 AI");
  assertOrThrow(Boolean(ai.data.model), "应记录模型名");
  assertOrThrow(
    Boolean(
      ai.data.recommendedQuoteId &&
        validIds.has(ai.data.recommendedQuoteId),
    ),
    "AI 推荐 ID 必须属于有效报价",
  );
  assertOrThrow(
    ai.data.items.length === validIds.size,
    "AI 建议应覆盖全部有效报价",
  );
  assertOrThrow(ai.data.summary.length >= 10, "AI 建议摘要应完整");
  console.log(
    `[smoke-quote-advice] AI 推荐 quoteId=${ai.data.recommendedQuoteId}：${ai.data.summary}`,
  );

  const readBack = await getQuoteAdvice({ opportunityId: opportunity.id });
  assertOrThrow(readBack.ok, "回读应成功");
  if (readBack.ok) {
    assertOrThrow(readBack.data?.source === "AI", "回读应为 AI 结果");
    assertOrThrow(
      readBack.data?.recommendedQuoteId === ai.data.recommendedQuoteId,
      "回读推荐应一致",
    );
  }

  // 报价变化后，旧建议必须失效
  const saved = await upsertQuote({
    opportunityId: opportunity.id,
    supplierId: 4,
    goodsCost: 100000,
    freightCost: 2000,
    taxCost: 13000,
    otherCost: 0,
    leadDays: 10,
  });
  assertOrThrow(saved.ok, `新增报价应成功：${saved.ok ? "" : saved.error}`);
  const afterChange = await getQuoteAdvice({ opportunityId: opportunity.id });
  assertOrThrow(afterChange.ok && afterChange.data === null, "报价变更后旧建议应失效");

  console.log("[smoke-quote-advice] 全部通过");
}

main()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(1);
  });
