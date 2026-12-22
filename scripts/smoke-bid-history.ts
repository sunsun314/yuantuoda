/**
 * 成交反馈列表筛选冒烟：
 * - 进行中（入围 + 未过截止）→ 不出现；
 * - 已过期 / 已作废 → 不再出现在成交反馈列表；
 * - 已投标 → 出现，且可按「未反馈 / 已反馈」筛选；
 * - 结束后恢复原状态和复盘记录。
 */
import { prisma } from "../lib/db";
import { listBidHistory } from "../lib/actions/bid-history";
import type { BidHistoryFilter } from "../lib/types";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[smoke-bid-history] ${message}`);
}

async function find(keyword: string, status: BidHistoryFilter, id: number) {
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
  const originalReview = await prisma.bidReview.findUnique({
    where: { opportunityId: row.id },
  });
  const id = row.id;
  const future = new Date(Date.now() + 7 * 86_400_000);
  const past = new Date(Date.now() - 86_400_000);

  try {
    await prisma.bidReview.deleteMany({ where: { opportunityId: id } });
    await prisma.opportunity.update({
      where: { id },
      data: { stage: "SHORTLISTED", bidDeadline: future },
    });
    assert((await find("BG-001", "ALL", id)).item === undefined, "进行中不应出现在成交反馈");

    await prisma.opportunity.update({ where: { id }, data: { bidDeadline: past } });
    assert((await find("BG-001", "ALL", id)).item === undefined, "已过期不应出现在成交反馈");

    await prisma.opportunity.update({ where: { id }, data: { stage: "ABANDONED" } });
    assert((await find("BG-001", "ALL", id)).item === undefined, "已作废不应出现在成交反馈");

    await prisma.opportunity.update({
      where: { id },
      data: { stage: "SUBMITTED", bidDeadline: past },
    });
    const all = await find("BG-001", "ALL", id);
    assert(all.item?.historyStatus === "SUBMITTED", "已投标应出现在成交反馈");
    assert((await find("BG-001", "UNREVIEWED", id)).item !== undefined, "未填写反馈应命中未反馈");
    assert((await find("BG-001", "REVIEWED", id)).item === undefined, "未填写反馈不应命中已反馈");

    await prisma.bidReview.create({
      data: {
        opportunityId: id,
        outcome: "SUCCESS",
        summary: "冒烟测试反馈",
      },
    });
    assert((await find("BG-001", "REVIEWED", id)).item !== undefined, "填写反馈后应命中已反馈");
    assert((await find("BG-001", "UNREVIEWED", id)).item === undefined, "填写反馈后不应命中未反馈");

    console.log("[smoke-bid-history] 全部通过");
  } finally {
    if (originalReview) {
      await prisma.bidReview.upsert({
        where: { opportunityId: id },
        create: originalReview,
        update: {
          outcome: originalReview.outcome,
          summary: originalReview.summary,
          reviewedBy: originalReview.reviewedBy,
          reviewedByName: originalReview.reviewedByName,
        },
      });
    } else {
      await prisma.bidReview.deleteMany({ where: { opportunityId: id } });
    }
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
