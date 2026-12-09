/**
 * 中建云采真实页面结构采集（本地调试）。
 *
 * 使用已保存的 .data/crccep-state.json，不重新登录、不提交报名。
 * 保存列表页、报名弹窗、查看详情的 HTML / PNG / 控件清单到
 * .data/crawler-debug/manual/<时间>/。
 *
 * 用法：
 *   npm run crawler:crccep-inspect
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Locator, Page } from "@playwright/test";

import { launchCrawlerBrowser } from "./browser";
import { CRCCEP_MANAGE_URL, CRCCEP_STATE_PATH } from "./crccep-auth";

const STAMP = new Date()
  .toISOString()
  .replace(/[:.]/g, "-")
  .replace("T", "_")
  .slice(0, 19);
const OUT_DIR = path.join(
  process.cwd(),
  ".data",
  "crawler-debug",
  "manual",
  STAMP,
);

async function capture(page: Page, name: string): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true });
  const base = path.join(OUT_DIR, name);
  await writeFile(`${base}.html`, await page.content(), "utf8");
  await writeFile(
    `${base}.txt`,
    await page.locator("body").innerText().catch(() => ""),
    "utf8",
  );
  await page.screenshot({ path: `${base}.png`, fullPage: true });

  const elements = await page.evaluate(() => {
    const nodes = Array.from(
      document.querySelectorAll(
        "button, a, input, select, textarea, [role='button'], .el-button, .ant-btn",
      ),
    );
    return nodes.slice(0, 2000).map((node) => {
      const element = node as HTMLElement;
      return {
        tag: element.tagName.toLowerCase(),
        text: (element.innerText || "").trim().slice(0, 160),
        placeholder: element.getAttribute("placeholder"),
        type: element.getAttribute("type"),
        name: element.getAttribute("name"),
        id: element.id,
        className: element.className?.toString().slice(0, 200),
        href: element.getAttribute("href"),
        visible: Boolean(
          element.offsetParent !== null || element.getClientRects().length,
        ),
      };
    });
  });
  await writeFile(
    `${base}.elements.json`,
    JSON.stringify(elements, null, 2),
    "utf8",
  );

  console.log(`[inspect] 已保存 ${base}.html / .png / .elements.json`);
}

async function visibleTexts(scope: Page | Locator, limit = 80): Promise<string[]> {
  const items = scope.getByText(/./);
  const count = await items.count().catch(() => 0);
  const out: string[] = [];
  for (let index = 0; index < count && out.length < limit; index += 1) {
    const item = items.nth(index);
    if (!(await item.isVisible().catch(() => false))) continue;
    const text = (await item.innerText().catch(() => "")).trim();
    if (text) out.push(text.replace(/\n+/g, " | ").slice(0, 200));
  }
  return out;
}

async function main(): Promise<void> {
  if (!existsSync(CRCCEP_STATE_PATH)) {
    throw new Error(
      `缺少登录态：${CRCCEP_STATE_PATH}。请先运行 CRCCEP_HEADLESS=0 npm run crawler:crccep-login`,
    );
  }

  const browser = await launchCrawlerBrowser({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({
    storageState: CRCCEP_STATE_PATH,
    viewport: { width: 1600, height: 1000 },
    locale: "zh-CN",
    acceptDownloads: true,
  });

  try {
    const page = await context.newPage();
    await page.goto(CRCCEP_MANAGE_URL, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForTimeout(8_000);

    console.log("[inspect] URL:", page.url());
    console.log("[inspect] TITLE:", await page.title().catch(() => ""));
    await capture(page, "01-list-default");

    const body = await page.locator("body").innerText().catch(() => "");
    console.log("[inspect] BODY 前 2500 字：");
    console.log(body.slice(0, 2500));

    console.log("[inspect] 可见按钮：");
    const buttons = page.locator("button, .el-button, .ant-btn");
    const buttonCount = await buttons.count().catch(() => 0);
    for (let index = 0; index < buttonCount; index += 1) {
      const button = buttons.nth(index);
      if (!(await button.isVisible().catch(() => false))) continue;
      const text = (await button.innerText().catch(() => "")).trim();
      if (!text) continue;
      const className = await button.getAttribute("class").catch(() => "");
      console.log(`  [${index}] ${text.slice(0, 80)} | ${className ?? ""}`);
    }

    console.log("[inspect] 可见链接（前 60）：");
    const links = page.locator("a[href]");
    const linkCount = await links.count().catch(() => 0);
    let printed = 0;
    for (let index = 0; index < linkCount && printed < 60; index += 1) {
      const link = links.nth(index);
      if (!(await link.isVisible().catch(() => false))) continue;
      const text = (await link.innerText().catch(() => "")).trim();
      if (!text) continue;
      const href = await link.getAttribute("href").catch(() => "");
      console.log(`  ${text.slice(0, 80)} -> ${href?.slice(0, 160) ?? ""}`);
      printed += 1;
    }

    const registerButtons = page.getByText(/^(立即报名|报名)$/);
    const registerCount = await registerButtons.count().catch(() => 0);
    let visibleRegister = 0;
    for (let index = 0; index < registerCount; index += 1) {
      if (await registerButtons.nth(index).isVisible().catch(() => false)) {
        visibleRegister += 1;
      }
    }
    console.log("[inspect] 报名按钮数量:", visibleRegister);

    if (visibleRegister > 0) {
      let target: Locator | null = null;
      for (let index = 0; index < registerCount; index += 1) {
        const item = registerButtons.nth(index);
        if (await item.isVisible().catch(() => false)) {
          target = item;
          break;
        }
      }
      if (target) {
        await target.click();
        await page.waitForTimeout(4_000);
        await capture(page, "02-register-modal");
        const dialogText = await page
          .locator(
            ".el-dialog:visible, .ant-modal:visible, [role='dialog']:visible, .modal:visible",
          )
          .first()
          .innerText()
          .catch(() => "");
        console.log("[inspect] 弹窗文字：");
        console.log(dialogText.slice(0, 2500));
        await page.keyboard.press("Escape").catch(() => undefined);
        await page.waitForTimeout(1_000);
      }
    }

    const viewButtons = page.getByText(/^(查看|查看详情)$/);
    const viewCount = await viewButtons.count().catch(() => 0);
    let visibleView = 0;
    for (let index = 0; index < viewCount; index += 1) {
      if (await viewButtons.nth(index).isVisible().catch(() => false)) {
        visibleView += 1;
      }
    }
    console.log("[inspect] 查看按钮数量:", visibleView);

    console.log("[inspect] 完成，输出目录：", OUT_DIR);
  } finally {
    await context.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error("[inspect] 失败：", error);
  process.exit(1);
});
