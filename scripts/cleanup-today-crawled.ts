/**
 * 按日期清理爬虫当天入库的数据和文件（默认只预演，不实际删除）。
 *
 * 用法：
 *   npm run data:clear-crawled-today
 *   npm run data:clear-crawled-today -- --execute
 *   npm run data:clear-crawled-today -- --date=2026-12-23 --execute
 *   npm run data:clear-crawled-today -- --source=crecgec --execute
 *   npm run data:clear-crawled-today -- --source=crecgec,crccep,daqihui --execute
 *
 * 清理范围（默认全部爬虫来源：crecgec / crccep / daqihui）：
 * - 指定日期（Asia/Shanghai）创建的 opportunity 及其级联报价、审批、成交复盘、AI解析任务；
 * - 这些 opportunity 关联的 ai_run；
 * - 指定日期的 crawl_run；
 * - 这些 opportunity 的操作日志，以及当天的爬虫/解析相关日志；
 * - 关联的 opportunity.files / bidFiles 物理文件；
 * - 爬虫来源目录下当天生成但未被任何剩余 opportunity 引用的孤儿文件；
 * - 重置受影响来源的 crawler_config.lastRunAt / nextRunAt，便于当天重新采集；
 * - 清理当天生成的成交复盘 AI 建议。
 *
 * 保留：用户、供应商、公司、Skill、报价模板、爬虫配置本身、历史日期数据。
 */
import { readdir, stat } from "node:fs/promises";
import path from "node:path";

import { prisma } from "../lib/db";
import { readFiles } from "../lib/mappers";
import { STORAGE_ROOT, removeStorageFile, toStorageKey } from "../lib/storage";

const ALL_CRAWLED_SOURCES = ["crecgec", "crccep", "daqihui"] as const;
const CRAWLER_LOG_ACTIONS = [
  "crawl.crecgec",
  "crawl.crccep",
  "crawl.daqihui",
  "crawler.trigger",
  "crawler.schedule",
  "crawler.config.update",
  "ai.parse_document",
];

function argValue(prefix: string): string | null {
  const arg = process.argv.slice(2).find((item) => item.startsWith(prefix));
  return arg ? arg.slice(prefix.length).trim() : null;
}

function shanghaiDateString(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function resolveDate(): { date: string; start: Date; end: Date } {
  const input = argValue("--date=");
  const date = input || shanghaiDateString(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`日期格式不正确：${date}，应使用 YYYY-MM-DD`);
  }
  const start = new Date(`${date}T00:00:00+08:00`);
  if (!Number.isFinite(start.getTime())) {
    throw new Error(`日期无效：${date}`);
  }
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { date, start, end };
}

function resolveSources(): string[] {
  const raw = argValue("--source=");
  if (!raw || raw === "all") return [...ALL_CRAWLED_SOURCES];
  const values = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const invalid = values.filter(
    (value) => !ALL_CRAWLED_SOURCES.includes(value as (typeof ALL_CRAWLED_SOURCES)[number]),
  );
  if (invalid.length > 0 || values.length === 0) {
    throw new Error(
      `来源不正确：${raw}；可选值：all、${ALL_CRAWLED_SOURCES.join("、")}`,
    );
  }
  return [...new Set(values)];
}

function collectFileKeys(
  rows: Array<{ files: string; bidFiles: string }>,
): Set<string> {
  const keys = new Set<string>();
  for (const row of rows) {
    for (const file of [...readFiles(row.files), ...readFiles(row.bidFiles)]) {
      const key = toStorageKey(file.path);
      if (key) keys.add(key);
    }
  }
  return keys;
}

async function walkFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

async function findTodayOrphanFiles(
  sources: string[],
  start: Date,
  end: Date,
  protectedKeys: Set<string>,
): Promise<string[]> {
  const orphans: string[] = [];
  for (const source of sources) {
    const sourceDir = path.join(STORAGE_ROOT, source);
    const files = await walkFiles(sourceDir);
    for (const filePath of files) {
      const info = await stat(filePath).catch(() => null);
      if (!info?.isFile()) continue;
      if (info.mtimeMs < start.getTime() || info.mtimeMs >= end.getTime()) continue;
      const relative = path.relative(STORAGE_ROOT, filePath).split(path.sep).join("/");
      if (protectedKeys.has(relative)) continue;
      orphans.push(relative);
    }
  }
  return orphans;
}

