/**
 * 大企汇登录与会话校验。
 *
 * 账号密码统一从 crawler_config（source = daqihui）读取，
 * 即「管理智能仓 → 爬虫管理 → 大企汇 → 账号密码」里维护的数据。
 * 登录成功后保存 Playwright storageState 到 .data/daqihui-state.json。
 */
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import type { BrowserContext } from "playwright";

import { prisma } from "../../lib/db";

export const DAQIHUI_STATE_PATH = path.join(
  process.cwd(),
  ".data",
  "daqihui-state.json",
);

const LOGIN_URL = "https://member.daqihui.com/go/portal/login";
const MEMBER_API = "https://go.daqihui.com/bcpmember/queryCurrentMember";
const DEFAULT_BASE_URL = "https://www.daqihui.com/go";

function clampLimit(value: number): number {
  return Math.min(50, Math.max(1, Math.trunc(value)));
}

export interface DaqihuiCredentials {
  account: string;
  password: string;
}

export interface DaqihuiRuntimeConfig extends DaqihuiCredentials {
  baseUrl: string;
  enabled: boolean;
  maxItems: number;
}

/** 从 crawler_config 读取大企汇配置；账号密码只从数据库取。 */
export async function loadDaqihuiConfig(
  limit?: number,
): Promise<DaqihuiRuntimeConfig> {
  const row = await prisma.crawlerConfig.findUnique({ where: { source: "daqihui" } });
  if (!row) {
    throw new Error("未找到大企汇爬虫配置，请先在爬虫管理中保存配置");
  }
  if (!row.account?.trim() || !row.password) {
    throw new Error("请先在「爬虫管理 → 大企汇」中填写账号和密码");
  }

  return {
    account: row.account.trim(),
    password: row.password,
    baseUrl: (row.baseUrl || DEFAULT_BASE_URL).replace(/\/$/, ""),
    enabled: row.enabled,
    // 页面配置优先；显式传入 limit（DQH_LIMIT）时才覆盖，最大 50 条
    maxItems: clampLimit(
      limit !== undefined && Number.isFinite(limit)
        ? limit
        : (row.maxItemsPerRun ?? 3),
    ),
  };
}

/** 校验当前 context 的登录会话是否有效。 */
export async function hasValidDaqihuiSession(
  context: BrowserContext,
): Promise<boolean> {
  try {
    const response = await context.request.get(MEMBER_API, { timeout: 20_000 });
    if (!response.ok()) return false;
    const json = (await response.json()) as {
      success?: boolean;
      data?: { id?: number | string } | null;
    };
    return Boolean(json?.success && json.data?.id);
  } catch {
    return false;
  }
}

/** 使用数据库中的账号密码登录，并保存会话。 */
export async function loginDaqihui(
  context: BrowserContext,
  credentials: DaqihuiCredentials,
): Promise<void> {
  const page = await context.newPage();
  try {
    await page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.getByText("账户登录", { exact: true }).first().click();
    await page.fill("#loginIdentifier", credentials.account);
    await page.fill("#pwd", credentials.password);

    const loginButton = page
      .locator("button, div, span")
      .filter({ hasText: /^登录$/ })
      .last();

    if (await loginButton.count()) {
      await loginButton.click({ timeout: 5_000 });
    } else {
      await page.press("#pwd", "Enter");
    }

    for (let i = 0; i < 25; i += 1) {
      if (!page.url().startsWith("https://member.daqihui.com/go/portal/login")) break;
      await page.waitForTimeout(1_000);
    }

    if (page.url().startsWith("https://member.daqihui.com/go/portal/login")) {
      const body = await page.locator("body").innerText().catch(() => "");
      if (/滑块|拖动|验证码/.test(body)) {
        throw new Error(
          "登录需要验证码：请用 DQH_HEADLESS=0 运行一次人工登录，保存会话后再自动采集",
        );
      }
      throw new Error("登录失败，请检查爬虫管理中的大企汇账号密码");
    }

    if (!(await hasValidDaqihuiSession(context))) {
      throw new Error("登录后会话校验失败，请检查账号权限");
    }

    await mkdir(path.dirname(DAQIHUI_STATE_PATH), { recursive: true });
    await context.storageState({ path: DAQIHUI_STATE_PATH });
  } finally {
    await page.close().catch(() => undefined);
  }
}

/** 保证 context 已登录：优先复用会话，失效则用数据库账号密码登录。 */
export async function ensureDaqihuiSession(
  context: BrowserContext,
  credentials: DaqihuiCredentials,
): Promise<void> {
  if (await hasValidDaqihuiSession(context)) return;
  if (!existsSync(DAQIHUI_STATE_PATH)) {
    console.log("[crawler:daqihui] 未发现登录会话，使用配置账号登录");
  } else {
    console.log("[crawler:daqihui] 登录会话已失效，使用配置账号重新登录");
  }
  await loginDaqihui(context, credentials);
  console.log("[crawler:daqihui] 登录成功，会话已更新");
}
