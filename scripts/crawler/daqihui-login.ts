/**
 * 大企汇登录 CLI：使用 crawler_config 中的账号密码登录并保存会话。
 *
 * 用法：
 *   npm run crawler:daqihui-login
 *   DQH_HEADLESS=0 npm run crawler:daqihui-login   # 需要人工验证码时
 */
import { existsSync } from "node:fs";

import { chromium } from "playwright";

import { prisma } from "../../lib/db";
import { withCrawlerProxyArgs } from "./browser";
import {
  DAQIHUI_STATE_PATH,
  loadDaqihuiConfig,
  loginDaqihui,
} from "./daqihui-auth";

async function main(): Promise<void> {
  const config = await loadDaqihuiConfig();
  const headless = process.env.DQH_HEADLESS !== "0";

  const browser = await chromium.launch({
    headless,
    args: withCrawlerProxyArgs(["--no-sandbox", "--disable-dev-shm-usage"]),
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      storageState: existsSync(DAQIHUI_STATE_PATH) ? DAQIHUI_STATE_PATH : undefined,
    });

    await loginDaqihui(context, {
      account: config.account,
      password: config.password,
    });

    console.log("[crawler:daqihui] 登录成功");
    console.log(`[crawler:daqihui] 会话已保存：${DAQIHUI_STATE_PATH}`);
  } finally {
    await browser.close().catch(() => undefined);
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error(
    "[crawler:daqihui] 登录失败：",
    error instanceof Error ? error.message : error,
  );
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
