"use server";

/**
 * 爬虫运行记录查询（仅负责人/管理员）：
 * - 每轮开始/结束时间、来源、状态、扫描数、新增数；
 * - 新增标讯明细存 itemsJson，按轮次返回；
 * - 支持来源、状态筛选与分页。
 */
import { spawn } from "node:child_process";
import { mkdir, open } from "node:fs/promises";
import path from "node:path";

import type { Prisma } from "@prisma/client";

import { prisma } from "../db";
import { requireManager } from "../authz";
import { noticeSourceName } from "../dictionaries";
import type {
  ActionResult,
  CrawlRunItem,
  CrawlRunListItem,
  CrawlRunStatus,
  ListCrawlRunsParams,
  ListResult,
  TriggerCrawlerRunInput,
  TriggerCrawlerRunResult,
} from "../types";
import { writeLog } from "./log";

const STATUSES: CrawlRunStatus[] = [
  "RUNNING",
  "SUCCESS",
  "PARTIAL",
  "FAILED",
  "STOPPED",
  "NEED_MANUAL_LOGIN",
];

function parseItems(raw: string): CrawlRunItem[] {
  try {
    const value = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value
      .filter((item) => item && typeof item === "object")
      .map((item) => ({
        noticeId:
          item.noticeId === null || item.noticeId === undefined
            ? null
            : String(item.noticeId),
        externalId:
          typeof item.externalId === "string" ? item.externalId : null,
        title: typeof item.title === "string" ? item.title : "（无标题）",
        sourceUrl:
          typeof item.sourceUrl === "string" ? item.sourceUrl : null,
      }));
  } catch {
    return [];
  }
}

