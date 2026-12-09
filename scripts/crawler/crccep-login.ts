/**
 * 中建云采登录 CLI。
 *
 * 账号密码来自 crawler_config（source = crccep）。
 * 身份固定选择「客户及供应商」。
 *
 * 用法：
 *   npm run crawler:crccep-login
 *   CRCCEP_HEADLESS=0 npm run crawler:crccep-login   # 需要人工完成滑块验证
 *
 * 登录态保存到 .data/crccep-state.json。
 * 服务器无法人工操作时，可在本机登录后把该文件上传到服务器 .data/ 目录。
 */
import { existsSync } from "node:fs";

import { prisma } from "../../lib/db";
import { launchCrawlerBrowser } from "./browser";
import {
  CRCCEP_STATE_PATH,
  ensureCrccepSession,
  loadCrccepConfig,
} from "./crccep-auth";

async function main(): Promise<void> {
  const config = await loadCrccepConfig();
  const headless = process.env.CRCCEP_HEADLESS !== "0";
  const manual = !headless || process.env.CRCCEP_MANUAL_LOGIN === "1";

  const browser = await launchCrawlerBrowser({
    headless,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  try {
    const context = await ensureCrccepSession(browser, config, { manual });
    await context.storageState({ path: CRCCEP_STATE_PATH });
    console.log("[crawler:crccep] 登录成功");
    console.log(`[crawler:crccep] 会话已保存：${CRCCEP_STATE_PATH}`);
    if (existsSync(CRCCEP_STATE_PATH)) {
      console.log("[crawler:crccep] 可将该文件上传服务器 .data/ 目录复用登录态");
    }
    await context.close();
  } finally {
    await browser.close().catch(() => undefined);
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error(
    "[crawler:crccep] 登录失败：",
    error instanceof Error ? error.message : error,
  );
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
