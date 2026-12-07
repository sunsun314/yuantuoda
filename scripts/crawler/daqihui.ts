/**
 * 大企汇（https://www.daqihui.com/）采集框架。
 *
 * 当前状态：框架阶段，只做连通性检查和运行记录，
 * 列表解析、详情解析、入库逻辑尚未实现（见下方 TODO）。
 *
 * 运行：npm run crawler:daqihui
 *
 * 可选环境变量：
 *   DQH_BASE_URL     覆盖数据库中的平台地址
 *   DQH_LIMIT        每轮最多入库条数，默认 3
 *   DQH_HEADLESS     0 表示有头运行（调试/人工登录），默认无头
 *   DQH_TIMEOUT_MS   页面超时毫秒，默认 45000
 *
 * 实现顺序建议：
 *   1. 先用 DQH_HEADLESS=0 打开首页，确认列表页 URL 与 DOM 结构；
 *   2. 实现 fetchCandidates()，产出候选公告；
 *   3. 实现 parseDetail()，抽取正文、预算、截止时间、附件；
 *   4. 实现 persistNotice()，写入 opportunity 与 ai_parse_job；
 *   5. 把 IMPLEMENTATION_READY 改为 true。
 */
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "playwright";

import { prisma } from "../../lib/db";
import { enqueueAiParseJobOnce, findCrawlDuplicate } from "../../lib/crawler-dedup";
import { stringifyJson } from "../../lib/json";
import type { DemoFile, ParsedNotice } from "../../lib/types";
import {
  DAQIHUI_STATE_PATH,
  ensureDaqihuiSession,
  loadDaqihuiConfig,
} from "./daqihui-auth";

const SOURCE = "daqihui";
const SOURCE_LABEL = "大企汇";
const MARKET_URL =
  "https://qcs.daqihui.com/crm/index_html/sourcing/sourcing_supplier_opportunity_market_new";
const DEBUG_DIR = path.join(process.cwd(), ".data", "crawler-debug");

/** 完成下方 TODO 后改为 true，触发器才会执行完整采集流程。 */
const IMPLEMENTATION_READY = false;

const LIMIT = Math.max(1, Number(process.env.DQH_LIMIT ?? "3"));
const HEADLESS = process.env.DQH_HEADLESS !== "0";
const TIMEOUT_MS = Math.max(5000, Number(process.env.DQH_TIMEOUT_MS ?? "45000"));

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** 列表页中的一个候选公告。 */
interface DaqihuiCandidate {
  externalId: string;
  title: string;
  detailUrl: string;
  publishAt?: string | null;
}

/** 详情页解析结果，字段与 opportunity 对齐。 */
interface DaqihuiDetail {
  candidate: DaqihuiCandidate;
  purchaser: string | null;
  projectCode: string | null;
  budgetAmount: number | null;
  bidDeadline: Date | null;
  publishAt: Date | null;
  rawText: string;
  files: DemoFile[];
  parsed: ParsedNotice;
}

async function launchBrowser(): Promise<{
  browser: Browser;
  context: BrowserContext;
}> {
  const browser = await chromium.launch({
    headless: HEADLESS,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    viewport: { width: 1440, height: 900 },
    storageState: existsSync(DAQIHUI_STATE_PATH)
      ? DAQIHUI_STATE_PATH
      : undefined,
  });
  return { browser, context };
}

async function openHome(context: BrowserContext, baseUrl: string): Promise<Page> {
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT_MS);
  const response = await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  if (!response || !response.ok()) {
    throw new Error(
      `打开大企汇失败：HTTP ${response?.status() ?? "无响应"}（${baseUrl}）`,
    );
  }
  return page;
}

async function captureDebug(page: Page): Promise<string | null> {
  try {
    await mkdir(DEBUG_DIR, { recursive: true });
    const file = path.join(DEBUG_DIR, `daqihui-market-${Date.now()}.png`);
    await page.screenshot({ path: file });
    return file;
  } catch {
    return null;
  }
}

/**
 * TODO 1：解析列表页。
 * 建议先找到“招标公告/采购公告”列表入口与分页参数，
 * 返回去重后的候选公告（externalId 使用平台公告 ID 或详情 URL hash）。
 */
async function fetchCandidates(_page: Page): Promise<DaqihuiCandidate[]> {
  // TODO: 实现列表页选择器与翻页逻辑
  return [];
}

/**
 * TODO 2：打开详情页，抽取正文、预算、截止时间、采购人与附件。
 */
async function parseDetail(
  _page: Page,
  _candidate: DaqihuiCandidate,
): Promise<DaqihuiDetail> {
  throw new Error("parseDetail 尚未实现");
}

/**
 * TODO 3：写入 opportunity，并投递 ai_parse_job（有附件时）。
 * 参考 scripts/crawler/crccep.ts 的入库与文件下载逻辑。
 */
