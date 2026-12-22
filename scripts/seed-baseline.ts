/**
 * 全量升级后的最小基础数据。
 *
 * 只创建登录账号和内置 Skill 默认版本，不写入标讯、供应商、报价等业务数据。
 * 用法：npx tsx --env-file=.env scripts/seed-baseline.ts
 *
 * 账号：
 *   demo    / demo123  业务员
 *   manager / demo123  部门负责人
 *   bidlead / demo123  投标负责人
 *
 * 可通过 BASELINE_PASSWORD 覆盖默认密码。
 */
import { createHash } from "node:crypto";

import { prisma } from "../lib/db";
import { ensureDefaultCategory } from "../lib/category-dict";
import { ensureAllSkillDefaults } from "../lib/skill-defaults";

const PASSWORD = process.env.BASELINE_PASSWORD || "demo123";

const USERS = [
  { username: "demo", displayName: "林演示", role: "BIDDER" },
  { username: "manager", displayName: "周负责人", role: "MANAGER" },
  { username: "bidlead", displayName: "王专家", role: "BID_LEAD" },
] as const;

function hashPassword(password: string): string {
  return createHash("sha256").update(password, "utf8").digest("hex");
}

async function main(): Promise<void> {
  const passwordHash = hashPassword(PASSWORD);

  for (const user of USERS) {
    await prisma.user.upsert({
      where: { username: user.username },
      create: {
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        passwordHash,
        status: 1,
      },
      update: {
        displayName: user.displayName,
        role: user.role,
        passwordHash,
        status: 1,
        updatedAt: new Date(),
      },
    });
  }

  await ensureAllSkillDefaults();
  await ensureDefaultCategory();

  console.log(
    `[seed-baseline] 已创建 ${USERS.length} 个登录账号（密码：${PASSWORD}）、内置 Skill 默认版本和默认品类（钢板）`,
  );
  console.log(
    `[seed-baseline] 账号：${USERS.map((user) => user.username).join(" / ")}`,
  );
}

main()
  .catch((error) => {
    console.error("[seed-baseline] 失败", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
