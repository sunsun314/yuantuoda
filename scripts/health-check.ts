/**
 * 本地运行体检：数据库连接、关键表数量、文件引用是否缺失。
 * 用法：npx tsx scripts/health-check.ts
 */
import { existsSync } from "node:fs";

import { prisma } from "../lib/db";
import { parseJsonArray } from "../lib/json";
import { resolveStoragePath, toStorageKey } from "../lib/storage";
import type { DemoFile, SupplierQualification } from "../lib/types";

async function main(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;

  const [
    users,
    opportunities,
    suppliers,
    quotes,
    crawlRuns,
    aiJobs,
    logs,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.opportunity.count(),
    prisma.supplier.count(),
    prisma.supplierQuote.count(),
    prisma.crawlRun.count(),
    prisma.aiParseJob.count(),
    prisma.operationLog.count(),
  ]);

  console.log("counts:", {
    users,
    opportunities,
    suppliers,
    quotes,
    crawlRuns,
    aiJobs,
    logs,
  });

  const missing: string[] = [];
  const check = (pathOrUrl: string | null | undefined, owner: string) => {
    if (!pathOrUrl) return;
    try {
      const key = toStorageKey(pathOrUrl);
      if (!key) return;
      const filePath = resolveStoragePath(key);
      if (!existsSync(filePath)) missing.push(`${owner}: ${pathOrUrl}`);
    } catch (error) {
      missing.push(`${owner}: ${pathOrUrl} (${String(error)})`);
    }
  };

  const opps = await prisma.opportunity.findMany({
    select: { id: true, files: true, bidFiles: true },
  });
  for (const row of opps) {
    for (const file of parseJsonArray<DemoFile>(row.files)) {
      check(file.path, `opportunity#${row.id}.files`);
    }
    for (const file of parseJsonArray<DemoFile>(row.bidFiles)) {
      check(file.path, `opportunity#${row.id}.bidFiles`);
    }
  }

  const supplierRows = await prisma.supplier.findMany({
    select: { id: true, qualifications: true },
  });
  for (const row of supplierRows) {
    for (const credential of parseJsonArray<SupplierQualification>(
      row.qualifications,
    )) {
      check(credential.file_path, `supplier#${row.id}.credential`);
    }
  }

  const jobStats = await prisma.aiParseJob.groupBy({
    by: ["status"],
    _count: { _all: true },
  });
  const runStats = await prisma.crawlRun.groupBy({
    by: ["status"],
    _count: { _all: true },
  });

  console.log("aiJobs:", jobStats);
  console.log("crawlRuns:", runStats);
  console.log(
    missing.length === 0
      ? "files: OK（数据库引用的文件均存在）"
      : `files: 缺失 ${missing.length} 个`,
  );
  for (const item of missing.slice(0, 20)) console.log("  -", item);

  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
