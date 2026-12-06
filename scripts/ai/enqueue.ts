/**
 * 为已有附件、但还没有解析任务的公告补投 AI 任务。
 * 用法：npm run ai:enqueue
 */
import { prisma } from "../../lib/db";

async function main(): Promise<void> {
  const opportunities = await prisma.opportunity.findMany({
    where: {
      files: { not: "[]" },
      aiParseJobs: { none: {} },
    },
    select: { id: true, title: true },
    orderBy: { id: "asc" },
  });

  if (opportunities.length === 0) {
    console.log("[ai:enqueue] 没有需要投递的公告");
    return;
  }

  for (const opportunity of opportunities) {
    await prisma.aiParseJob.create({
      data: { opportunityId: opportunity.id, status: "PENDING" },
    });
    console.log(`[ai:enqueue] 已投递：#${opportunity.id} ${opportunity.title}`);
  }

  console.log(`[ai:enqueue] 共投递 ${opportunities.length} 个任务`);
  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
