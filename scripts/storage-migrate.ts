/**
 * 一次性迁移：把数据库里旧的 /demo/... 文件路径改成团队共享存储 /files/demo/...，
 * 并把 public/demo 下的演示材料复制到 storage/demo。
 *
 * 用法：npm run storage:migrate
 * 幂等：已是 /files/ 的路径保持不变；重复执行不会重复写入。
 */
import { cp } from "node:fs/promises";
import path from "node:path";

import { prisma } from "../lib/db";
import { stringifyJson } from "../lib/json";
import { parseJsonArray } from "../lib/json";
import {
  resolveStoragePath,
  storageUrl,
  toStorageKey,
} from "../lib/storage";
import type { DemoFile, SupplierQualification } from "../lib/types";

function migrateUrl(value: string | null | undefined): string | null | undefined {
  if (value === null || value === undefined) return value;
  const key = toStorageKey(value);
  return key ? storageUrl(key) : value;
}

async function copyDemoAssets(): Promise<void> {
  await cp(
    path.join(process.cwd(), "public", "demo"),
    resolveStoragePath("demo"),
    { recursive: true, force: true },
  );
}

async function main(): Promise<void> {
  await copyDemoAssets();

  const opportunities = await prisma.opportunity.findMany({
    select: { id: true, files: true, bidFiles: true },
  });
  for (const row of opportunities) {
    const files = parseJsonArray<DemoFile>(row.files).map((file) => ({
      ...file,
      path: migrateUrl(file.path) ?? file.path,
    }));
    const bidFiles = parseJsonArray<DemoFile>(row.bidFiles).map((file) => ({
      ...file,
      path: migrateUrl(file.path) ?? file.path,
    }));
    await prisma.opportunity.update({
      where: { id: row.id },
      data: { files: stringifyJson(files), bidFiles: stringifyJson(bidFiles) },
    });
  }

  const suppliers = await prisma.supplier.findMany({
    select: { id: true, qualifications: true },
  });
  for (const row of suppliers) {
    const qualifications = parseJsonArray<SupplierQualification>(row.qualifications).map(
      (item) => ({
        ...item,
        file_path: migrateUrl(item.file_path) ?? item.file_path,
      }),
    );
    await prisma.supplier.update({
      where: { id: row.id },
      data: { qualifications: stringifyJson(qualifications) },
    });
  }

  const quotes = await prisma.supplierQuote.findMany({
    select: { id: true, rawFilePath: true },
  });
  for (const row of quotes) {
    const next = migrateUrl(row.rawFilePath);
    if (next === row.rawFilePath) continue;
    await prisma.supplierQuote.update({
      where: { id: row.id },
      data: { rawFilePath: next ?? null },
    });
  }

  console.log(
    `[storage:migrate] 完成：商机 ${opportunities.length} 条、供应商 ${suppliers.length} 条、报价 ${quotes.length} 条`,
  );
}

main()
  .catch((error) => {
    console.error("[storage:migrate] 失败：", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
