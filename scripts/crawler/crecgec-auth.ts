/**
 * 中铁鲁班（crecgec）自动登录与会话复用。
 *
 * 账号密码优先从 crawler_config（source = crecgec）读取；
 * 旧环境如果没有配置记录，兼容读取 CRECGEC_USERNAME / CRECGEC_PASSWORD。
 *
 * 验证码策略：
 * - 不破解验证码；
 * - 检测到验证码时抛出 NeedsManualLoginError，保存登录截图；
 * - 人工执行 npm run crawler:login 完成一次后，后续自动复用会话。
 */
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import type { Browser, BrowserContext, Page } from "@playwright/test";

import { prisma } from "../../lib/db";

export const CRECGEC_STATE_PATH = path.join(
  process.cwd(),
  ".data",
  "crecgec-state.json",
);
export const CRECGEC_LOGIN_URL = "https://passport.crecgec.com/login";
export const CRECGEC_HOME_URL = "https://eproport.crecgec.com/#/home";
const DEBUG_DIR = path.join(process.cwd(), ".data", "crawler-debug");

export interface CrecgecRuntimeConfig {
  account: string;
  password: string;
  baseUrl: string;
  enabled: boolean;
  intervalMinutes: number;
  lastRunAt: Date | null;
}

export class NeedsManualLoginError extends Error {
  readonly screenshotPath: string | null;

  constructor(message: string, screenshotPath: string | null = null) {
    super(message);
    this.name = "NeedsManualLoginError";
    this.screenshotPath = screenshotPath;
  }
}

export async function loadCrecgecConfig(): Promise<CrecgecRuntimeConfig> {
  const row = await prisma.crawlerConfig.findUnique({
    where: { source: "crecgec" },
    select: {
      account: true,
      password: true,
      baseUrl: true,
      enabled: true,
      intervalMinutes: true,
      lastRunAt: true,
    },
  });

  const account =
    row?.account?.trim() || process.env.CRECGEC_USERNAME?.trim() || "";
  const password = row?.password || process.env.CRECGEC_PASSWORD || "";

  if (!account || !password) {
    throw new NeedsManualLoginError(
      "请先在「爬虫管理 → 中国中铁采购电子商务平台」中填写账号和密码",
    );
  }

  return {
    account,
    password,
    baseUrl: row?.baseUrl || "https://eproport.crecgec.com/",
    enabled: row?.enabled ?? true,
    intervalMinutes: Math.max(30, row?.intervalMinutes ?? 30),
    lastRunAt: row?.lastRunAt ?? null,
  };
}

function isLoginUrl(url: string): boolean {
  return url.includes("passport.crecgec.com") && url.includes("/login");
}

function looksBlocked(body: string): boolean {
  return /访问请求可能对网站造成安全威胁|请求已被阻断|安全威胁|Event ID/i.test(
    body,
  );
}

async function hasCaptcha(page: Page): Promise<boolean> {
  const input = page
    .locator(
      "input[placeholder*='验证码'], input[name*='captcha' i], input[id*='captcha' i]",
    )
    .first();
  if (await input.isVisible().catch(() => false)) return true;

  const widget = page
    .locator(
      "img[src*='captcha' i], [class*='captcha' i], [id*='captcha' i], .verify-img, .slider-verify",
    )
    .first();
  if (await widget.isVisible().catch(() => false)) return true;

  const body = await page.locator("body").innerText().catch(() => "");
  return /请输入图片验证码|图片验证码|拖动滑块|滑块验证/.test(body);
}

