/**
 * 询价沟通清单冒烟：
 * 1) 无 Key 时规则兜底必须可用；
 * 2) 有 Key 时走 DeepSeek，输出 5 条以上可直接复制的话术；
 * 3) 生成结果可回读。
 *
 * 用法：DATABASE_URL=mysql://user:pass@127.0.0.1:3306/bidops_smoke npx tsx --env-file=.env scripts/smoke-inquiry.ts
 */
import { prisma } from "../lib/db";
import { generateInquiryChecklist, getInquiryChecklist } from "../lib/actions/inquiry";

function assertOrThrow(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[smoke-inquiry] 失败：${message}`);
}

async function main(): Promise<void> {
  const opportunity = await prisma.opportunity.findFirstOrThrow({
    where: { externalId: "DEMO-001" },
  });

  const before = await getInquiryChecklist({ opportunityId: opportunity.id });
  assertOrThrow(before.ok, "初始读取应成功");

  const apiKey = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "";

  const fallback = await generateInquiryChecklist({
    opportunityId: opportunity.id,
  });
  assertOrThrow(fallback.ok, `规则兜底应成功：${fallback.ok ? "" : fallback.error}`);
  if (!fallback.ok) return;
  assertOrThrow(fallback.data.source === "RULE", "无 Key 时应为规则兜底");
  assertOrThrow(fallback.data.items.length >= 5, "兜底清单应至少 5 项");
  assertOrThrow(
    fallback.data.items.every((item) => item.question.includes("「")),
    "话术应包含项目名",
  );
  console.log(
    `[smoke-inquiry] 规则兜底 ${fallback.data.items.length} 项：${fallback.data.items
      .map((item) => item.category)
      .join(" / ")}`,
  );

  if (!apiKey) {
    console.log("[smoke-inquiry] 未配置 DEEPSEEK_API_KEY，跳过 AI 用例");
    return;
  }

  process.env.DEEPSEEK_API_KEY = apiKey;
  const ai = await generateInquiryChecklist({ opportunityId: opportunity.id });
  assertOrThrow(ai.ok, `AI 生成应成功：${ai.ok ? "" : ai.error}`);
  if (!ai.ok) return;
  assertOrThrow(ai.data.source === "AI", "配置 Key 后应走 AI");
  assertOrThrow(ai.data.items.length >= 5, "AI 清单应至少 5 项");
  assertOrThrow(Boolean(ai.data.model), "应记录模型名");
  assertOrThrow(
    ai.data.items.every(
      (item) => item.title.length > 0 && item.question.length >= 20,
    ),
    "每条应有标题和完整话术",
  );
  console.log(
    `[smoke-inquiry] AI 生成 ${ai.data.items.length} 项（${ai.data.model}）：${ai.data.items
      .map((item) => item.title)
      .join("；")}`,
  );

  const readBack = await getInquiryChecklist({ opportunityId: opportunity.id });
  assertOrThrow(readBack.ok, "回读应成功");
  if (readBack.ok) {
    assertOrThrow(readBack.data?.source === "AI", "回读应为 AI 结果");
    assertOrThrow(
      readBack.data?.items.length === ai.data.items.length,
      "回读条数应一致",
    );
  }

  console.log("[smoke-inquiry] 全部通过");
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
