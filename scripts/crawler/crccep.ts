/**
 * 中建云采（bid.crccep.cn）登录态采集框架。
 *
 * 现状：
 * - 原公开接口采集已停用；
 * - 改为账号密码登录 → 进入 ManageInfo 管理页 → 后续从登录后的页面/接口采集；
 * - 登录身份固定为「客户及供应商」，不会选择中国铁建/分供商等身份；
 * - 登录、会话复用、入口页验证、列表筛选；
 * - 筛选：进行中 + 「快速询价」「询比采购」分两轮 + 仅显示可报名；
 * - 零费用报名：标书费用和保证金都为 0 时自动勾选并提交报名；
 * - 报名成功后从「查看」进入详情，下载「采购文件」附件并入库。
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
 *   CRCCEP_REGISTER_DELAY_MS 每条报名处理间隔（默认 3000ms，0 关闭）
 *   CRCCEP_REGISTER_BATCH_SIZE 每批报名后立即采集的条数（默认 5）
 *   CRCCEP_COLLECT_DELAY_MS 每条公告采集间隔（默认 3000ms，0 关闭）
 *   CRCCEP_DOWNLOAD_DELAY_MS 每个附件下载间隔（默认 500ms，0 关闭）
 *   CRAWLER_BROWSER=chromium 强制使用 Playwright Chromium
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Browser, BrowserContext, Page } from "@playwright/test";

import { prisma } from "../../lib/db";
import { stringifyJson } from "../../lib/json";
import { launchCrawlerBrowser } from "./browser";
import { applyCrccepFilters, CRCCEP_FILTERS } from "./crccep-filters";
import {
  COLLECT_DELAY_MS,
  DOWNLOAD_DELAY_MS,
  collectRegisteredTenders,
  type CrccepCollectResult,
} from "./crccep-collect";
import {
  REGISTER_DELAY_MS,
  registerZeroFeeTenders,
  type CrccepRegisterResult,
} from "./crccep-register";
import {
  CRCCEP_MANAGE_URL,
  ensureCrccepSession,
  loadCrccepConfig,
} from "./crccep-auth";

const SOURCE = "crccep";
const DEBUG_DIR = path.join(process.cwd(), ".data", "crawler-debug");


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

function emptyRegistration(): CrccepRegisterResult {
  return {
    scanned: 0,
    registered: 0,
    skippedNoModal: 0,
    skippedFee: 0,
    skippedAmbiguous: 0,
    skippedExcluded: 0,
    skippedAlready: 0,
    failed: 0,
    details: [],
  };
}

function emptyCollection(): CrccepCollectResult {
  return {
    scanned: 0,
    collected: 0,
    skippedDuplicate: 0,
    skippedNoFiles: 0,
    skippedUnregistered: 0,
    skippedExcluded: 0,
    supplemented: 0,
    failed: 0,
    items: [],
    details: [],
  };
}

interface CrccepMissedItem {
  noticeId: null;
  externalId: null;
  title: string;
  sourceUrl: null;
  stored: false;
  reason: string;
}

/** 扫描到但最终未入库的异常项（报名弹窗超时、失败等）。 */
function collectMissedItems(
  registration: CrccepRegisterResult,
  collection: CrccepCollectResult,
): CrccepMissedItem[] {
  const missed: CrccepMissedItem[] = [];
  for (const item of registration.details) {
    if (item.status === "SKIPPED_NO_MODAL") {
      missed.push({
        noticeId: null,
        externalId: null,
        title: item.title,
        sourceUrl: null,
        stored: false,
        reason: "报名弹窗等待超时，已跳过未入库",
      });
    } else if (item.status === "FAILED") {
      missed.push({
        noticeId: null,
        externalId: null,
        title: item.title,
        sourceUrl: null,
        stored: false,
        reason: item.message || "报名失败，未入库",
      });
    }
  }
  for (const item of collection.details) {
    if (item.status === "FAILED") {
      missed.push({
        noticeId: null,
        externalId: null,
        title: item.title,
        sourceUrl: null,
        stored: false,
        reason: item.message || "详情采集失败，未入库",
      });
    }
  }
  return missed;
}

