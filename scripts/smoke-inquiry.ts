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
  const fallbackGroups = fallback.data.groups ?? [];
  const fallbackPoints = fallbackGroups.reduce((sum, group) => sum + group.points.length, 0);
  assertOrThrow(fallbackGroups.length >= 1, "兜底清单应至少 1 组");
  assertOrThrow(fallbackPoints >= 5, "兜底清单应至少 5 条确认点");
  assertOrThrow(
    fallbackGroups.every((group) => group.title.length > 0 && group.points.length > 0),
    "每组应有标题和确认点",
  );
  console.log(
    `[smoke-inquiry] 规则兜底 ${fallbackGroups.length} 组 / ${fallbackPoints} 点：${fallbackGroups
      .map((group) => group.title)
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
  const aiGroups = ai.data.groups ?? [];
  const aiPoints = aiGroups.reduce((sum, group) => sum + group.points.length, 0);
  assertOrThrow(aiGroups.length >= 1, "AI 清单应至少 1 组");
  assertOrThrow(aiPoints >= 5, "AI 清单应至少 5 条确认点");
  assertOrThrow(Boolean(ai.data.model), "应记录模型名");
  assertOrThrow(
    aiGroups.every((group) => group.title.length > 0 && group.points.length > 0),
    "每组应有标题和确认点",
  );
  console.log(
    `[smoke-inquiry] AI 生成 ${aiGroups.length} 组 / ${aiPoints} 点（${ai.data.model}）：${aiGroups
      .map((group) => group.title)
      .join("；")}`,
  );

  const readBack = await getInquiryChecklist({ opportunityId: opportunity.id });
  assertOrThrow(readBack.ok, "回读应成功");
  if (readBack.ok) {
    assertOrThrow(readBack.data?.source === "AI", "回读应为 AI 结果");
    assertOrThrow(
      (readBack.data?.groups?.length ?? 0) === aiGroups.length,
      "回读分组数应一致",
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
