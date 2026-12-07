/**
 * 爬虫去重冒烟：externalId / 标题标准化 / AI 任务幂等。
 *
 * 用法：npx tsx --env-file=.env scripts/smoke-crawler-dedup.ts
 */
import { prisma } from "../lib/db";
import {
  enqueueAiParseJobOnce,
  findCrawlDuplicate,
  normalizeCrawlTitle,
} from "../lib/crawler-dedup";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[smoke-dedup] 失败：${message}`);
}

async function main(): Promise<void> {
  const demo = await prisma.opportunity.findFirstOrThrow({
    where: { externalId: "DEMO-001" },
    select: { id: true, title: true, purchaser: true, source: true },
  });

  const byExternalId = await findCrawlDuplicate({
    source: demo.source,
    externalId: "DEMO-001",
    title: demo.title,
    purchaser: demo.purchaser,
  });
  assert(byExternalId.duplicate, "同 source + externalId 应判重");
  assert(byExternalId.matchBy === "externalId", "应命中 externalId");
  console.log("[smoke-dedup] externalId 去重：通过");

  const variantTitle = `${demo.title}（询价公告）`;
  const byTitle = await findCrawlDuplicate({
    source: "daqihui",
    externalId: `dedup-${Date.now()}`,
    title: variantTitle,
    purchaser: demo.purchaser,
  });
  assert(byTitle.duplicate, "标题标准化后相同应判重");
  assert(byTitle.matchBy === "title", "应命中 title");
  console.log("[smoke-dedup] 标题标准化去重：通过");
  console.log(
    `[smoke-dedup] 标题归一化示例：${normalizeCrawlTitle(variantTitle)}`,
  );

  const unique = await findCrawlDuplicate({
    source: "daqihui",
    externalId: `dedup-${Date.now()}`,
    title: "一个数据库中不存在的测试标讯标题",
    purchaser: "不存在的采购单位",
  });
  assert(!unique.duplicate, "不同标题不应判重");
  console.log("[smoke-dedup] 不同标题不误判：通过");

  const temp = await prisma.opportunity.create({
    data: {
      title: "去重任务幂等测试",
      source: "dedup-test",
      externalId: `smoke-${Date.now()}`,
      stage: "NEW",
      files: "[]",
      bidFiles: "[]",
    },
  });

  const first = await enqueueAiParseJobOnce(temp.id);
  const second = await enqueueAiParseJobOnce(temp.id);
  const jobCount = await prisma.aiParseJob.count({
    where: { opportunityId: temp.id },
  });
  assert(first && !second, "首次应创建任务，第二次应跳过");
  assert(jobCount === 1, `AI 任务应只有 1 条，实际 ${jobCount}`);
  console.log("[smoke-dedup] AI 任务幂等：通过");

  await prisma.opportunity.delete({ where: { id: temp.id } });
  console.log("[smoke-dedup] 全部通过，临时数据已清理");
  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
