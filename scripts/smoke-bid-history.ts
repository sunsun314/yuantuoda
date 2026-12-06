/**
 * 历史投标筛选冒烟：
 * - 进行中（入围 + 未过截止）→ 不出现；
 * - 过期 → EXPIRED；
 * - 作废 → ABANDONED；
 * - 已投标 → SUBMITTED；
 * - 结束后恢复原状态。
 */
import { prisma } from "../lib/db";
import { listBidHistory } from "../lib/actions/bid-history";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[smoke-bid-history] ${message}`);
}

async function find(
  keyword: string,
  status: "ALL" | "COMPLETED" | "EXPIRED" | "ABANDONED" | "FAILED",
  id: number,
) {
  const result = await listBidHistory({ keyword, status, pageSize: 50 });
  if (!result.ok) throw new Error(`[smoke-bid-history] 查询失败：${result.error}`);
  const item = result.data.items.find((row) => row.id === String(id));
  return { item, total: result.data.total };
}

async function main(): Promise<void> {
  const row = await prisma.opportunity.findFirstOrThrow({
    where: { externalId: "BG-001" },
  });
  const original = { stage: row.stage, bidDeadline: row.bidDeadline };
  const id = row.id;
  const future = new Date(Date.now() + 7 * 86_400_000);
  const past = new Date(Date.now() - 86_400_000);

  try {
    await prisma.opportunity.update({
      where: { id },
      data: { stage: "SHORTLISTED", bidDeadline: future },
    });
    assert((await find("BG-001", "ALL", id)).item === undefined, "进行中不应出现在历史");

    await prisma.opportunity.update({ where: { id }, data: { bidDeadline: past } });
    const expired = await find("BG-001", "EXPIRED", id);
    assert(expired.item?.historyStatus === "EXPIRED", "过期应出现在历史并标记 EXPIRED");

    await prisma.opportunity.update({ where: { id }, data: { stage: "ABANDONED" } });
    const abandoned = await find("BG-001", "ABANDONED", id);
    assert(abandoned.item?.historyStatus === "ABANDONED", "作废应出现在历史");

    await prisma.opportunity.update({
      where: { id },
      data: { stage: "SUBMITTED", bidDeadline: past },
    });
    const completed = await find("BG-001", "COMPLETED", id);
    assert(completed.item?.historyStatus === "SUBMITTED", "已投标应出现在已完成");

    console.log("[smoke-bid-history] 全部通过");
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