async function main(): Promise<void> {
  const execute = process.argv.includes("--execute");
  const skipOrphan = process.argv.includes("--no-orphan-files");
  const { date, start, end } = resolveDate();
  const sources = resolveSources();

  const rows = await prisma.opportunity.findMany({
    where: {
      source: { in: sources },
      createdAt: { gte: start, lt: end },
    },
    select: {
      id: true,
      source: true,
      title: true,
      externalId: true,
      files: true,
      bidFiles: true,
      createdAt: true,
    },
    orderBy: { id: "asc" },
  });
  const ids = rows.map((row) => row.id);

  const deleteKeys = collectFileKeys(rows);
  const remainingRows = ids.length
    ? await prisma.opportunity.findMany({
        where: { id: { notIn: ids } },
        select: { files: true, bidFiles: true },
      })
    : await prisma.opportunity.findMany({
        select: { files: true, bidFiles: true },
      });
  const protectedKeys = collectFileKeys(remainingRows);
  // 孤儿文件只统计未被删除行引用、也未被剩余数据引用的当天文件
  const orphanKeys = skipOrphan
    ? []
    : await findTodayOrphanFiles(
        sources,
        start,
        end,
        new Set([...protectedKeys, ...deleteKeys]),
      );
  const allFileKeys = new Set([...deleteKeys, ...orphanKeys]);

  const runs = await prisma.crawlRun.findMany({
    where: { source: { in: sources }, startedAt: { gte: start, lt: end } },
    select: { id: true, source: true, startedAt: true, newCount: true, status: true },
    orderBy: { id: "asc" },
  });
  const aiJobs = ids.length
    ? await prisma.aiParseJob.count({ where: { opportunityId: { in: ids } } })
    : 0;
  const quotes = ids.length
    ? await prisma.supplierQuote.count({ where: { opportunityId: { in: ids } } })
    : 0;
  const approvals = ids.length
    ? await prisma.approval.count({ where: { opportunityId: { in: ids } } })
    : 0;
  const aiRuns = ids.length
    ? await prisma.aiRun.count({
        where: { objectType: "OPPORTUNITY", objectId: { in: ids.map(String) } },
      })
    : 0;
  const logWhere = {
    OR: [
      ...(ids.length ? [{ bizType: "OPPORTUNITY", bizId: { in: ids } }] : []),
      {
        createdAt: { gte: start, lt: end },
        action: { in: CRAWLER_LOG_ACTIONS },
      },
    ],
  };
  const logs = await prisma.operationLog.count({ where: logWhere });
  const advice = await prisma.bidReviewAdvice.count({
    where: { createdAt: { gte: start, lt: end } },
  });

  console.log(`[cleanup-today] 日期范围：${date} 00:00:00 ~ 次日 00:00:00（Asia/Shanghai）`);
  console.log(`[cleanup-today] 爬虫来源：${sources.join(", ")}`);
  console.log(`[cleanup-today] 存储根目录：${STORAGE_ROOT}`);
  console.log(`[cleanup-today] 待清理 opportunity：${rows.length} 条`);
  for (const row of rows.slice(0, 30)) {
    console.log(
      `  - #${row.id} [${row.source}] ${row.title.slice(0, 48)}（${row.createdAt.toISOString()}）`,
    );
  }
  if (rows.length > 30) console.log(`  ... 其余 ${rows.length - 30} 条按 id 一并处理`);
  console.log(`[cleanup-today] 关联子数据：报价 ${quotes} 条、审批 ${approvals} 条、AI解析任务 ${aiJobs} 条`);
  console.log(`[cleanup-today] 待清理 ai_run：${aiRuns} 条`);
  console.log(`[cleanup-today] 当天 crawl_run：${runs.length} 条`);
  console.log(`[cleanup-today] 待清理操作日志：${logs} 条`);
  console.log(`[cleanup-today] 当天成交复盘建议：${advice} 条`);
  console.log(
    `[cleanup-today] 待清理文件：${deleteKeys.size} 个（引用文件） + ${orphanKeys.length} 个（当天孤儿文件） = ${allFileKeys.size} 个`,
  );

  if (!execute) {
    console.log("[cleanup-today] 当前为预演模式，未删除任何数据和文件。");
    console.log("[cleanup-today] 确认无误后追加 --execute 执行删除。");
    return;
  }

  const affectedSources = [...new Set([...rows.map((row) => row.source), ...runs.map((run) => run.source)])];
  const result = await prisma.$transaction(async (tx) => {
    const deletedAiRuns = ids.length
      ? await tx.aiRun.deleteMany({
          where: { objectType: "OPPORTUNITY", objectId: { in: ids.map(String) } },
        })
      : { count: 0 };
    const deletedLogs = await tx.operationLog.deleteMany({ where: logWhere });
    const deletedOpportunities = ids.length
      ? await tx.opportunity.deleteMany({ where: { id: { in: ids } } })
      : { count: 0 };
    const deletedRuns = await tx.crawlRun.deleteMany({
      where: { source: { in: sources }, startedAt: { gte: start, lt: end } },
    });
    const deletedAdvice = await tx.bidReviewAdvice.deleteMany({
      where: { createdAt: { gte: start, lt: end } },
    });
    const resetConfigs = affectedSources.length
      ? await tx.crawlerConfig.updateMany({
          where: { source: { in: affectedSources } },
          data: { lastRunAt: null, nextRunAt: null },
        })
      : { count: 0 };
    return {
      deletedAiRuns: deletedAiRuns.count,
      deletedLogs: deletedLogs.count,
      deletedOpportunities: deletedOpportunities.count,
      deletedRuns: deletedRuns.count,
      deletedAdvice: deletedAdvice.count,
      resetConfigs: resetConfigs.count,
    };
  });

  let deletedFiles = 0;
  let failedFiles = 0;
  for (const key of allFileKeys) {
    try {
      await removeStorageFile(key);
      deletedFiles += 1;
    } catch (error) {
      failedFiles += 1;
      console.warn(
        `[cleanup-today] 删除文件失败：${key}`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  console.log("[cleanup-today] 清理完成");
  console.log(`  opportunity      = ${result.deletedOpportunities}`);
  console.log(`  ai_run           = ${result.deletedAiRuns}`);
  console.log(`  crawl_run        = ${result.deletedRuns}`);
  console.log(`  operation_log    = ${result.deletedLogs}`);
  console.log(`  bid_review_advice= ${result.deletedAdvice}`);
  console.log(`  crawler_config   = ${result.resetConfigs}（已重置 lastRunAt / nextRunAt）`);
  console.log(`  删除文件         = ${deletedFiles}，失败 ${failedFiles}`);
}

main()
  .catch((error) => {
    console.error("[cleanup-today] 执行失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