async function saveLoginScreenshot(page: Page): Promise<string | null> {
  try {
    await mkdir(DEBUG_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(DEBUG_DIR, `crecgec-login-${stamp}.png`);
    await page.screenshot({ path: file, fullPage: true });
    return file;
  } catch {
    return null;
  }
}

async function hasValidSession(context: BrowserContext): Promise<boolean> {
  const page = await context.newPage();
  try {
    await page.goto(CRECGEC_HOME_URL, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForTimeout(4_000);
    if (isLoginUrl(page.url())) return false;
    const body = await page.locator("body").innerText().catch(() => "");
    if (looksBlocked(body)) return false;
    return !(body.includes("请登录") && !body.includes("退出"));
  } catch {
    return false;
  } finally {
    await page.close().catch(() => undefined);
  }
}

async function clickLogin(page: Page): Promise<void> {
  const button = page
    .locator("button, input[type='submit'], .el-button, .login-btn")
    .filter({ hasText: /^\s*登\s*录\s*$/ })
    .first();
  if (await button.count().catch(() => 0)) {
    await button.click().catch(() => undefined);
    return;
  }
  const submit = page.locator("button[type='submit'], input[type='submit']").first();
  if (await submit.count().catch(() => 0)) {
    await submit.click().catch(() => undefined);
    return;
  }
  await page.press('input[placeholder="请输入密码"]', "Enter").catch(() => undefined);
}

async function waitForLoginSuccess(
  page: Page,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(1_500);
    const body = await page.locator("body").innerText().catch(() => "");
    if (looksBlocked(body)) {
      throw new Error("登录被平台安全策略拦截，请降低频率或联系平台处理");
    }
    if (!isLoginUrl(page.url()) && !body.includes("请登录")) {
      return true;
    }
  }
  return false;
}

/**
 * 自动填写账号密码并登录。
 * manual=true 时，如果出现验证码会等待人工处理（用于 CLI）。
 */
export async function loginCrecgec(
  context: BrowserContext,
  credentials: Pick<CrecgecRuntimeConfig, "account" | "password">,
  options: { manual?: boolean } = {},
): Promise<void> {
  const page = await context.newPage();
  try {
    await page.goto(CRECGEC_LOGIN_URL, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForTimeout(1_500);

    if (!isLoginUrl(page.url())) {
      // 打开登录页后直接回到了业务页，说明已有会话。
      await mkdir(path.dirname(CRECGEC_STATE_PATH), { recursive: true });
      await context.storageState({ path: CRECGEC_STATE_PATH });
      return;
    }

    await page
      .getByPlaceholder("请输入用户名或邮箱")
      .fill(credentials.account);
    await page.getByPlaceholder("请输入密码").fill(credentials.password);
    await clickLogin(page);

    // 先等自动登录；如果验证码出现，根据模式转人工或报错。
    const autoDeadline = Date.now() + 20_000;
    let captcha = false;
    let success = false;
    while (Date.now() < autoDeadline) {
      await page.waitForTimeout(1_000);
      const body = await page.locator("body").innerText().catch(() => "");
      if (looksBlocked(body)) {
        throw new Error("登录被平台安全策略拦截，请降低频率或联系平台处理");
      }
      if (!isLoginUrl(page.url()) && !body.includes("请登录")) {
        success = true;
        break;
      }
      if (await hasCaptcha(page)) {
        captcha = true;
        break;
      }
    }

    if (!success && captcha) {
      const screenshotPath = await saveLoginScreenshot(page);
      if (options.manual) {
        console.log(
          "[crawler:crecgec] 登录需要验证码，请在打开的浏览器中完成验证码并点击登录",
        );
        success = await waitForLoginSuccess(page, 5 * 60_000);
        if (!success) {
          throw new NeedsManualLoginError(
            "验证码未在 5 分钟内完成，请重新执行 npm run crawler:login",
            screenshotPath,
          );
        }
      } else {
        throw new NeedsManualLoginError(
          "自动登录需要图片验证码，请执行 npm run crawler:login 人工登录一次；" +
            "会话会保存并自动复用",
          screenshotPath,
        );
      }
    }

    if (!success) {
      success = await waitForLoginSuccess(page, 15_000);
    }
    if (!success) {
      const screenshotPath = await saveLoginScreenshot(page);
      throw new NeedsManualLoginError(
        "自动登录未成功，请检查账号密码或执行 npm run crawler:login",
        screenshotPath,
      );
    }

    await page.goto(CRECGEC_HOME_URL, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    }).catch(() => undefined);
    await page.waitForTimeout(2_000);
    await mkdir(path.dirname(CRECGEC_STATE_PATH), { recursive: true });
    await context.storageState({ path: CRECGEC_STATE_PATH });
    console.log("[crawler:crecgec] 登录成功，会话已保存");
  } finally {
    await page.close().catch(() => undefined);
  }
}

/** 复用会话；失效时自动使用数据库账号密码登录。 */
export async function ensureCrecgecSession(
  browser: Browser,
  config: CrecgecRuntimeConfig,
  options: { manual?: boolean } = {},
): Promise<BrowserContext> {
  const context = await browser.newContext({
    storageState: existsSync(CRECGEC_STATE_PATH)
      ? CRECGEC_STATE_PATH
      : undefined,
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    acceptDownloads: true,
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  });

  try {
    if (await hasValidSession(context)) {
      console.log("[crawler:crecgec] 复用已保存的登录会话");
      return context;
    }

    console.log("[crawler:crecgec] 登录会话无效，使用数据库账号密码登录");
    await loginCrecgec(context, config, options);
    return context;
  } catch (error) {
    await context.close().catch(() => undefined);
    throw error;
  }
}
