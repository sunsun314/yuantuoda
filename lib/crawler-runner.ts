/**
 * 爬虫统一触发核心。
 *
 * 手动触发（Web Server Action）和定时调度（scripts/crawler/scheduler.ts）都调用这里：
 * - 统一来源校验、启用状态、频率/时段、运行中任务检查；
 * - 定时触发用 nextRunAt 原子认领，手动触发同步推进 nextRunAt，避免重复运行；
 * - 统一生成日志文件并 spawn 独立爬虫进程（不占用 Web 进程资源）。
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, open } from "node:fs/promises";
import { uptime } from "node:os";
import path from "node:path";

import { prisma } from "./db";
import { computeNextCrawlRun, isWithinDailyWindow } from "./crawler-schedule";
import type { ActionResult } from "./types";

export type CrawlerTriggerMode = "MANUAL" | "SCHEDULE";

export interface CrawlerSourceRunnerMeta {
  script: string;
  label: string;
  /** 判定 RUNNING 记录是否过期，避免脚本异常退出后长期锁死 */
  staleMs: number;
  /** 手动触发最小间隔（分钟） */
  minManualIntervalMinutes: number;
  /** 定时触发时是否跳过脚本内部 lastRunAt 频率检查 */
  forceRunWhenScheduled?: boolean;
}

export const CRAWLER_RUNNER_SOURCES: Record<string, CrawlerSourceRunnerMeta> = {
  crecgec: {
    script: "scripts/crawler/crecgec.ts",
    label: "鲁班网",
    staleMs: 30 * 60 * 1000,
    minManualIntervalMinutes: 30,
    forceRunWhenScheduled: true,
  },
  crccep: {
    script: "scripts/crawler/crccep.ts",
    label: "铁建云链",
    staleMs: 60 * 60 * 1000,
    minManualIntervalMinutes: 1,
  },
  daqihui: {
    script: "scripts/crawler/daqihui.ts",
    label: "大企汇",
    staleMs: 6 * 60 * 60 * 1000,
    minManualIntervalMinutes: 1,
  },
};

const RETRY_DELAY_MINUTES = 5;

/** 同时运行的爬虫来源上限，默认 2；可用 CRAWLER_MAX_CONCURRENCY 调整。 */
export function getCrawlerMaxConcurrency(): number {
  const raw = Number(process.env.CRAWLER_MAX_CONCURRENCY ?? "2");
  if (!Number.isFinite(raw) || raw < 1) return 2;
  return Math.min(4, Math.max(1, Math.trunc(raw)));
}

/**
 * 调度器启动时清理上次异常退出/重启遗留的 RUNNING 记录，
 * 避免某个来源（尤其大企汇）长时间被旧的 RUNNING 锁挡住。
 */
export async function resetInterruptedCrawlerRuns(): Promise<number> {
  try {
    const now = new Date();
    const result = await prisma.crawlRun.updateMany({
      where: { status: "RUNNING" },
      data: {
        status: "FAILED",
        finishedAt: now,
        errorMessage: "调度器重启，原采集任务已中断",
      },
    });
    return result.count;
  } catch (error) {
    console.warn("[crawler-runner] 重置遗留 RUNNING 记录失败", error);
    return 0;
  }
}

/** 同一 Node 进程内防止重复触发（跨进程由 nextRunAt 认领与 RUNNING 记录兜底）。 */
const inProcessTriggers = new Set<string>();

export interface StartCrawlerRunInput {
  source: string;
  trigger: CrawlerTriggerMode;
  actor?: { id: number | null; name: string } | null;
  /** 只检查并返回计划，不写库、不启动进程 */
  dryRun?: boolean;
}

export interface StartCrawlerRunData {
  source: string;
  label: string;
  trigger: CrawlerTriggerMode;
  logFile: string;
  startedAt: string;
  nextRunAt: string | null;
}

