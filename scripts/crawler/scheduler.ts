/**
 * 爬虫定时调度入口（独立轻量进程 / systemd timer 每分钟触发一次）：
 * - 只负责查询到期配置并调用统一触发核心 startCrawlerRun；
 * - 来源校验、每日时段、并发检查、nextRunAt 原子认领、进程启动均复用 lib/crawler-runner.ts；
 * - 与 Web 手动触发共用同一套触发逻辑和资源隔离方式。
 *
 * 用法：
 *   npm run crawler:scheduler
 *   npm run crawler:scheduler -- --dry-run
 */
import { prisma } from "../../lib/db";
import { startCrawlerRun } from "../../lib/crawler-runner";

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const now = new Date();
  const configs = await prisma.crawlerConfig.findMany({
    where: {
      enabled: true,
      scheduleEnabled: true,
      OR: [{ nextRunAt: { lte: now } }, { nextRunAt: null }],
    },
    orderBy: { source: "asc" },
  });

  if (configs.length === 0) {
    console.log("[crawler:scheduler] 没有到期的采集任务");
    return;
  }

  for (const config of configs) {
    const result = await startCrawlerRun({
      source: config.source,
      trigger: "SCHEDULE",
      dryRun,
    });
    if (result.ok) {
      console.log(
        `[crawler:scheduler] ${dryRun ? "[dry-run] 将触发" : "已触发"} ${result.data.label}，下次计划 ${result.data.nextRunAt ?? "无"}${
          result.data.logFile ? `，日志 ${result.data.logFile}` : ""
        }`,
      );
      continue;
    }

    if (
      result.code === "OUTSIDE_WINDOW" ||
      result.code === "RUNNING" ||
      result.code === "NOT_DUE" ||
      result.code === "ALREADY_CLAIMED" ||
      result.code === "SCHEDULE_DISABLED"
    ) {
      console.log(
        `[crawler:scheduler] ${config.source} 跳过：${result.error}`,
      );
      continue;
    }

    console.error(
      `[crawler:scheduler] ${config.source} 失败：${result.error}`,
    );
  }
}

main()
  .catch((error) => {
    console.error("[crawler:scheduler] 执行失败", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