function mergeRegistration(
  target: CrccepRegisterResult,
  source: CrccepRegisterResult,
): void {
  target.scanned += source.scanned;
  target.registered += source.registered;
  target.skippedNoModal += source.skippedNoModal;
  target.skippedFee += source.skippedFee;
  target.skippedAmbiguous += source.skippedAmbiguous;
  target.skippedExcluded += source.skippedExcluded;
  target.skippedAlready += source.skippedAlready;
  target.failed += source.failed;
  target.details.push(...source.details);
}

function mergeCollection(
  target: CrccepCollectResult,
  source: CrccepCollectResult,
): void {
  target.scanned += source.scanned;
  target.collected += source.collected;
  target.skippedDuplicate += source.skippedDuplicate;
  target.skippedNoFiles += source.skippedNoFiles;
  target.skippedUnregistered += source.skippedUnregistered;
  target.skippedExcluded += source.skippedExcluded;
  target.supplemented += source.supplemented;
  target.failed += source.failed;
  target.items.push(...source.items);
  target.details.push(...source.details);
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

    const registrationTotal = emptyRegistration();
    const collectionTotal = emptyCollection();
    const appliedFilters: string[] = [];
    const configuredMax = config.maxItemsPerRun;
    const envLimitRaw = Number(process.env.CRCCEP_COLLECT_LIMIT ?? "");
    const maxItems =
      Number.isFinite(envLimitRaw) && envLimitRaw > 0
        ? Math.min(configuredMax, Math.floor(envLimitRaw))
        : configuredMax;
    console.log(
      `[crawler:${SOURCE}] 每轮最多采集 ${maxItems} 条（配置 ${configuredMax} 条）`,
    );
    console.log(
      `[crawler:${SOURCE}] 间隔设置：报名 ${REGISTER_DELAY_MS}ms，每条公告 ${COLLECT_DELAY_MS}ms，每个附件 ${DOWNLOAD_DELAY_MS}ms`,
    );

    const listPage = page;
    const browserContext = context;
    const envBatchRaw = Number(process.env.CRCCEP_REGISTER_BATCH_SIZE ?? "5");
    const registerBatchSize =
      Number.isFinite(envBatchRaw) && envBatchRaw > 0
        ? Math.min(50, Math.floor(envBatchRaw))
        : 5;

    for (const [index, method] of CRCCEP_FILTERS.methods.entries()) {
      if (collectionTotal.collected >= maxItems) {
        console.log(
          `[crawler:${SOURCE}] 已达到每轮采集上限 ${maxItems} 条，停止后续筛选`,
        );
        break;
      }
      if (index > 0) {
        await listPage.goto(CRCCEP_MANAGE_URL, {
          waitUntil: "domcontentloaded",
          timeout: 60_000,
        });
        await listPage.waitForTimeout(5_000);
      }

      const registrationSkipTitles = new Set<string>();
      const collectionSkipTitles = new Set<string>();

      const collectStatus = async (
        collectStatusName: string,
        registration: CrccepRegisterResult,
        saveDebug: boolean,
      ) => {
        if (collectionTotal.collected >= maxItems) return;
        const remaining = Math.max(0, maxItems - collectionTotal.collected);
        if (remaining === 0) return;
        await listPage.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
        await listPage.waitForTimeout(5_000);
        await applyCrccepFilters(listPage, {
          method,
          onlyRegisterable: false,
          status: collectStatusName,
        });
        const collection = await collectRegisteredTenders(
          browserContext,
          listPage,
          registration,
          {
            limit: remaining,
            skipTitles: collectionSkipTitles,
            onProgress: async (current) => {
              const mergedCollection = {
                ...collectionTotal,
                ...current,
                items: [...collectionTotal.items, ...current.items],
                details: [...collectionTotal.details, ...current.details],
              };
              await prisma.crawlRun
                .update({
                  where: { id: run.id },
                  data: {
                    scannedCount: collectionTotal.scanned + current.scanned,
                    newCount: collectionTotal.collected + current.collected,
                    itemsJson: stringifyJson([
                      ...collectionTotal.items,
                      ...current.items,
                      ...collectMissedItems(registrationTotal, mergedCollection),
                    ]),
                  },
                })
                .catch(() => undefined);
            },
          },
        );
        mergeCollection(collectionTotal, collection);
        if (saveDebug) {
          await saveDebugPage(
            listPage,
            run.id,
            `method-${index + 1}-${method}-${collectStatusName}-collect`,
          );
        }
      };

      let batchIndex = 0;
      while (collectionTotal.collected < maxItems) {
        const remainingRegistrations = Math.max(
          0,
          maxItems - registrationTotal.registered,
        );
        if (remainingRegistrations === 0) break;
        if (batchIndex > 0) {
          await listPage.goto(CRCCEP_MANAGE_URL, {
            waitUntil: "domcontentloaded",
            timeout: 60_000,
          });
          await listPage.waitForTimeout(5_000);
        }

        const filters = await applyCrccepFilters(listPage, { method });
        if (batchIndex === 0) {
          appliedFilters.push(
            `${filters.status}/${method}` +
              (filters.onlyRegisterable ? "/仅显示可报名" : ""),
          );
          await saveDebugPage(
            listPage,
            run.id,
            `method-${index + 1}-${method}-filters`,
          );
        }

        const batchMax = Math.min(registerBatchSize, remainingRegistrations);
        const registration = await registerZeroFeeTenders(listPage, {
          maxRegistrations: batchMax,
          skipTitles: registrationSkipTitles,
        });
        mergeRegistration(registrationTotal, registration);
        if (batchIndex === 0) {
          await saveDebugPage(
            listPage,
            run.id,
            `method-${index + 1}-${method}-register`,
          );
        }
        if (registration.registered > 0) {
          console.log(
            `[crawler:${SOURCE}] ${method} 第 ${batchIndex + 1} 批报名成功 ${registration.registered} 条，立即进入详情采集`,
          );
        } else {
          console.log(
            `[crawler:${SOURCE}] ${method} 第 ${batchIndex + 1} 批无新报名，刷新列表补录已报名标书`,
          );
        }

        // 每报名一小批就立即刷新列表、采集详情并投递 AI 任务，避免等全部报名结束。
        await collectStatus(
          CRCCEP_FILTERS.status,
          registration,
          batchIndex === 0,
        );

        batchIndex += 1;
        if (registration.registered === 0) break;
        if (registration.registered < batchMax) break;
      }

      // 已参与列表作为历史已报名标书的补充入口，每个采购方式一轮结束后补录一次。
      if (collectionTotal.collected < maxItems) {
        await collectStatus(
          CRCCEP_FILTERS.participatedStatus,
          emptyRegistration(),
          true,
        );
      }
    }

    const status =
      collectionTotal.failed > 0 || collectionTotal.skippedNoFiles > 0
        ? "PARTIAL"
        : "SUCCESS";
    const missedItems = collectMissedItems(registrationTotal, collectionTotal);
    await markRun(run.id, {
      status,
      scannedCount: collectionTotal.scanned,
      newCount: collectionTotal.collected,
      itemsJson: stringifyJson([...collectionTotal.items, ...missedItems]),
      errorMessage:
        `筛选：${appliedFilters.join("；")}；` +
        `上限 ${maxItems} 条；` +
        `报名成功 ${registrationTotal.registered}；` +
        `无弹窗跳过 ${registrationTotal.skippedNoModal}；` +
        `采集 ${collectionTotal.collected} 条，重复 ${collectionTotal.skippedDuplicate}，` +
        `补充附件 ${collectionTotal.supplemented} 条，` +
        `无采购文件 ${collectionTotal.skippedNoFiles}，` +
        `劳务/租赁 ${collectionTotal.skippedExcluded}，失败 ${collectionTotal.failed}`,
    });
    console.log(
      `[crawler:${SOURCE}] 完成：报名 ${registrationTotal.registered} 条，` +
        `采集 ${collectionTotal.collected} 条，补充附件 ${collectionTotal.supplemented} 条，` +
        `无附件 ${collectionTotal.skippedNoFiles}，` +
        `劳务/租赁 ${collectionTotal.skippedExcluded}，失败 ${collectionTotal.failed}`,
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
