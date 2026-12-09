/**
 * 中建云采（bid.crccep.cn）登录态采集框架。
 *
 * 现状：
 * - 原公开接口采集已停用；
 * - 改为账号密码登录 → 进入 ManageInfo 管理页 → 后续从登录后的页面/接口采集；
 * - 登录身份固定为「客户及供应商」，不会选择中国铁建/分供商等身份；
 * - 本轮完成登录、会话复用、入口页验证、列表筛选与调试快照；
 * - 筛选：进行中 + 快速询价/询比采购 + 仅显示可报名的；
 * - 零费用报名：标书费用和保证金都为 0 时自动勾选并提交报名；
 * - 列表、详情、附件、入库在后续迭代中接入（代码中已留出位置）。
 *
 * 运行：
 *   npm run crawler:crccep
 *
 * 首次登录：
 *   npm run crawler:crccep-login
 *   CRCCEP_HEADLESS=0 npm run crawler:crccep-login  # 有滑块时人工完成
 *
 * 可选环境变量：
 *   CRCCEP_HEADLESS=0        有头运行（人工验证码）
 *   CRCCEP_MANUAL_LOGIN=1    无头模式下也等待人工验证
 *   CRCCEP_REGISTER_DRY_RUN=1 只检查零费用标书，不提交报名
 *   CRAWLER_BROWSER=chromium 强制使用 Playwright Chromium
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Browser, BrowserContext, Page } from "@playwright/test";

import { prisma } from "../../lib/db";
import { launchCrawlerBrowser } from "./browser";
import { applyCrccepFilters } from "./crccep-filters";
import { registerZeroFeeTenders, type CrccepRegisterResult } from "./crccep-register";
import {
  CRCCEP_MANAGE_URL,
  ensureCrccepSession,
  loadCrccepConfig,
} from "./crccep-auth";

const SOURCE = "crccep";
const DEBUG_DIR = path.join(process.cwd(), ".data", "crawler-debug");

interface CrccepCandidate {
  externalId: string;
  title: string;
  sourceUrl: string;
}

async function saveDebugPage(
  page: Page,
  runId: number,
  suffix = "manage",
): Promise<void> {
  try {
    await mkdir(DEBUG_DIR, { recursive: true });
    const base = path.join(DEBUG_DIR, `crccep-${runId}-${suffix}`);
    await writeFile(`${base}.html`, await page.content(), "utf8");
    await page.screenshot({ path: `${base}.png`, fullPage: true });
    console.log(`[crawler:${SOURCE}] 调试快照：${base}.html / ${base}.png`);
  } catch (error) {
    console.warn(`[crawler:${SOURCE}] 调试快照保存失败`, error);
  }
}

/**
 * 登录后的列表入口。
 *
 * TODO 下一轮迭代在这里接入：
 * 1. 从 ManageInfo 页面或登录态接口读取招标公告列表；
 * 2. 按发布时间/公告类型筛选；
 * 3. 分页 + 去重；
 * 4. 返回候选公告。
 */
async function collectCandidates(
  page: Page,
  registration: CrccepRegisterResult,
): Promise<CrccepCandidate[]> {
  const title = await page.title().catch(() => "");
  const url = page.url();
  console.log(`[crawler:${SOURCE}] 登录后页面：${title || "(无标题)"} ${url}`);

  const collectable = registration.details.filter(
    (item) => item.status === "REGISTERED",
  );
  console.log(
    `[crawler:${SOURCE}] 可进入数据采集的标书：${collectable.length} 条`,
  );

  // TODO 下一轮迭代：只采集 collectable 中已报名成功的标书；
  // 非零费用、无弹窗、费用无法确认、包含「劳务」的标书一律不采集。
  return [];
}