function buildNextRun(
  config: {
    intervalMinutes: number;
    dailyStart: string | null;
    dailyEnd: string | null;
    enabled: boolean;
    scheduleEnabled: boolean;
  } | null,
  now: Date,
): Date | null {
  if (!config) return null;
  return computeNextCrawlRun(
    now,
    config.intervalMinutes,
    config.dailyStart,
    config.dailyEnd,
    config.enabled && config.scheduleEnabled,
  );
}

async function spawnCrawlerProcess(
  source: string,
  meta: CrawlerSourceRunnerMeta,
  trigger: CrawlerTriggerMode,
): Promise<{ logFile: string; child: ChildProcess }> {
  const logDir = path.join(process.cwd(), ".data", "crawler-logs");
  await mkdir(logDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const logFile = path.join(logDir, `${source}-${stamp}.log`);
  const tsxBin = path.join(process.cwd(), "node_modules", ".bin", "tsx");
  const useXvfb = process.platform === "linux" && source === "crecgec";
  const command = useXvfb ? "xvfb-run" : tsxBin;
  const args = useXvfb ? ["-a", tsxBin, meta.script] : [meta.script];

  const env = { ...process.env };
  if (trigger === "SCHEDULE" && meta.forceRunWhenScheduled) {
    // 调度器已控制 nextRunAt/间隔，避免脚本内部再用旧 lastRunAt 二次拦截。
    env.CRECGEC_FORCE_RUN = "1";
  }

  const handle = await open(logFile, "a");
  try {
    const child = spawn(command, args, {
      cwd: process.cwd(),
      env,
      detached: true,
      stdio: ["ignore", handle.fd, handle.fd],
    });
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", () => resolve());
      child.once("error", reject);
    });
    child.unref();
    return { logFile: path.relative(process.cwd(), logFile), child };
  } finally {
    await handle.close();
  }
}

async function recordFailedStart(
  source: string,
  trigger: CrawlerTriggerMode,
  startedAt: Date,
  message: string,
): Promise<void> {
  await prisma.crawlRun
    .create({
      data: {
        source,
        startedAt,
        finishedAt: new Date(),
        status: "FAILED",
        scannedCount: 0,
        newCount: 0,
        itemsJson: "[]",
        errorMessage: `${trigger === "SCHEDULE" ? "定时调度" : "手动触发"}启动失败：${message}`.slice(
          0,
          500,
        ),
      },
    })
    .catch(() => undefined);
}

async function writeTriggerLog(input: {
  source: string;
  label: string;
  trigger: CrawlerTriggerMode;
  actor?: { id: number | null; name: string } | null;
  logFile: string;
  startedAt: Date;
  nextRunAt: Date | null;
}): Promise<void> {
  const isManual = input.trigger === "MANUAL";
  await prisma.operationLog
    .create({
      data: {
        userId: input.actor?.id ?? null,
        userName: input.actor?.name ?? "定时调度",
        action: isManual ? "crawler.trigger" : "crawler.schedule",
        bizType: "SYSTEM",
        bizId: null,
        summary: `${isManual ? "手动" : "定时"}触发爬虫：${input.label}`,
        afterJson: JSON.stringify({
          source: input.source,
          trigger: input.trigger,
          logFile: input.logFile,
          startedAt: input.startedAt.toISOString(),
          nextRunAt: input.nextRunAt?.toISOString() ?? null,
        }),
      },
    })
    .catch((error) => {
      console.warn("[crawler-runner] 写操作日志失败", error);
    });
}