export async function listCrawlRuns(
  input: ListCrawlRunsParams,
): Promise<ActionResult<ListResult<CrawlRunListItem>>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  try {
    const page = Math.max(1, Math.trunc(Number(input.page ?? 1)) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Math.trunc(Number(input.pageSize ?? 20)) || 20),
    );
    const where: Prisma.CrawlRunWhereInput = {};
    if (input.source && input.source !== "ALL") where.source = input.source;
    if (input.status && input.status !== "ALL") {
      if (!STATUSES.includes(input.status)) {
        return { ok: false, code: "INVALID_INPUT", error: "状态筛选不合法" };
      }
      where.status = input.status;
    }

    const [total, rows] = await prisma.$transaction([
      prisma.crawlRun.count({ where }),
      prisma.crawlRun.findMany({
        where,
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const items: CrawlRunListItem[] = rows.map((row) => {
      const durationSeconds =
        row.finishedAt === null
          ? null
          : Math.max(
              0,
              Math.round(
                (row.finishedAt.getTime() - row.startedAt.getTime()) / 1000,
              ),
            );
      return {
        id: row.id.toString(),
        source: row.source,
        sourceLabel: noticeSourceName(row.source),
        startedAt: row.startedAt.toISOString(),
        finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
        durationSeconds,
        status: row.status as CrawlRunStatus,
        scannedCount: row.scannedCount,
        newCount: row.newCount,
        errorMessage: row.errorMessage,
        items: parseItems(row.itemsJson),
        createdAt: row.createdAt.toISOString(),
      };
    });

    return { ok: true, data: { items, total } };
  } catch (error) {
    console.error("[listCrawlRuns] 查询爬虫记录失败", error);
    return { ok: false, error: "爬虫记录查询失败，请稍后重试" };
  }
}


/** 手动触发一次采集：source → CLI 脚本。未接入的来源不开放。 */
const CRAWLER_SCRIPTS: Record<string, { script: string; label: string }> = {
  crecgec: {
    script: "scripts/crawler/crecgec.ts",
    label: "中国中铁采购电子商务平台",
  },
  crccep: { script: "scripts/crawler/crccep.ts", label: "中建云采" },
  daqihui: { script: "scripts/crawler/daqihui.ts", label: "大企汇" },
};

/** 同一进程内防止重复点击；跨进程由 crawl_run 状态兜底。 */
const runningTriggers = new Set<string>();

const STALE_RUN_MS = 10 * 60 * 1000;
/** 大企汇不限制每轮条数，单轮可能持续很久，用更长的运行判定窗口。 */
const DAQIHUI_STALE_RUN_MS = 6 * 60 * 60 * 1000;

export async function triggerCrawlerRun(
  input: TriggerCrawlerRunInput,
): Promise<ActionResult<TriggerCrawlerRunResult>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const source = typeof input.source === "string" ? input.source : "";
  const target = CRAWLER_SCRIPTS[source];
  if (!target) {
    return {
      ok: false,
      code: "UNSUPPORTED",
      error: "该来源尚未接入爬虫，暂不能触发采集",
    };
  }
  if (runningTriggers.has(source)) {
    return { ok: false, code: "RUNNING", error: "该来源正在触发，请稍候" };
  }

  const config = await prisma.crawlerConfig.findUnique({
    where: { source },
    select: { enabled: true, intervalMinutes: true, lastRunAt: true },
  });
  if (config && !config.enabled) {
    return { ok: false, code: "DISABLED", error: "该来源已停用，请先在爬虫管理中启用" };
  }
  if (config?.lastRunAt) {
    const minInterval = source === "crecgec" ? 30 : 1;
    const intervalMinutes = Math.max(minInterval, config.intervalMinutes || minInterval);
    const elapsed = Date.now() - config.lastRunAt.getTime();
    if (elapsed < intervalMinutes * 60_000) {
      const minutes = Math.ceil(
        (intervalMinutes * 60_000 - elapsed) / 60_000,
      );
      return {
        ok: false,
        code: "RATE_LIMITED",
        error: `距离上次采集不足 ${intervalMinutes} 分钟，请 ${minutes} 分钟后再试`,
      };
    }
  }

  const running = await prisma.crawlRun.findFirst({
    where: {
      source,
      status: "RUNNING",
      startedAt: {
        gte: new Date(
          Date.now() -
            (source === "daqihui" ? DAQIHUI_STALE_RUN_MS : STALE_RUN_MS),
        ),
      },
    },
    select: { id: true },
  });
  if (running) {
    return {
      ok: false,
      code: "RUNNING",
      error: "该来源已有采集任务在运行，请稍后刷新查看",
    };
  }

  const startedAt = new Date();
  const logDir = path.join(process.cwd(), ".data", "crawler-logs");
  await mkdir(logDir, { recursive: true });
  const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
  const logFile = path.join(logDir, `${source}-${stamp}.log`);

  const tsxBin = path.join(process.cwd(), "node_modules", ".bin", "tsx");
  const useXvfb = process.platform === "linux" && source === "crecgec";
  const command = useXvfb ? "xvfb-run" : tsxBin;
  const args = useXvfb ? ["-a", tsxBin, target.script] : [target.script];

  let child;
  try {
    const handle = await open(logFile, "a");
    child = spawn(command, args, {
      cwd: process.cwd(),
      env: process.env,
      detached: true,
      stdio: ["ignore", handle.fd, handle.fd],
    });
    await handle.close();
  } catch (error) {
    console.error("[triggerCrawlerRun] 启动失败", error);
    return { ok: false, error: "采集进程启动失败，请查看服务器日志" };
  }

  runningTriggers.add(source);
  child.once("exit", () => runningTriggers.delete(source));
  child.once("error", (error) => {
    runningTriggers.delete(source);
    console.error("[triggerCrawlerRun] 进程错误", error);
  });
  child.unref();

  try {
    await writeLog({
      userId: guard.actor.id,
      userName: guard.actor.displayName,
      action: "crawler.trigger",
      bizType: "SYSTEM",
      bizId: null,
      summary: `手动触发爬虫：${target.label}`,
      after: {
        source,
        logFile: path.relative(process.cwd(), logFile),
        startedAt: startedAt.toISOString(),
      },
    });
  } catch (error) {
    console.warn("[triggerCrawlerRun] 写日志失败", error);
  }

  return {
    ok: true,
    data: {
      source,
      logFile: path.relative(process.cwd(), logFile),
      startedAt: startedAt.toISOString(),
    },
  };
}