async function markRun(
  runId: number,
  data: {
    status: "SUCCESS" | "PARTIAL" | "FAILED" | "STOPPED";
    scannedCount?: number;
    newCount?: number;
    itemsJson?: string;
    errorMessage?: string | null;
  },
): Promise<void> {
  await prisma.crawlRun.update({
    where: { id: runId },
    data: {
      status: data.status,
      finishedAt: new Date(),
      scannedCount: data.scannedCount ?? 0,
      newCount: data.newCount ?? 0,
      itemsJson: data.itemsJson ?? "[]",
      errorMessage: data.errorMessage ?? null,
    },
  });
}

async function main(): Promise<void> {
  const startedAt = new Date();
  const run = await prisma.crawlRun.create({
    data: {
      source: SOURCE,
      startedAt,
      status: "RUNNING",
      scannedCount: 0,
      newCount: 0,
      itemsJson: "[]",
    },
  });

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let page: Page | null = null;

  try {
    const config = await loadCrccepConfig();

    if (!config.enabled) {
      await markRun(run.id, {
        status: "STOPPED",
        errorMessage: "采集源已停用，未执行",
      });
      console.log(`[crawler:${SOURCE}] 采集源已停用`);
      return;
    }

    const headless = process.env.CRCCEP_HEADLESS !== "0";
    const manual = !headless || process.env.CRCCEP_MANUAL_LOGIN === "1";

    browser = await launchCrawlerBrowser({
      headless,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });

    context = await ensureCrccepSession(browser, config, { manual });

    page = await context.newPage();
    await page.goto(CRCCEP_MANAGE_URL, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForTimeout(5_000);

    if (page.url().includes("sso.crcc.cn")) {
      throw new Error("登录后仍被重定向到 SSO 登录页，请重新登录");
    }

    await saveDebugPage(page, run.id, "before-filters");
    const filters = await applyCrccepFilters(page);
    await saveDebugPage(page, run.id, "after-filters");

    const registration = await registerZeroFeeTenders(page);
    await saveDebugPage(page, run.id, "after-register");

    const candidates = await collectCandidates(page, registration);

    if (candidates.length === 0) {
      await markRun(run.id, {
        status: "PARTIAL",
        scannedCount: 0,
        newCount: 0,
        errorMessage:
          `筛选已应用：${filters.status} / ${filters.methods.join(" + ")} / ` +
          `${filters.onlyRegisterable ? "仅显示可报名的" : "未限制"}；` +
          `报名扫描 ${registration.scanned} 条，成功 ${registration.registered}，` +
          `非零费用 ${registration.skippedFee}，无弹窗 ${registration.skippedNoModal}，` +
          `无法确认 ${registration.skippedAmbiguous}，排除 ${registration.skippedExcluded}；` +
          "列表解析尚未接入",
      });
      console.log(
        `[crawler:${SOURCE}] 登录、筛选、报名检查完成；列表解析待接入，本轮不写入标讯`,
      );
      return;
    }

    // ------------------------------------------------------------
    // TODO 下一轮迭代：
    // 1. 逐条请求详情；
    // 2. 下载附件到 storage/crccep/；
    // 3. 去重后写入 opportunity；
    // 4. 投递 AI 解析任务并记录 crawl_run items。
    // ------------------------------------------------------------
    await markRun(run.id, {
      status: "PARTIAL",
      scannedCount: candidates.length,
      newCount: 0,
      errorMessage: "列表已读取，详情/入库流程待接入",
    });
    console.log(
      `[crawler:${SOURCE}] 候选 ${candidates.length} 条；详情/入库流程待接入`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (page) await saveDebugPage(page, run.id, "failed");
    await markRun(run.id, {
      status: "FAILED",
      errorMessage: message.slice(0, 500),
    });
    console.error(`[crawler:${SOURCE}] 失败：`, message);
    process.exitCode = 1;
  } finally {
    if (context) await context.close().catch(() => undefined);
    if (browser) await browser.close().catch(() => undefined);
    await prisma.crawlerConfig
      .updateMany({
        where: { source: SOURCE },
        data: { lastRunAt: startedAt },
      })
      .catch(() => undefined);
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error(`[crawler:${SOURCE}] 未捕获错误：`, error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