export async function startCrawlerRun(
  input: StartCrawlerRunInput,
): Promise<ActionResult<StartCrawlerRunData>> {
  const source = typeof input.source === "string" ? input.source.trim() : "";
  const meta = CRAWLER_RUNNER_SOURCES[source];
  if (!meta) {
    return {
      ok: false,
      code: "UNSUPPORTED",
      error: "该来源尚未接入爬虫，暂不能触发采集",
    };
  }
  const maxConcurrency = getCrawlerMaxConcurrency();
  if (inProcessTriggers.has(source)) {
    return { ok: false, code: "RUNNING", error: "该来源正在触发，请稍候" };
  }
  if (inProcessTriggers.size >= maxConcurrency) {
    return {
      ok: false,
      code: "RUNNING",
      error: `已有 ${inProcessTriggers.size} 个爬虫正在运行（并发上限 ${maxConcurrency}），请稍候`,
    };
  }

  const trigger = input.trigger;
  const dryRun = Boolean(input.dryRun);
  const now = new Date();

  // 控制全局并发来源数，避免多个 Chromium 同时启动导致内存压力；按各来源的 staleMs 判断有效 RUNNING。
  const otherSourceConditions = Object.entries(CRAWLER_RUNNER_SOURCES)
    .filter(([otherSource]) => otherSource !== source)
    .map(([otherSource, meta]) => ({
      source: otherSource,
      startedAt: { gte: new Date(now.getTime() - meta.staleMs) },
    }));
  const activeOtherRuns =
    otherSourceConditions.length > 0
      ? await prisma.crawlRun.findMany({
          where: {
            status: "RUNNING",
            OR: otherSourceConditions,
          },
          select: { source: true },
          orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        })
      : [];
  const activeOtherSources = [
    ...new Set(activeOtherRuns.map((run) => run.source)),
  ];
  if (activeOtherSources.length >= maxConcurrency) {
    return {
      ok: false,
      code: "RUNNING",
      error: `已有 ${activeOtherSources.length} 个其他来源爬虫正在运行（并发上限 ${maxConcurrency}：${activeOtherSources.join("、")}），请稍候`,
    };
  }

  const config = await prisma.crawlerConfig.findUnique({
    where: { source },
    select: {
      id: true,
      enabled: true,
      scheduleEnabled: true,
      intervalMinutes: true,
      dailyStart: true,
      dailyEnd: true,
      lastRunAt: true,
      nextRunAt: true,
    },
  });

  if (config && !config.enabled) {
    return {
      ok: false,
      code: "DISABLED",
      error: "该来源已停用，请先在爬虫管理中启用",
    };
  }

  if (trigger === "SCHEDULE") {
    if (!config || !config.scheduleEnabled) {
      return {
        ok: false,
        code: "SCHEDULE_DISABLED",
        error: "该来源未启用定时调度",
      };
    }
    if (!isWithinDailyWindow(now, config.dailyStart, config.dailyEnd)) {
      const next = buildNextRun(config, now);
      if (!dryRun && next) {
        await prisma.crawlerConfig.updateMany({
          where: { id: config.id, nextRunAt: config.nextRunAt },
          data: { nextRunAt: next },
        });
      }
      return {
        ok: false,
        code: "OUTSIDE_WINDOW",
        error: `不在每日运行时段，顺延到 ${next?.toISOString() ?? "无"}`,
      };
    }
    if (config.nextRunAt && config.nextRunAt.getTime() > now.getTime()) {
      return {
        ok: false,
        code: "NOT_DUE",
        error: `未到下次运行时间（${config.nextRunAt.toISOString()}）`,
      };
    }
  } else if (config?.lastRunAt) {
    const minInterval = meta.minManualIntervalMinutes;
    const intervalMinutes = Math.max(
      minInterval,
      config.intervalMinutes || minInterval,
    );
    const elapsed = now.getTime() - config.lastRunAt.getTime();
    if (elapsed < intervalMinutes * 60_000) {
      // 仅手动触发：上一次任务失败且没有采集到任何新增记录时，允许立即重试；
      // 自动调度仍严格按 nextRunAt 时间执行。
      const latestRun = await prisma.crawlRun.findFirst({
        where: { source },
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        select: { status: true, newCount: true },
      });
      const lastFailedWithoutRecords =
        latestRun?.status === "FAILED" && (latestRun.newCount ?? 0) === 0;
      if (!lastFailedWithoutRecords) {
        const minutes = Math.ceil(
          (intervalMinutes * 60_000 - elapsed) / 60_000,
        );
        return {
          ok: false,
          code: "RATE_LIMITED",
          error: `距离上次采集不足 ${intervalMinutes} 分钟，请 ${minutes} 分钟后再试`,
        };
      }
      console.log(
        `[crawler-runner] ${source} 上一次任务失败且新增记录为 0，手动触发跳过间隔限制`,
      );
    }
  }

  // 系统重启后，上次开机遗留的 RUNNING 记录不可能仍在运行，直接标记为中断。
  const bootAt = new Date(now.getTime() - Math.round(uptime() * 1000));
  await prisma.crawlRun
    .updateMany({
      where: {
        source,
        status: "RUNNING",
        startedAt: { lt: bootAt },
      },
      data: {
        status: "FAILED",
        finishedAt: now,
        errorMessage: "服务器重启导致采集任务中断",
      },
    })
    .catch(() => undefined);

  const running = await prisma.crawlRun.findFirst({
    where: {
      source,
      status: "RUNNING",
      startedAt: { gte: new Date(now.getTime() - meta.staleMs) },
    },
    select: { id: true },
  });
  if (running) {
    if (trigger === "SCHEDULE" && config && !dryRun) {
      const retry = computeNextCrawlRun(
        now,
        RETRY_DELAY_MINUTES,
        config.dailyStart,
        config.dailyEnd,
        true,
      );
      if (retry) {
        await prisma.crawlerConfig.updateMany({
          where: { id: config.id, nextRunAt: config.nextRunAt },
          data: { nextRunAt: retry },
        });
      }
    }
    return {
      ok: false,
      code: "RUNNING",
      error: `该来源已有采集任务在运行（#${running.id}），请稍后刷新查看`,
    };
  }

  const nextRunAt = buildNextRun(config, now);

  if (dryRun) {
    return {
      ok: true,
      data: {
        source,
        label: meta.label,
        trigger,
        logFile: "",
        startedAt: now.toISOString(),
        nextRunAt: nextRunAt?.toISOString() ?? null,
      },
    };
  }

  if (trigger === "SCHEDULE") {
    if (!config) {
      return {
        ok: false,
        code: "NOT_CONFIGURED",
        error: "缺少爬虫配置，无法定时调度",
      };
    }
    const claim = await prisma.crawlerConfig.updateMany({
      where: {
        id: config.id,
        enabled: true,
        scheduleEnabled: true,
        nextRunAt: config.nextRunAt,
      },
      data: { nextRunAt },
    });
    if (claim.count === 0) {
      return {
        ok: false,
        code: "ALREADY_CLAIMED",
        error: "任务已被其他调度实例认领，跳过",
      };
    }
  } else if (config) {
    // 手动触发也推进 nextRunAt，避免定时器在刚跑完后立刻再次触发。
    await prisma.crawlerConfig
      .update({
        where: { id: config.id },
        data: { nextRunAt },
      })
      .catch(() => undefined);
  }

  let spawned: { logFile: string; child: ChildProcess };
  try {
    spawned = await spawnCrawlerProcess(source, meta, trigger);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[crawler-runner] 启动爬虫进程失败", error);
    await recordFailedStart(source, trigger, now, message);
    return { ok: false, error: "采集进程启动失败，请查看服务器日志" };
  }

  inProcessTriggers.add(source);
  spawned.child.once("exit", () => inProcessTriggers.delete(source));
  spawned.child.once("error", (error) => {
    inProcessTriggers.delete(source);
    console.error("[crawler-runner] 爬虫进程错误", error);
  });

  await writeTriggerLog({
    source,
    label: meta.label,
    trigger,
    actor: input.actor ?? null,
    logFile: spawned.logFile,
    startedAt: now,
    nextRunAt,
  });

  return {
    ok: true,
    data: {
      source,
      label: meta.label,
      trigger,
      logFile: spawned.logFile,
      startedAt: now.toISOString(),
      nextRunAt: nextRunAt?.toISOString() ?? null,
    },
  };
}