async function persistNotice(
  detail: DaqihuiDetail,
): Promise<{ id: number } | null> {
  const duplicate = await findCrawlDuplicate({
    source: SOURCE,
    externalId: detail.candidate.externalId,
    sourceUrl: detail.candidate.detailUrl,
    title: detail.candidate.title,
    purchaser: detail.purchaser,
  });
  if (duplicate.duplicate) {
    console.log(
      `[crawler:${SOURCE}] 跳过已存在公告 ${detail.candidate.externalId}（${duplicate.matchBy}）`,
    );
    return null;
  }

  try {
    const created = await prisma.opportunity.create({
      data: {
        title: detail.candidate.title.trim(),
        projectCode: detail.projectCode,
        source: SOURCE,
        sourceUrl: detail.candidate.detailUrl,
        externalId: detail.candidate.externalId,
        purchaser: detail.purchaser,
        budgetAmount: detail.budgetAmount,
        publishAt: detail.publishAt,
        bidDeadline: detail.bidDeadline,
        stage: "NEW",
        files: stringifyJson(detail.files),
        rawText: detail.rawText.slice(0, 50_000),
        parsedJson: stringifyJson(detail.parsed),
        parsedAt: new Date(),
        parseModel: "daqihui-scraper",
        parseConfidence: detail.parsed.confidence ?? 0.3,
        aiMissing: stringifyJson(detail.parsed.missing ?? []),
        bidFiles: "[]",
      },
    });

    if (detail.files.length > 0) {
      await enqueueAiParseJobOnce(created.id).catch((error) => {
        console.warn(`[crawler:${SOURCE}] AI 任务投递失败：`, error);
      });
    }

    return { id: created.id };
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      console.log(
        `[crawler:${SOURCE}] 并发重复，跳过 ${detail.candidate.externalId}`,
      );
      return null;
    }
    throw error;
  }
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

function printChecklist(): void {
  console.log(`[crawler:${SOURCE}] 框架已就绪，待实现项：`);
  console.log("  1. fetchCandidates()：解析列表页、分页与去重");
  console.log("  2. parseDetail()：解析详情正文、预算、截止时间、附件");
  console.log("  3. persistNotice()：写入 opportunity + ai_parse_job");
  console.log("  4. 登录已实现：会话失效时自动使用爬虫管理中的账号密码重新登录");
  console.log("  5. 完成后把 IMPLEMENTATION_READY 改为 true");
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

  try {
    const config = await loadDaqihuiConfig(LIMIT);
    if (!config.enabled) {
      await markRun(run.id, {
        status: "STOPPED",
        errorMessage: "采集源已停用，未执行",
      });
      console.log(`[crawler:${SOURCE}] 采集源已停用`);
      return;
    }

    const launched = await launchBrowser();
    browser = launched.browser;
    await ensureDaqihuiSession(launched.context, config);
    const page = await openHome(launched.context, MARKET_URL);
    const title = await page.title().catch(() => "");
    const linkCount = await page.locator("a").count().catch(() => 0);
    const screenshot = await captureDebug(page);

    let marketFrame = page.frames().find((frame) => frame.url().includes("/go/search"));
    if (!marketFrame) {
      await page.waitForTimeout(3000);
      marketFrame = page.frames().find((frame) => frame.url().includes("/go/search"));
    }
    let frameInfo = "";
    if (marketFrame) {
      const frameText = await marketFrame.locator("body").innerText().catch(() => "");
      frameInfo = `，商机 iframe ${frameText.length} 字符`;
    }
    console.log(
      `[crawler:${SOURCE}] 商机页连通：${MARKET_URL}，标题「${title}」，链接 ${linkCount} 个${frameInfo}`,
    );
    if (screenshot) console.log(`[crawler:${SOURCE}] 调试截图：${screenshot}`);

    if (!IMPLEMENTATION_READY) {
      printChecklist();
      await markRun(run.id, {
        status: "STOPPED",
        scannedCount: 0,
        newCount: 0,
        errorMessage:
          "框架阶段：已完成首页连通性检查；列表解析与详情解析待实现",
      });
      return;
    }

    // 以下流程在 IMPLEMENTATION_READY = true 后启用
    const candidates = (await fetchCandidates(page)).slice(0, config.maxItems);
    const createdItems: Array<{
      noticeId: string;
      externalId: string;
      title: string;
      sourceUrl: string;
    }> = [];

    for (const candidate of candidates) {
      const detailPage = await launched.context.newPage();
      try {
        await detailPage.goto(candidate.detailUrl, {
          waitUntil: "domcontentloaded",
        });
        const detail = await parseDetail(detailPage, candidate);
        const created = await persistNotice(detail);
        if (!created) continue;
        createdItems.push({
          noticeId: created.id.toString(),
          externalId: candidate.externalId,
          title: candidate.title,
          sourceUrl: candidate.detailUrl,
        });
      } finally {
        await detailPage.close().catch(() => undefined);
      }
    }

    await markRun(run.id, {
      status: createdItems.length > 0 ? "SUCCESS" : "PARTIAL",
      scannedCount: candidates.length,
      newCount: createdItems.length,
      itemsJson: stringifyJson(createdItems),
      errorMessage: createdItems.length === 0 ? "没有可入库的新公告" : null,
    });
    console.log(`[crawler:${SOURCE}] 完成：新增 ${createdItems.length} 条`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[crawler:${SOURCE}] 失败：`, message);
    await markRun(run.id, {
      status: "FAILED",
      errorMessage: message.slice(0, 500),
    });
  } finally {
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
