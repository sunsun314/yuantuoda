/**
 * 回填招标编号：
 * - 将“编号 + 名称”的标题拆成 tenderCode + 清理后的名称；
 * - 未立项记录的非 BID- projectCode 复制到 tenderCode；
 * - 可重复执行。
 *
 * 用法：npx tsx --env-file=.env scripts/backfill-tender-code.ts
 */
import { prisma } from "../lib/db";
import {
  extractTenderCodeFromText,
  splitTenderTitle,
} from "../lib/tender-title";

async function main(): Promise<void> {
  const rows = await prisma.opportunity.findMany({
    select: {
      id: true,
      title: true,
      projectCode: true,
      tenderCode: true,
      source: true,
      rawText: true,
    },
    orderBy: { id: "asc" },
  });

  let updated = 0;
  for (const row of rows) {
    const fallbackCode =
      row.tenderCode ??
      (row.projectCode && !row.projectCode.startsWith("BID-")
        ? row.projectCode
        : null) ??
      (row.source === "crecgec" ? extractTenderCodeFromText(row.rawText) : null);
    const parts = splitTenderTitle(row.title, fallbackCode);
    if (parts.title === row.title && parts.tenderCode === row.tenderCode) continue;
    await prisma.opportunity.update({
      where: { id: row.id },
      data: {
        title: parts.title,
        tenderCode: parts.tenderCode,
      },
    });
    updated += 1;
  }

  console.log(`[backfill-tender-code] 共扫描 ${rows.length} 条，更新 ${updated} 条`);
}

main()
  .catch((error) => {
    console.error("[backfill-tender-code] 失败", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
