/**
 * 删除大企汇单条采集记录及其关联数据/文件（默认预演，不实际删除）。
 *
 * 用法：
 *   npm run data:delete-daqihui -- --id=1543
 *   npm run data:delete-daqihui -- --id=1543 --execute
 *   npm run data:delete-daqihui -- --external-id=20261222006226260220562733765 --execute
 *
 * 清理范围：
 * - 指定 source=daqihui 的 opportunity（级联报价、审批、成交复盘、AI解析任务）；
 * - 关联 ai_run、该 opportunity 的 operation_log；
 * - 从 crawl_run.itemsJson 中移除该记录引用；
 * - opportunity.files / bidFiles 引用文件，以及 storage/daqihui/<externalId>/ 目录下的附件。
 *
 * 保留其他标讯、供应商、配置和爬虫运行记录本身。
 */
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";

import { prisma } from "../lib/db";
import { readFiles } from "../lib/mappers";
import {
  removeStorageFile,
  resolveStoragePath,
  toStorageKey,
} from "../lib/storage";

function argValue(prefix: string): string | null {
  const arg = process.argv.slice(2).find((item) => item.startsWith(prefix));
  return arg ? arg.slice(prefix.length).trim() : null;
}

function parseOprions(): { id: number | null; externalId: string | null; execute: boolean } {
  const rawId = argValue("--id=");
  const externalId = argValue("--external-id=");
  if (!rawId && !externalId) {
    throw new Error("请指定 --id=<记录ID> 或 --external-id=<大企汇商机ID>");
  }
  const id = rawId ? Number(rawId) : null;
  if (rawId && (!Number.isInteger(id) || (id ?? 0) <= 0)) {
    throw new Error(`记录 ID 不正确：${rawId}`);
  }
  return {
    id,
    externalId: externalId || null,
    execute: process.argv.includes("--execute"),
  };
}

async function main(): Promise<void> {
  const { id, externalId, execute } = parseOprions();
  const row = await prisma.opportunity.findFirst({
    where: {
      source: "daqihui",
      ...(id !== null ? { id } : { externalId }),
    },
    select: {
      id: true,
      source: true,
      title: true,
      externalId: true,
      createdAt: true,
      files: true,
      bidFiles: true,
      quotes: { select: { id: true } },
      approvals: { select: { id: true } },
      aiParseJobs: { select: { id: true } },
      review: { select: { id: true } },
    },
  });
  if (!row) {
    console.log(
      `[delete-daqihui] 未找到大企汇记录：${id !== null ? `id=${id}` : `externalId=${externalId}`}`,
    );
    return;
  }

  const storageKeys = new Set<string>();
  for (const file of [...readFiles(row.files), ...readFiles(row.bidFiles)]) {
    const key = toStorageKey(file.path);
    if (key) storageKeys.add(key);
  }
  const directoryKey = row.externalId ? `daqihui/${row.externalId}` : null;
  const directoryPath = directoryKey
    ? resolveStoragePath(directoryKey)
    : null;
  const directoryExists = directoryPath ? existsSync(directoryPath) : false;

  const aiRuns = await prisma.aiRun.count({
    where: { objectType: "OPPORTUNITY", objectId: row.id.toString() },
  });
  const logs = await prisma.operationLog.count({
    where: { bizType: "OPPORTUNITY", bizId: row.id },
  });
  const relatedRuns = row.externalId
    ? await prisma.crawlRun.findMany({
        where: { source: "daqihui", itemsJson: { contains: row.externalId } },
        select: { id: true, itemsJson: true },
      })
    : [];

  console.log("[delete-daqihui] 待删除记录：");
  console.log(
    `  #${row.id} [${row.source}] ${row.title}（${row.createdAt.toISOString()}）`,
  );
  console.log(`  externalId       = ${row.externalId ?? "—"}`);
  console.log(
    `  关联数据         = 报价 ${row.quotes.length}、审批 ${row.approvals.length}、AI解析任务 ${row.aiParseJobs.length}、成交复盘 ${row.review ? 1 : 0}`,
  );
  console.log(`  ai_run           = ${aiRuns}`);
  console.log(`  operation_log    = ${logs}`);
  console.log(`  crawl_run 引用   = ${relatedRuns.length}`);
  console.log(
    `  文件             = 引用 ${storageKeys.size} 个${directoryExists ? `，附件目录 ${directoryKey}` : ""}`,
  );

  if (!execute) {
    console.log("[delete-daqihui] 当前为预演模式，未删除任何数据。");
    console.log("[delete-daqihui] 确认无误后追加 --execute 执行删除。");
    return;
  }

  const result = await prisma.$transaction(async (tx) => {
    const deletedAiRuns = await tx.aiRun.deleteMany({
      where: { objectType: "OPPORTUNITY", objectId: row.id.toString() },
    });
    const deletedLogs = await tx.operationLog.deleteMany({
      where: { bizType: "OPPORTUNITY", bizId: row.id },
    });
    for (const run of relatedRuns) {
      try {
        const items = JSON.parse(run.itemsJson || "[]");
        if (!Array.isArray(items)) continue;
        const next = items.filter(
          (item) =>
            String(item?.noticeId ?? "") !== row.id.toString() &&
            String(item?.externalId ?? "") !== (row.externalId ?? ""),
        );
        if (next.length !== items.length) {
          await tx.crawlRun.update({
            where: { id: run.id },
            data: {
              itemsJson: JSON.stringify(next),
              newCount: Math.max(0, next.length),
            },
          });
        }
      } catch {
        // 忽略脏 itemsJson
      }
    }
    const deleted = await tx.opportunity.deleteMany({
      where: { id: row.id, source: "daqihui" },
    });
    return {
      deleted: deleted.count,
      deletedAiRuns: deletedAiRuns.count,
      deletedLogs: deletedLogs.count,
    };
  });

  let deletedFiles = 0;
  let failedFiles = 0;
  for (const key of storageKeys) {
    try {
      await removeStorageFile(key);
      deletedFiles += 1;
    } catch (error) {
      failedFiles += 1;
      console.warn(
        `[delete-daqihui] 删除文件失败：${key}`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  if (directoryPath && directoryExists) {
    try {
      await rm(directoryPath, { recursive: true, force: true });
    } catch (error) {
      failedFiles += 1;
      console.warn(
        `[delete-daqihui] 删除附件目录失败：${directoryPath}`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  console.log("[delete-daqihui] 删除完成");
  console.log(`  opportunity    = ${result.deleted}`);
  console.log(`  ai_run         = ${result.deletedAiRuns}`);
  console.log(`  operation_log  = ${result.deletedLogs}`);
  console.log(`  删除文件       = ${deletedFiles}，失败 ${failedFiles}`);
}

main()
  .catch((error) => {
    console.error("[delete-daqihui] 执行失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
