/**
 * 中铁鲁班（crecgec）人工登录，保存会话。
 *
 * 用法：npm run crawler:login
 * 1. 打开真实 Chrome（非无头）；
 * 2. 自动填入数据库中的账号密码，并识别图片验证码；
 * 3. 识别失败时，请在浏览器中人工完成验证码；
 * 4. 登录成功后保存 .data/crecgec-state.json。
 *
 * 账号密码来源：
 *   管理智能仓 → 爬虫管理 → 中国中铁采购电子商务平台
 */
import path from "node:path";

import { prisma } from "../../lib/db";
import { launchCrawlerPersistentContext } from "./browser";
import {
  CRECGEC_STATE_PATH,
  loadCrecgecConfig,
  loginCrecgec,
} from "./crecgec-auth";

async function main(): Promise<void> {
  const config = await loadCrecgecConfig();

  const context = await launchCrawlerPersistentContext(
    path.join(process.cwd(), ".data", "crecgec-profile"),
    {
      headless: false,
      viewport: { width: 1440, height: 900 },
      locale: "zh-CN",
      args: [
        "--disable-blink-features=AutomationControlled",
        "--no-proxy-server",
      ],
    },
  );

  try {
    await loginCrecgec(context, config, { manual: true });
    await context.storageState({ path: CRECGEC_STATE_PATH });
    console.log(`[crawler:login] 登录成功，会话已保存：${CRECGEC_STATE_PATH}`);
  } finally {
    await context.close().catch(() => undefined);
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error(
    "[crawler:login] 失败：",
    error instanceof Error ? error.message : error,
  );
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
