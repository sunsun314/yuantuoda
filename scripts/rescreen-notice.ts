/**
 * 重新执行指定标讯的 AI 筛选，并打印保证金相关字段前后变化。
 *
 * 用法：
 *   npx tsx --env-file=.env scripts/rescreen-notice.ts 13905
 *   npx tsx --env-file=.env scripts/rescreen-notice.ts 13905 13906
 */
import { prisma } from "../lib/db";
import { screenNotice } from "../lib/actions/notice-screening";
import { readParsed } from "../lib/mappers";

function depositSummary(raw: string | null, column: boolean | null) {
  const fields = readParsed(raw)?.fields ?? {};
  return {
    depositRequiredColumn: column,
    depositMentioned: fields.depositMentioned ?? null,
    depositAmount: fields.depositAmount ?? null,
    depositRequired: fields.depositRequired ?? null,
  };
}

async function main(): Promise<void> {
  const ids = process.argv
    .slice(2)
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0);
  if (ids.length === 0) {
    console.log("用法：npx tsx --env-file=.env scripts/rescreen-notice.ts <noticeId> [...]");
    return;
  }

  for (const id of ids) {
    const before = await prisma.opportunity.findUnique({
      where: { id },
      select: {
        id: true,
        source: true,
        title: true,
        depositRequired: true,
        parsedJson: true,
      },
    });
    if (!before) {
      console.log(`#${id} 不存在`);
      continue;
    }
    const beforeParsed = readParsed(before.parsedJson);
    console.log(`\n#${id} ${before.title}`);
    console.log("before:", {
      source: before.source,
      aiScreening: beforeParsed?.aiScreening ?? null,
      screeningReason: beforeParsed?.screeningReason ?? null,
      ...depositSummary(before.parsedJson, before.depositRequired),
    });

    const result = await screenNotice({ noticeId: id });
    if (!result.ok) {
      console.log(`#${id} 重新筛选失败：${result.error}`);
      continue;
    }

    const after = await prisma.opportunity.findUnique({
      where: { id },
      select: { depositRequired: true, parsedJson: true },
    });
    const afterParsed = readParsed(after?.parsedJson);
    console.log("after:", {
      result: {
        status: result.data.status,
        source: result.data.source,
        model: result.data.model,
        reason: result.data.reason,
      },
      ...depositSummary(after?.parsedJson ?? null, after?.depositRequired ?? null),
    });
  }
}

main()
  .catch((error) => {
    console.error("[rescreen-notice] 执行失败", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
