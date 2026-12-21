/**
 * 清理爬虫入库的数据（不可恢复）。
 *
 * 默认清理全部爬虫来源：crecgec / crccep / daqihui
 * 可指定来源：
 *   npm run data:clear-crawled -- --source=daqihui
 *
 * 会删除：
 * - 对应来源的 opportunity（级联报价、审批、AI 解析任务、成交复盘）；
 * - 这些 opportunity 的 ai_run；
 * - 对应来源的 crawl_run；
 * - 这些 opportunity 的附件/生成文件（仅限 storage 中对应 key）；
 * - 相关的操作日志（爬虫触发/调度、解析、AI 筛选、机会相关日志）；
 * - 基于历史案例生成的成交反馈 AI 建议。
 *
 * 保留：用户、供应商、公司、Skill、报价模板、爬虫配置（仅重置 lastRunAt / nextRunAt）。
 */
import { prisma } from "../lib/db";
import { readFiles } from "../lib/mappers";
import { removeStorageFile, toStorageKey } from "../lib/storage";

function parseSourceArg(): string[] {
  const arg = process.argv.slice(2).find((item) => item.startsWith("--source="));
  if (!arg) return ["crecgec", "crccep", "daqihui"];
  const source = arg.slice("--source=".length).trim();
  return source ? [source] : ["crecgec", "crccep", "daqihui"];
}

async function main(): Promise<void> {
  const sources = parseSourceArg();
  const rows = await prisma.opportunity.findMany({
    where: { source: { in: sources } },
    select: { id: true, source: true, externalId: true, files: true, bidFiles: true },
  });

  const ids = rows.map((row) => row.id);
  const storageKeys = new Set<string>();
  for (const row of rows) {
    for (const file of [...readFiles(row.files), ...readFiles(row.bidFiles)]) {
      const key = toStorageKey(file.path);
      if (key) storageKeys.add(key);
    }
  }

  const result = await prisma.$transaction(async (tx) => {
    const aiRuns = ids.length
      ? await tx.aiRun.deleteMany({
          where: { objectType: "OPPORTUNITY", objectId: { in: ids.map(String) } },
        })
      : { count: 0 };

    const logs = await tx.operationLog.deleteMany({
      where: {
        OR: [
          ...(ids.length ? [{ bizType: "OPPORTUNITY", bizId: { in: ids } }] : []),
          {
            action: {
              in: [
                "crawler.trigger",
                "crawler.schedule",
                "crawler.config.update",
                "ai.parse_document",
                "crawl.crecgec",
                "crawl.crccep",
                "crawl.daqihui",
              ],
            },
          },
        ],
      },
    });

    const opportunities = ids.length
      ? await tx.opportunity.deleteMany({ where: { id: { in: ids } } })
      : { count: 0 };

    const runs = await tx.crawlRun.deleteMany({
      where: { source: { in: sources } },
    });

    const advice = await tx.bidReviewAdvice.deleteMany({});

    const configs = await tx.crawlerConfig.updateMany({
      where: { source: { in: sources } },
      data: { lastRunAt: null, nextRunAt: null },
    });

    return {
      opportunities: opportunities.count,
      aiRuns: aiRuns.count,
      logs: logs.count,
      runs: runs.count,
      advice: advice.count,
      configs: configs.count,
    };
  });

  let removedFiles = 0;
  for (const key of storageKeys) {
    try {
      await removeStorageFile(key);
      removedFiles += 1;
    } catch {
      // 文件不存在或已被清理时忽略
    }
  }

  console.log("[data:clear-crawled] 清理完成");
  console.log(`  来源                = ${sources.join(", ")}`);
  console.log(`  标讯 opportunity    = ${result.opportunities}`);
  console.log(`  AI 记录 ai_run      = ${result.aiRuns}`);
  console.log(`  爬虫运行 crawl_run  = ${result.runs}`);
  console.log(`  操作日志            = ${result.logs}`);
  console.log(`  成交复盘建议        = ${result.advice}`);
  console.log(`  爬虫配置重置        = ${result.configs}`);
  console.log(`  存储文件            = ${removedFiles}`);

  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error("[data:clear-crawled] 清理失败：", error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
