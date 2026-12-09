/**
 * 爬虫浏览器启动器：优先系统 Chrome，缺失时回退 Playwright 自带 Chromium。
 *
 * 服务器标准：
 * - 部署脚本只安装 Playwright 的 chromium / chromium-headless-shell 也能跑；
 * - 如果服务器额外安装了 Google Chrome，仍优先使用 Chrome（部分站点风控更友好）；
 * - 可用 CRAWLER_BROWSER=chromium 强制使用自带 Chromium；
 * - 可用 CRAWLER_BROWSER=chrome 强制使用系统 Chrome，缺失时直接报错。
 */
import {
  chromium,
  type Browser,
  type BrowserContext,
} from "@playwright/test";

type LaunchOptions = Parameters<typeof chromium.launch>[0];
type PersistentOptions = Parameters<typeof chromium.launchPersistentContext>[1];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isMissingSystemChrome(error: unknown): boolean {
  return /Chromium distribution ['"]?chrome['"]? is not found|Executable doesn't exist.*chrome|channel.*chrome.*not found/i.test(
    errorMessage(error),
  );
}

function forcedBrowser(): "chrome" | "chromium" | null {
  const value = process.env.CRAWLER_BROWSER?.trim().toLowerCase();
  if (value === "chrome" || value === "chromium") return value;
  return null;
}

export async function launchCrawlerBrowser(
  options: LaunchOptions = {},
): Promise<Browser> {
  const { channel: _ignored, ...rest } = options ?? {};
  const forced = forcedBrowser();

  if (forced === "chromium") {
    return chromium.launch(rest);
  }

  try {
    return await chromium.launch({ ...rest, channel: "chrome" });
  } catch (error) {
    if (forced === "chrome" || !isMissingSystemChrome(error)) throw error;
    console.warn(
      "[crawler] 未检测到系统 Google Chrome，回退到 Playwright Chromium：" +
        errorMessage(error).split("\n")[0],
    );
    return chromium.launch(rest);
  }
}

export async function launchCrawlerPersistentContext(
  userDataDir: string,
  options: PersistentOptions = {},
): Promise<BrowserContext> {
  const { channel: _ignored, ...rest } = options ?? {};
  const forced = forcedBrowser();

  if (forced === "chromium") {
    return chromium.launchPersistentContext(userDataDir, rest);
  }

  try {
    return await chromium.launchPersistentContext(userDataDir, {
      ...rest,
      channel: "chrome",
    });
  } catch (error) {
    if (forced === "chrome" || !isMissingSystemChrome(error)) throw error;
    console.warn(
      "[crawler] 未检测到系统 Google Chrome，回退到 Playwright Chromium：" +
        errorMessage(error).split("\n")[0],
    );
    return chromium.launchPersistentContext(userDataDir, rest);
  }
}
