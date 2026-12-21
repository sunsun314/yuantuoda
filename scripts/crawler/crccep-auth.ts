/**
 * 中建云采（bid.crccep.cn）登录与会话。
 *
 * 登录入口：
 *   https://bid.crccep.cn/#/manageInfo/ManageInfo
 *   → 重定向到 sso.crcc.cn
 *
 * 身份选项固定为「客户及供应商」（gys），不要选择中国铁建/分供商等身份。
 * 账号密码来自 crawler_config（source = crccep）。
 *
 * 安全验证：
 * - 若登录触发滑块/拼图，脚本不会绕过；
 * - 可在本机执行 CRCCEP_HEADLESS=0 npm run crawler:crccep-login 人工完成一次；
 * - 登录态保存到 .data/crccep-state.json，可上传服务器复用。
 */
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import type { Browser, BrowserContext, Page } from "@playwright/test";

import { prisma } from "../../lib/db";

export const CRCCEP_STATE_PATH = path.join(
  process.cwd(),
  ".data",
  "crccep-state.json",
);

export const CRCCEP_MANAGE_URL =
  process.env.CRCCEP_MANAGE_URL?.trim() ||
  "https://bid.crccep.cn/#/manageInfo/ManageInfo";

/** 登录页身份选项：客户及供应商。 */
const CRCCEP_IDENTITY_VALUE = "gys";
const CRCCEP_IDENTITY_LABEL = "客户及供应商";

export interface CrccepRuntimeConfig {
  account: string;
  password: string;
  baseUrl: string;
  enabled: boolean;
  maxItemsPerRun: number;
}

export async function loadCrccepConfig(): Promise<CrccepRuntimeConfig> {
  const row = await prisma.crawlerConfig.findUnique({
    where: { source: "crccep" },
  });
  if (!row) {
    throw new Error("未找到铁建云链爬虫配置，请先在「爬虫管理 → 铁建云链」中保存账号密码");
  }
  if (!row.account?.trim() || !row.password) {
    throw new Error("请先在「爬虫管理 → 铁建云链」中填写账号和密码");
  }
  return {
    account: row.account.trim(),
    password: row.password,
    baseUrl: (row.baseUrl || "https://bid.crccep.cn/").replace(/\/$/, ""),
    enabled: row.enabled,
    maxItemsPerRun: Math.min(50, Math.max(1, row.maxItemsPerRun ?? 3)),
  };
}

function isSsoLogin(url: string): boolean {
  return url.includes("sso.crcc.cn") && url.includes("/login");
}

async function readErrorText(page: Page): Promise<string> {
  return page
    .locator("form.form-signin:visible .errorMsg")
    .first()
    .innerText()
    .catch(() => "");
}

/** 选择「客户及供应商」身份，并校验隐藏的 type=gys。 */
async function selectCustomerSupplierIdentity(page: Page): Promise<void> {
  const form = page.locator("form.form-signin:visible").first();
  await form.waitFor({ state: "visible", timeout: 30_000 });

  await form.locator("button.dropdown-toggle").first().click();
  const item = page
    .locator(`a[href="javascript:selectProviders('${CRCCEP_IDENTITY_VALUE}')"]:visible`)
    .first();
  await item.waitFor({ state: "visible", timeout: 10_000 });
  await item.click();

  const typeSelect = form.locator('select[name="type"]');
  let selected = await typeSelect.inputValue().catch(() => "");
  if (selected !== CRCCEP_IDENTITY_VALUE) {
    await typeSelect.selectOption(CRCCEP_IDENTITY_VALUE).catch(() => undefined);
    selected = await typeSelect.inputValue().catch(() => "");
  }
  if (selected !== CRCCEP_IDENTITY_VALUE) {
    throw new Error(
      `身份选择失败：期望「${CRCCEP_IDENTITY_LABEL}」，实际为 ${selected || "空"}`,
    );
  }
  console.log(`[crawler:crccep] 已选择身份：${CRCCEP_IDENTITY_LABEL}`);
}

