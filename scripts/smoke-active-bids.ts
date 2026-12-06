/**
 * 进行中投标筛选冒烟：
 * - SHORTLISTED 且未过截止 → 出现；
 * - 截止已过 → 不出现；
 * - NEW / SUBMITTED → 不出现；
 * - 结束后恢复原状态。
 */
import { prisma } from "../lib/db";
import { listActiveBids } from "../lib/actions/active-bids";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[smoke-active-bids] ${message}`);
}

async function includes(keyword: string, id: number): Promise<boolean> {
  const result = await listActiveBids({ keyword, pageSize: 50 });
  if (!result.ok) throw new Error(`listActiveBids 返回失败：${result.error}`);
  return result.data.items.some((item) => item.id === String(id));
}

async function main(): Promise<void> {
  const row = await prisma.opportunity.findFirstOrThrow({
    where: { externalId: "DEMO-001" },
  });
  const original = {
    stage: row.stage,
    bidDeadline: row.bidDeadline,
  };
  const id = row.id;
  const future = new Date(Date.now() + 7 * 86_400_000);
  const past = new Date(Date.now() - 86_400_000);

  try {
    await prisma.opportunity.update({
      where: { id },
      data: { stage: "SHORTLISTED", bidDeadline: future },
    });
    assert(await includes("劳保", id), "入围且未过截止应出现在列表");

    await prisma.opportunity.update({
      where: { id },
      data: { bidDeadline: past },
    });
    assert(!(await includes("劳保", id)), "截止已过不应出现在列表");

    await prisma.opportunity.update({
      where: { id },
      data: { stage: "NEW", bidDeadline: future },
    });
    assert(!(await includes("劳保", id)), "NEW 不应出现在列表");

    await prisma.opportunity.update({
      where: { id },
      data: { stage: "SUBMITTED", bidDeadline: future },
    });
    assert(!(await includes("劳保", id)), "SUBMITTED 不应出现在列表");

    console.log("[smoke-active-bids] 全部通过");
  } finally {
    await prisma.opportunity.update({
      where: { id },
      data: { stage: original.stage, bidDeadline: original.bidDeadline },
    });
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
