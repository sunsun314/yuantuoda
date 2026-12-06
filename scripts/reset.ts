/**
 * 一键重置演示数据（MySQL 版）：npm run demo:reset
 *
 * 顺序：
 * 1. 清空共享存储 generated/ 与 skills/；
 * 2. prisma db push --force-reset 重建 MySQL 表结构（会清空所有业务数据）；
 * 3. 以子进程重新执行 seed。
 *
 * 注意：
 * - 执行前确认 DATABASE_URL 指向正确的数据库；
 * - 生产环境不要误执行；
 * - 建议先停掉 dev server，避免连接占用。
 */
import { execSync } from "node:child_process";
import { existsSync, readdirSync, rmSync, unlinkSync } from "node:fs";
import path from "node:path";

import { resolveStoragePath } from "../lib/storage";

function removeGeneratedFiles(): void {
  const generatedDir = resolveStoragePath("generated");
  if (!existsSync(generatedDir)) return;
  for (const name of readdirSync(generatedDir)) {
    if (!name.endsWith(".html")) continue;
    unlinkSync(path.join(generatedDir, name));
    console.log(`[demo:reset] 删除生成文件 ${name}`);
  }
}

function removeSkillFiles(): void {
  const skillsDir = resolveStoragePath("skills");
  if (!existsSync(skillsDir)) return;
  rmSync(skillsDir, { recursive: true, force: true });
  console.log("[demo:reset] 清空已上传 Skill 包");
}

function main(): void {
  if (!process.env.DATABASE_URL?.startsWith("mysql://")) {
    throw new Error("DATABASE_URL 必须指向 MySQL 数据库");
  }

  removeGeneratedFiles();
  removeSkillFiles();

  console.log("[demo:reset] 重建 MySQL 表结构（prisma db push --force-reset）");
  execSync("npx prisma db push --force-reset", {
    stdio: "inherit",
    cwd: process.cwd(),
  });

  console.log("[demo:reset] 写入种子数据");
  execSync("npx tsx scripts/seed.ts", {
    stdio: "inherit",
    cwd: process.cwd(),
  });

  console.log("[demo:reset] 完成，数据已回到初始状态");
}

try {
  main();
} catch (error) {
  console.error("[demo:reset] 失败：", error);
  process.exit(1);
}