export async function isCrccepLoggedIn(
  context: BrowserContext,
): Promise<boolean> {
  const page = await context.newPage();
  try {
    await page.goto(CRCCEP_MANAGE_URL, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForTimeout(3_000);
    return !isSsoLogin(page.url());
  } catch {
    return false;
  } finally {
    await page.close().catch(() => undefined);
  }
}

async function hasCaptcha(page: Page): Promise<boolean> {
  try {
    const widget = page
      .locator(
        "#nc_1_wrapper, .nc-container, .nc_scale, #aliyunCaptcha, iframe[src*='captcha']",
      )
      .first();
    if (await widget.isVisible().catch(() => false)) return true;

    const prompt = page
      .getByText("拖动下方拼图完成验证", { exact: false })
      .first();
    return await prompt.isVisible().catch(() => false);
  } catch {
    return false;
  }
}

/** 使用账户密码登录并保存会话。 */
export async function loginCrccep(
  context: BrowserContext,
  credentials: Pick<CrccepRuntimeConfig, "account" | "password">,
  options: { manual?: boolean } = {},
): Promise<void> {
  const page = await context.newPage();
  try {
    await page.goto(CRCCEP_MANAGE_URL, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForTimeout(3_000);

    if (!isSsoLogin(page.url())) {
      console.log("[crawler:crccep] 当前会话已登录，跳过登录流程");
    } else {
      await selectCustomerSupplierIdentity(page);

      const form = page.locator("form.form-signin:visible").first();
      await form.locator('input[name="username"]').fill(credentials.account);
      await form.locator('input[name="password"]').fill(credentials.password);
      await form
        .locator('button.btn-primary, button[type="submit"], button')
        .filter({ hasText: /^登录$/ })
        .first()
        .click();

      const manual = Boolean(options.manual);
      const deadline = Date.now() + (manual ? 5 * 60_000 : 40_000);
      let captchaNotified = false;

      while (Date.now() < deadline) {
        await page.waitForTimeout(1_000);
        if (!isSsoLogin(page.url())) break;

        const errorText = (await readErrorText(page)).trim();
        if (errorText) {
          throw new Error(`登录失败：${errorText}`);
        }

        if (await hasCaptcha(page)) {
          if (!manual) {
            throw new Error(
              "登录触发安全验证（滑块/拼图）。请在本机执行 " +
                "CRCCEP_HEADLESS=0 npm run crawler:crccep-login 完成一次人工登录，" +
                "再把 .data/crccep-state.json 上传到服务器",
            );
          }
          if (!captchaNotified) {
            console.log(
              "[crawler:crccep] 请在弹出的浏览器中完成安全验证，完成后脚本会自动继续",
            );
            captchaNotified = true;
          }
        }
      }

      if (isSsoLogin(page.url())) {
        throw new Error(
          "登录超时或仍未完成安全验证，请检查账号密码，或使用人工登录保存会话",
        );
      }
    }

    await page.goto(CRCCEP_MANAGE_URL, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForTimeout(2_000);
    if (isSsoLogin(page.url())) {
      throw new Error("登录后仍被重定向到登录页，请检查账号权限");
    }

    await mkdir(path.dirname(CRCCEP_STATE_PATH), { recursive: true });
    await context.storageState({ path: CRCCEP_STATE_PATH });
    console.log(`[crawler:crccep] 登录成功，会话已保存：${CRCCEP_STATE_PATH}`);
  } finally {
    await page.close().catch(() => undefined);
  }
}

/** 保证 context 已登录：优先复用会话，失效则使用配置账号登录。 */
export async function ensureCrccepSession(
  browser: Browser,
  config: CrccepRuntimeConfig,
  options: { manual?: boolean } = {},
): Promise<BrowserContext> {
  const context = await browser.newContext({
    storageState: existsSync(CRCCEP_STATE_PATH)
      ? CRCCEP_STATE_PATH
      : undefined,
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    acceptDownloads: true,
  });

  try {
    if (await isCrccepLoggedIn(context)) {
      console.log("[crawler:crccep] 复用已保存的登录会话");
      return context;
    }

    console.log("[crawler:crccep] 登录会话无效，使用配置账号登录");
    await loginCrccep(context, config, options);
    return context;
  } catch (error) {
    await context.close().catch(() => undefined);
    throw error;
  }
}
