/**
 * 中铁鲁班（crecgec）人工登录，保存会话。
 *
 * 用法：npm run crawler:login
 * 1. 打开真实 Chrome（非无头），账号密码自动填入；
 * 2. 请在窗口中完成图片验证码并点击登录；
 * 3. 登录成功后脚本自动保存 .data/crecgec-state.json 并退出。
 *
 * 会话过期后重新执行一次即可。凭据从 .env 读取，不写入代码。
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";

const STATE_PATH = path.join(process.cwd(), ".data", "crecgec-state.json");
const LOGIN_URL = "https://passport.crecgec.com/login";
const HOME_URL = "https://eproport.crecgec.com/#/home";

async function main(): Promise<void> {
  const username = process.env.CRECGEC_USERNAME;
  const password = process.env.CRECGEC_PASSWORD;
  if (!username || !password) {
    throw new Error("缺少 CRECGEC_USERNAME / CRECGEC_PASSWORD");
  }

  await mkdir(path.dirname(STATE_PATH), { recursive: true });

  const context = await chromium.launchPersistentContext(
    path.join(process.cwd(), ".data", "crecgec-profile"),
    {
      headless: false,
      channel: "chrome",
      viewport: { width: 1440, height: 900 },
      locale: "zh-CN",
      args: ["--disable-blink-features=AutomationControlled"],
    },
  );
  const page = context.pages()[0] ?? (await context.newPage());

  await page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForTimeout(1500);
  await page.getByPlaceholder("请输入用户名或邮箱").fill(username);
  await page.getByPlaceholder("请输入密码").fill(password);

  console.log("[crawler:login] 已填入账号密码。");
  console.log("[crawler:login] 请在打开的 Chrome 窗口中完成图片验证码并登录。");

  const deadline = Date.now() + 5 * 60_000;
  let success = false;
  while (Date.now() < deadline) {
    await page.waitForTimeout(2000);
    const url = page.url();
    const body = await page
      .locator("body")
      .innerText()
      .catch(() => "");
    const stillLogin =
      url.includes("passport.crecgec.com") &&
      (body.includes("请输入图片验证码") || body.includes("账号登录"));
    if (!stillLogin && !body.includes("请登录")) {
      success = true;
      break;
    }
  }

  if (!success) {
    await context.close();
    throw new Error("登录未在 5 分钟内完成，请重试");
  }

  await page.goto(HOME_URL, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await context.storageState({ path: STATE_PATH });
  console.log(`[crawler:login] 登录成功，会话已保存：${STATE_PATH}`);
  await context.close();
}

main().catch((error) => {
  console.error("[crawler:login] 失败：", error instanceof Error ? error.message : error);
  process.exit(1);
});
