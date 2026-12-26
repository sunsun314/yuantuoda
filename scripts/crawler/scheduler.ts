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
import {
  resetInterruptedCrawlerRuns,
  startCrawlerRun,
} from "../../lib/crawler-runner";

async function runDueCrawlers(dryRun: boolean): Promise<void> {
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

  // 各来源独立启动、独立运行，互不等待；即使某个来源耗时很长，也不影响其他来源。
  await Promise.all(
    configs.map(async (config) => {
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
        return;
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
        return;
      }

      console.error(
        `[crawler:scheduler] ${config.source} 失败：${result.error}`,
      );
    }),
  );
}

let ticking = false;

async function tick(dryRun: boolean): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    await runDueCrawlers(dryRun);
  } catch (error) {
    console.error("[crawler:scheduler] 执行失败", error);
  } finally {
    ticking = false;
  }
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const daemon =
    process.argv.includes("--daemon") ||
    process.env.CRAWLER_SCHEDULER_DAEMON === "1";

  if (!daemon) {
    await tick(dryRun);
    return;
  }

  if (!dryRun) {
    const resetCount = await resetInterruptedCrawlerRuns();
    if (resetCount > 0) {
      console.log(
        `[crawler:scheduler] 已重置 ${resetCount} 条上次异常中断的 RUNNING 采集记录`,
      );
    }
  }

  const intervalMs = Math.max(
    3_000,
    Number(process.env.CRAWLER_SCHEDULER_INTERVAL_MS ?? "10000") || 10_000,
  );
  console.log(
    `[crawler:scheduler] 常驻调度已启动，每 ${Math.round(intervalMs / 1000)} 秒检查一次到期任务`,
  );
  await tick(dryRun);

  await new Promise<void>((resolve) => {
    let stopping = false;
    const timer = setInterval(() => {
      void tick(dryRun);
    }, intervalMs);
    const stop = () => {
      if (stopping) return;
      stopping = true;
      clearInterval(timer);
      resolve();
    };
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
  });
}

main()
  .catch((error) => {
    console.error("[crawler:scheduler] 执行失败", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
