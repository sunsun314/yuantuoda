/**
 * 中铁鲁班（crecgec）后台采集：每轮只处理一条新公告。
 *
 * 登录：账号密码从 crawler_config 读取，优先复用 .data/crecgec-state.json；
 * 会话失效时自动登录，并识别图片验证码（最多 3 次）。
 * 识别失败或出现滑块/短信验证时转为 NEED_MANUAL_LOGIN，
 * 需执行一次 npm run crawler:login。
 * 运行：npm run crawler:crecgec
 *
 * 流程：
 * 1. 默认无头后台打开电子采购门户的“采购公告”列表；
 *    本地调试可设 CRECGEC_HEADLESS=0；
 * 2. 通过页面筛选：采购公告 + 询价采购 + 物资/机械设备 + 近一周；
 * 3. 从筛选结果里找第一条数据库中没有的公告；
 * 4. 打开详情，抽取基础字段，下载附件到共享存储 crecgec/；
 * 5. 写入 opportunity，并记录一轮 crawl_run；
 * 6. 没有新公告时只记录一轮成功（新增 0）。
 *
 * 默认无头；如需看页面：CRECGEC_HEADLESS=0 npm run crawler:crecgec
 *
 * 可选节流环境变量（毫秒，设为 0 关闭）：
 *   CRECGEC_PAGE_DELAY_MS      翻页间隔，默认 1000
 *   CRECGEC_ITEM_DELAY_MS      每条公告处理间隔，默认 3000
 *   CRECGEC_DOWNLOAD_DELAY_MS  每个附件下载间隔，默认 500
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "@playwright/test";

import { launchCrawlerBrowser } from "./browser";
import {
  NeedsManualLoginError,
  ensureCrecgecSession,
  loadCrecgecConfig,
} from "./crecgec-auth";

import { prisma } from "../../lib/db";
import {
  enqueueAiParseJobOnce,
  findCrawlDuplicate,
  normalizeCrawlTitle,
} from "../../lib/crawler-dedup";
import { stringifyJson } from "../../lib/json";
import { contentTypeFor, writeStorageFile } from "../../lib/storage";
import {
  extractLineItems,
  extractPageTablesWithContext,
  parseExtractedItemsFromTables,
  type ExtractedItem,
  type PageTableSnapshot,
} from "./extract";
import { generateItemsPdf } from "./items-pdf";
import { envDelayMs, sleep } from "./pacing";
import { parseCrecgecDeposit } from "./crecgec-deposit";
import {
  downloadSupplierResponseAttachments,
  openSupplierResponseInquiry,
} from "./crecgec-response";
import {
  extractItemsFromParsedAttachments,
  parseAttachmentFiles,
} from "./crecgec-items";
import { isSupportedDocument } from "../ai/document-text";
import { shanghaiDateTimeString } from "../../lib/convert";
import { parseChineseDateTime, parsePublishedAtFromText } from "../../lib/crawl-publish-time";
import {
  extractTenderCodeFromText,
  splitTenderTitle,
} from "../../lib/tender-title";
import type { DemoFile } from "../../lib/types";

const SOURCE = "crecgec";
const SOURCE_LABEL = "鲁班网";
const NOTICE_URL =
  "https://eproport.crecgec.com/#/notice/notice?noticeType=1";
const DEBUG_DIR = path.join(process.cwd(), ".data", "crawler-debug");

/** 页面筛选条件：采购公告 + 询价采购 + 物资/机械设备 + 近一周 */
const FILTER_NOTICE_TYPE = "采购公告";
const FILTER_PURCHASE_TYPE = "询价采购";
const FILTER_CATEGORIES = ["物资", "机械设备"] as const;
const FILTER_TIME_RANGE = "近一周";
/** 列表按发布时间滚动，单轮最多扫描前 50 页（约 500 条），避免只看前 3 页漏掉公告。 */
const MAX_LIST_PAGES = 50;
/** 节流间隔：可通过环境变量调整，设为 0 关闭。 */
const PAGE_DELAY_MS = envDelayMs("CRECGEC_PAGE_DELAY_MS", 1000);
const ITEM_DELAY_MS = envDelayMs("CRECGEC_ITEM_DELAY_MS", 3000);
const DOWNLOAD_DELAY_MS = envDelayMs("CRECGEC_DOWNLOAD_DELAY_MS", 500);

interface Candidate {
  title: string;
  href: string;
  externalId: string;
  /** 列表页显示的发布时间文本，详情页缺失时兜底 */
  publishDate: string;
  /** notice=招标公告，inquiry=询价采购；优先招标公告（通常有招标文件） */
  kind: "notice" | "inquiry";
}

interface ListRow {
  /** 在 tr.project 中的原始下标，用于点击对应行 */
  index: number;
  title: string;
  purchaser: string;
  purchaseType: string;
  publishDate: string;
}

interface CandidateSearchResult {
  candidates: Candidate[];
  scanned: number;
}

function decodeRedirect(href: string): { externalId: string; detailUrl: string } {
  const absolute = href.startsWith("http")
    ? href
    : `https://eproport.crecgec.com${href.startsWith("/") ? "" : "/"}${href}`;
  try {
    // 兼容两种链接：
    // 1) /assets/tmp/redirect.html?redirectPage=%2Fnotice%2Fnotice-detail%3FprojectId%3D...
    // 2) #/notice/notice-detail?projectId=...
    const decoded = decodeURIComponent(absolute);
    const direct = decoded.match(/[?&]projectId=([^&]+)/);
    const fromRedirect = decoded.match(/redirectPage=([^&]+)/);
    let projectId = direct?.[1] ?? "";
    if (!projectId && fromRedirect?.[1]) {
      const inner = decodeURIComponent(fromRedirect[1]);
      projectId = inner.match(/[?&]projectId=([^&]+)/)?.[1] ?? "";
    }
    return { externalId: projectId, detailUrl: absolute };
  } catch {
    return { externalId: "", detailUrl: absolute };
  }
}

function textBetween(body: string, labels: string[]): string | null {
  for (const label of labels) {
    const pattern = new RegExp(`${label}\\s*[：:]\\s*([^\\n\\r]{1,120})`);
    const match = body.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return null;
}

function parseChineseDate(body: string, labels: string[]): Date | null {
  for (const label of labels) {
    const pattern = new RegExp(
      `${label}[^\\d]{0,12}(20\\d{2})[年\\-/](\\d{1,2})[月\\-/](\\d{1,2})日?\\s*(\\d{1,2})?:?(\\d{2})?`,
    );
    const match = body.match(pattern);
    if (match) {
      const [, year, month, day, hour = "0", minute = "0"] = match;
      const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T${hour.padStart(2, "0")}:${minute.padStart(2, "0")}:00+08:00`;
      const date = new Date(iso);
      if (Number.isFinite(date.getTime())) return date;
    }
  }
  return null;
}

function parseBudget(body: string): number | null {
  const match = body.match(/(?:预算金额|项目金额|招标金额|采购预算)[^\d]{0,12}([\d,]+(?:\.\d+)?)\s*(万元|元)?/);
  if (!match) return null;
  const value = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  return match[2] === "万元" ? value * 10_000 : value;
}

function sanitizeFilename(value: string): string {
  return value.replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 120);
}

function detectExtension(
  url: string,
  contentType: string | null,
  body: Buffer,
): string {
  if (body.subarray(0, 4).toString("latin1") === "%PDF") return "pdf";
  if (body[0] === 0x50 && body[1] === 0x4b) return "zip";
  if (body[0] === 0xd0 && body[1] === 0xcf) return "doc";
  return extensionFor(url, contentType);
}

function extensionFor(url: string, contentType: string | null): string {
  const fromUrl = url.split("?")[0].match(/\.([a-zA-Z0-9]{2,5})$/)?.[1];
  if (fromUrl) return fromUrl.toLowerCase();
  if (contentType?.includes("pdf")) return "pdf";
  if (contentType?.includes("zip")) return "zip";
  if (contentType?.includes("word")) return "docx";
  if (contentType?.includes("excel")) return "xlsx";
  return "bin";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function clickFilterRadio(
  page: Page,
  group: string,
  text: string,
): Promise<void> {
  const label = page
    .locator(`nz-radio-group[formcontrolname="${group}"] label`)
    .filter({ hasText: new RegExp(`^\\s*${escapeRegExp(text)}\\s*$`) })
    .first();
  await label.waitFor({ state: "visible", timeout: 20_000 });
  const className = (await label.getAttribute("class")) ?? "";
  if (!className.includes("ant-radio-button-wrapper-checked")) {
    await label.click();
  }
}

/** 等待列表筛选区域就绪，替代固定 8 秒等待。 */
async function waitForNoticeListReady(page: Page): Promise<void> {
  await page
    .locator('nz-radio-group[formcontrolname="noticeType"]:visible')
    .first()
    .waitFor({ state: "visible", timeout: 20_000 })
    .catch(() => undefined);
  await page.waitForTimeout(500);
}

async function applyNoticeFilters(
  page: Page,
  category: (typeof FILTER_CATEGORIES)[number],
): Promise<void> {
  // 公告类型：采购公告
  await clickFilterRadio(page, "noticeType", FILTER_NOTICE_TYPE);
  // 采购类型：询价采购
  await clickFilterRadio(page, "purchaseType", FILTER_PURCHASE_TYPE);
  // 分类搜索：物资 / 机械设备
  await clickFilterRadio(page, "classify", category);
  // 发布时间：近一周
  await clickFilterRadio(page, "timeType", FILTER_TIME_RANGE);

  await page.getByRole("button", { name: "查询", exact: true }).click();
  await page
    .locator("tr.project")
    .first()
    .waitFor({ state: "visible", timeout: 30_000 })
    .catch(() => undefined);
  await page.waitForTimeout(500);
}

async function readNoticeRows(page: Page): Promise<ListRow[]> {
  return page.locator("tr.project").evaluateAll(
    (nodes, purchaseType) =>
      nodes
        .map((node, index) => {
          const cells = Array.from(node.querySelectorAll("td"));
          return {
            index,
            title: (node.querySelector("a")?.textContent ?? "")
              .replace(/\s+/g, " ")
              .trim(),
            purchaser: (cells[1]?.textContent ?? "")
              .replace(/\s+/g, " ")
              .trim(),
            purchaseType: (cells[2]?.textContent ?? "")
              .replace(/\s+/g, " ")
              .trim(),
            publishDate: (cells[3]?.textContent ?? "")
              .replace(/\s+/g, " ")
              .trim(),
          };
        })
        .filter(
          (row) =>
            row.title.length >= 8 &&
            row.purchaseType.includes(purchaseType) &&
            !/补遗|中标|结果|终止/.test(row.title),
        ),
    FILTER_PURCHASE_TYPE,
  );
}

async function openDetailFromRow(
  page: Page,
  rowIndex: number,
): Promise<{ href: string; externalId: string } | null> {
  const row = page.locator("tr.project").nth(rowIndex);
  const popupPromise = page.waitForEvent("popup", { timeout: 20_000 });
  await row.locator("a").first().click();
  const popup = await popupPromise;
  try {
    await popup.waitForURL(
      /notice(?:xj)?-detail|notice-detail|noticexj-detail/,
      { timeout: 30_000 },
    );
    await popup.waitForTimeout(300);
    const href = popup.url();
    const { externalId, detailUrl } = decodeRedirect(href);
    if (!externalId) return null;
    return { href: detailUrl, externalId };
  } finally {
    await popup.close().catch(() => undefined);
  }
}

async function goToNextListPage(page: Page): Promise<boolean> {
  const next = page.locator(".ant-pagination-next").first();
  if ((await next.count()) === 0) return false;
  const className = (await next.getAttribute("class")) ?? "";
  if (className.includes("ant-pagination-disabled")) return false;
  await next.click();
  await page
    .locator("tr.project")
    .first()
    .waitFor({ state: "visible", timeout: 20_000 })
    .catch(() => undefined);
  await page.waitForTimeout(300);
  await sleep(PAGE_DELAY_MS);
  return true;
}

async function findNextCandidates(
  page: Page,
  runId: number,
  limit: number,
): Promise<CandidateSearchResult> {
  let scanned = 0;
  const candidates: Candidate[] = [];
  const pendingExternalIds = new Set<string>();
  const pendingTitleKeys = new Set<string>();
  // 两类都要抓；按运行轮次轮换优先顺序，避免物资一直占满、机械设备饿死。
  const categories =
    runId % 2 === 0
      ? [...FILTER_CATEGORIES]
      : [...FILTER_CATEGORIES].reverse();

  for (const category of categories) {
    if (candidates.length >= limit) break;
    await applyNoticeFilters(page, category);
    console.log(`[crawler:crecgec] 已应用筛选：${category} / 询价采购 / 近一周`);

    for (
      let pageNo = 0;
      pageNo < MAX_LIST_PAGES && candidates.length < limit;
      pageNo += 1
    ) {
      const rows = await readNoticeRows(page);
      if (rows.length === 0) break;
      console.log(
        `[crawler:crecgec] 扫描列表：${category} 第 ${pageNo + 1} 页，${rows.length} 条`,
      );

      for (const row of rows) {
        if (candidates.length >= limit) break;
        scanned += 1;
        // 鲁班列表偶尔会重复展示同一标题（不同 externalId / 不同列表采购方文案），
        // 本轮内先按标准化标题去重，避免同一公告被处理两次。
        const pendingTitleKey = normalizeCrawlTitle(row.title);
        if (pendingTitleKeys.has(pendingTitleKey)) continue;

        let byTitle = await findCrawlDuplicate({
          source: SOURCE,
          title: row.title,
          purchaser: row.purchaser,
        });
        if (!byTitle.duplicate) {
          // 列表采购方文案可能与详情页不一致，再按同来源标准化标题兜底判重。
          byTitle = await findCrawlDuplicate({
            source: SOURCE,
            title: row.title,
          });
        }
        if (byTitle.duplicate) {
          console.log(
            `[crawler:crecgec] 跳过已存在公告 ${row.title.slice(0, 40)}（${byTitle.matchBy}）`,
          );
          continue;
        }

        let opened: { href: string; externalId: string } | null = null;
        try {
          opened = await openDetailFromRow(page, row.index);
        } catch (error) {
          console.warn(
            `[crawler:crecgec] 打开公告失败：${row.title.slice(0, 40)}`,
            error instanceof Error ? error.message : error,
          );
        }
        if (!opened) continue;
        if (pendingExternalIds.has(opened.externalId)) continue;

        const duplicate = await findCrawlDuplicate({
          source: SOURCE,
          externalId: opened.externalId,
          sourceUrl: opened.href,
          title: row.title,
          purchaser: row.purchaser,
        });
        if (duplicate.duplicate) {
          console.log(
            `[crawler:crecgec] 跳过已存在公告 ${opened.externalId}（${duplicate.matchBy}）`,
          );
          continue;
        }

        pendingExternalIds.add(opened.externalId);
        pendingTitleKeys.add(pendingTitleKey);
        candidates.push({
          title: row.title,
          href: opened.href,
          externalId: opened.externalId,
          publishDate: row.publishDate,
          kind: opened.href.includes("noticexj-detail") ? "inquiry" : "notice",
        });
      }

      if (candidates.length >= limit) break;
      try {
        if (!(await goToNextListPage(page))) break;
      } catch (error) {
        console.warn(
          "[crawler:crecgec] 翻页失败，停止当前分类",
          error instanceof Error ? error.message : error,
        );
        break;
      }
    }
  }

  return { candidates, scanned };
}

async function downloadAttachments(
  page: Page,
  context: BrowserContext,
  externalId: string,
): Promise<{ files: DemoFile[]; note: string | null }> {
  const files: DemoFile[] = [];
  const seen = new Set<string>();
  let attempted = 0;

  // 1) 详情页常用 PDF iframe：/jslib/pdf/index.html?file=<encoded pdf url>
  const iframeSources = await page.locator("iframe").evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("src") ?? ""),
  );
  for (const src of iframeSources) {
    if (!src || !src.includes("file=") || attempted >= 5) continue;
    try {
      const iframeUrl = new URL(src, page.url());
      const fileUrl = iframeUrl.searchParams.get("file");
      if (!fileUrl || seen.has(fileUrl)) continue;
      seen.add(fileUrl);
      await sleep(DOWNLOAD_DELAY_MS);
      attempted += 1;
      const response = await context.request.get(fileUrl, {
        timeout: 60_000,
        headers: { Referer: page.url() },
      });
      if (!response.ok()) continue;
      const contentType = response.headers()["content-type"] ?? null;
      if (contentType?.includes("text/html")) continue;
      const body = await response.body();
      if (body.length === 0) continue;
      const ext = detectExtension(fileUrl, contentType, body);
      const filename = `${sanitizeFilename(externalId)}-招标文件-${attempted}.${ext}`;
      const stored = await writeStorageFile(`crecgec/${filename}`, body, {
        contentType: contentType ?? contentTypeFor(filename),
        upsert: true,
      });
      files.push({
        name: filename,
        type: "TENDER",
        path: stored.url,
        size: stored.size,
      });
    } catch {
      // 单个附件失败继续
    }
  }

  const anchors = await page.locator("a").evaluateAll((elements) =>
    elements.map((element) => ({
      text: (element.textContent ?? "").trim(),
      href: element.getAttribute("href") ?? "",
    })),
  );

  for (const anchor of anchors) {
    if (attempted >= 5) break;
    if (!anchor.href || anchor.href.startsWith("javascript:")) continue;
    const looksLikeFile =
      /附件|下载|招标文件|采购文件|公告文件|谈判文件|询价书/.test(anchor.text) ||
      /download|attach|file|\.pdf|\.zip|\.docx?|\.xlsx?/i.test(anchor.href);
    if (!looksLikeFile) continue;

    const absolute = anchor.href.startsWith("http")
      ? anchor.href
      : new URL(anchor.href, page.url()).toString();
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    await sleep(DOWNLOAD_DELAY_MS);
    attempted += 1;

    try {
      const response = await context.request.get(absolute, { timeout: 45_000 });
      if (!response.ok()) continue;
      const contentType = response.headers()["content-type"] ?? null;
      if (contentType?.includes("text/html")) continue;
      const body = await response.body();
      if (body.length === 0) continue;

      const ext = detectExtension(absolute, contentType, body);
      const baseName =
        anchor.text && anchor.text.length <= 80
          ? sanitizeFilename(anchor.text)
          : `${externalId}-附件-${attempted}`;
      const filename = `${sanitizeFilename(externalId)}-${baseName}.${ext}`;
      const stored = await writeStorageFile(`crecgec/${filename}`, body, {
        contentType: contentType ?? contentTypeFor(filename),
        upsert: true,
      });

      files.push({
        name: filename,
        type: "TENDER",
        path: stored.url,
        size: stored.size,
      });
    } catch {
      // 单个附件失败不阻塞整轮；继续尝试下一个。
    }
  }

  return {
    files,
    note: files.length === 0 ? "未找到可直接下载的招标文件，请在详情页人工确认" : null,
  };
}

interface CollectedNotice {
  noticeId: string;
  externalId: string;
  title: string;
  sourceUrl: string;
  hasFiles: boolean;
  note: string | null;
}

async function processCandidate(
  page: Page,
  context: BrowserContext,
  next: Candidate,
  runId: number,
): Promise<CollectedNotice | null> {
  // 鲁班详情页是 hash 路由 SPA：直接 page.goto 到另一个 #/notice/... 只会改 hash，
  // 不会销毁上一个详情页的 DOM，容易读到上一条公告的标题/正文，却配上当前商机的附件。
  // 先离开当前文档，强制完整加载目标详情页。
  await page.goto("about:blank", { waitUntil: "domcontentloaded" }).catch(() => undefined);
  await page.goto(next.href, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await Promise.race([
    page.locator("h1").first().waitFor({ state: "visible", timeout: 15_000 }),
    page
      .getByText(/项目编号|招标编号|采购编号|询价公告|采购公告/)
      .first()
      .waitFor({ state: "visible", timeout: 15_000 }),
  ]).catch(() => undefined);
  await page.waitForTimeout(500);

  const finalUrl = page.url();
  if (finalUrl.includes("passport.crecgec.com")) {
    throw new Error("打开详情时被重定向到登录页，请重新登录");
  }

  const body = await page.locator("body").innerText().catch(() => "");
  const rawTitle =
    (await page.locator("h1").first().innerText().catch(() => "")) ||
    next.title;

  if (!rawTitle || rawTitle.trim().length < 4) {
    throw new Error("未能识别公告标题");
  }

  const explicitCode =
    textBetween(body, ["项目编号", "招标编号", "采购编号", "招标项目编号"]) ??
    extractTenderCodeFromText(body);
  const { title, tenderCode } = splitTenderTitle(rawTitle, explicitCode);
  const projectCode = explicitCode ?? tenderCode;
  const purchaser =
    textBetween(body, ["招标人", "采购人", "招标单位", "采购单位"]) ?? null;
  const location =
    textBetween(body, ["项目所在地", "项目地点", "所在地"]) ?? null;
  const budgetAmount = parseBudget(body);
  const bidDeadline = parseChineseDate(body, [
    "投标截止时间",
    "递交截止时间",
    "响应截止时间",
    "报价截止时间",
  ]);
  const openAt = parseChineseDate(body, ["开标时间"]);
  const signupDeadline = parseChineseDate(body, ["报名截止时间"]);
  const publishAt =
    parsePublishedAtFromText(body) ?? parseChineseDateTime(next.publishDate);

  // 先采集详情页正文和详情页附件，再点击「我要响应」进入供应商页面
  const detailPageTables = await extractPageTablesWithContext(page);
  const bodyLineItems = await extractLineItems(page);
  const { files: detailFiles, note: detailDownloadNote } = await downloadAttachments(
    page,
    context,
    next.externalId,
  );

  const supplierExpectedTokens = [
    projectCode,
    tenderCode,
    purchaser,
    title,
    rawTitle,
    ...bodyLineItems.slice(0, 5).map((item) => item.name),
  ].filter(
    (value): value is string =>
      typeof value === "string" && value.trim().length >= 4,
  );
  const supplierPage = await openSupplierResponseInquiry(
    page,
    context,
    supplierExpectedTokens,
  );
  let supplierFiles: DemoFile[] = [];
  let supplierPageTables: PageTableSnapshot[] = [];
  let supplierLineItems: ExtractedItem[] = [];
  let supplierBody = "";
  if (supplierPage) {
    // 「询价信息」默认展示标的明细，先提取页面表格，再切到附件列表下载文件
    supplierPageTables = await extractPageTablesWithContext(supplierPage);
    supplierLineItems = await extractLineItems(supplierPage);
    supplierBody = await supplierPage.locator("body").innerText().catch(() => "");
    supplierFiles = await downloadSupplierResponseAttachments(
      supplierPage,
      context,
      next.externalId,
      detailFiles.length,
    );
    if (supplierPage !== page) {
      await supplierPage.close().catch(() => undefined);
    }
  }

  // 供应商「询价信息」中的标的附件优先保留，详情页附件作为补充
  const files: DemoFile[] = [];
  const seenFileNames = new Set<string>();
  for (const file of [...supplierFiles, ...detailFiles]) {
    const key = file.name.trim().toLowerCase();
    if (key && seenFileNames.has(key)) continue;
    if (key) seenFileNames.add(key);
    files.push(file);
  }
  let note = files.length > 0 ? null : detailDownloadNote;

  // 标的明细优先级：物资需求一览表 > 询价采购文件 > 正文
  const allPageTables = [...detailPageTables, ...supplierPageTables];
  const itemsFromPageContext = (keyword: string): ExtractedItem[] =>
    parseExtractedItemsFromTables(
      allPageTables
        .filter((table) =>
          table.context.replace(/\s+/g, "").includes(keyword),
        )
        .map((table) => table.rows),
    );
  const parsedAttachments =
    files.length > 0 ? await parseAttachmentFiles(files) : [];

  let lineItems: ExtractedItem[] = [];
  let lineItemsSource = "";
  const prioritySteps: Array<{
    source: string;
    load: () => ExtractedItem[] | Promise<ExtractedItem[]>;
  }> = [
    { source: "页面【物资需求一览表】", load: () => itemsFromPageContext("物资需求一览表") },
    {
      source: "附件【物资需求一览表】",
      load: () => extractItemsFromParsedAttachments(parsedAttachments, "物资需求一览表"),
    },
    { source: "页面【询价采购文件】", load: () => itemsFromPageContext("询价采购文件") },
    {
      source: "附件【询价采购文件】",
      load: () => extractItemsFromParsedAttachments(parsedAttachments, "询价采购文件"),
    },
    {
      source: "正文",
      load: () =>
        bodyLineItems.length > 0 ? bodyLineItems : supplierLineItems,
    },
  ];
  for (const step of prioritySteps) {
    const items = await step.load();
    if (items.length > 0) {
      lineItems = items;
      lineItemsSource = step.source;
      break;
    }
  }
  console.log(
    `[crawler:crecgec] 标的明细来源：${lineItemsSource || "无"}（${lineItems.length} 行）`,
  );

  // 没有可下载附件时，根据标的明细生成一份 PDF
  if (files.length === 0 && lineItems.length > 0) {
    try {
      const generated = await generateItemsPdf({
        title: title.trim(),
        externalId: next.externalId,
        purchaser,
        projectCode,
        items: lineItems,
      });
      files.push(generated);
      note = "未找到原始附件，已根据标的明细生成 PDF";
    } catch (error) {
      note = `标的明细 PDF 生成失败：${
        error instanceof Error ? error.message : String(error)
      }`;
    }
  }

  const firstItem = lineItems[0];
  const totalQty = lineItems.reduce((sum, item) => sum + (item.qty || 0), 0);
  const delivery =
    firstItem?.remark?.match(/交货期：([^；]+)/)?.[1] ?? null;
  const deliveryAddress =
    firstItem?.remark?.match(/送货地址：([^；]+)/)?.[1] ?? null;

  const missing = ["品类", "验收方式", "付款方式"];
  if (!firstItem) {
    missing.push("规格要求", "数量");
  } else if (!firstItem.spec) {
    missing.push("规格要求");
  }
  const parsedBidDeadline = shanghaiDateTimeString(bidDeadline);
  if (!parsedBidDeadline) missing.push("投标截止时间");

  // 鲁班网详情页展示「保证金:2300元 / 保证金:0元」，解析为结构化字段
  const deposit = parseCrecgecDeposit(body);
  const resolvedDeposit =
    deposit.amount !== null ? deposit : parseCrecgecDeposit(supplierBody);

  const parsed = {
    classification: firstItem ? "SIMPLE" : "UNKNOWN",
    classificationReason: firstItem
      ? "已从询价公告提取标的明细，品类与响应要求仍需人工确认"
      : "爬虫自动抓取，品类与规格需人工确认",
    confidence: firstItem ? 0.6 : 0.3,
    model: "crecgec-scraper",
    parsedAt: new Date().toISOString(),
    fields: {
      bidDeadline: parsedBidDeadline,
      projectLocation: location ?? deliveryAddress,
      product: firstItem?.name ?? title,
      specification: firstItem?.spec ?? null,
      unit: firstItem?.unit ?? "批",
      quantity: firstItem ? totalQty || 1 : 1,
      batch: null,
      delivery,
      payment: null,
      depositMentioned: resolvedDeposit.mentioned,
      depositAmount: resolvedDeposit.amount,
      depositRequired: resolvedDeposit.required,
    },
    missing,
    requirements: lineItems.map((item) => ({
      lineNo: item.lineNo,
      name: item.name,
      spec: item.spec,
      unit: item.unit,
      qty: item.qty,
      unitPrice: null,
      amount: null,
      leadDays: null,
      remark: item.remark ?? null,
    })),
    notice: { status: "NEW" },
  };

  let created;
  try {
    created = await prisma.opportunity.create({
      data: {
        title: title.trim(),
        projectCode,
        tenderCode,
        source: SOURCE,
        sourceUrl: finalUrl,
        externalId: next.externalId,
        purchaser,
        regionCode: null,
        budgetAmount,
        publishAt,
        signupDeadline,
        bidDeadline,
        openAt,
        depositRequired: resolvedDeposit.required,
        caRequired: null,
        categoryCode: null,
        isCore: false,
        stage: "NEW",
        files: stringifyJson(files),
        rawText: body.slice(0, 50_000),
        parsedJson: stringifyJson(parsed),
        parsedAt: new Date(),
        parseModel: "crecgec-scraper",
        parseConfidence: firstItem ? 0.6 : 0.3,
        aiMissing: stringifyJson(parsed.missing),
        bidFiles: "[]",
      },
    });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      console.log(`[crawler:crecgec] 并发重复，跳过 ${next.externalId}`);
      return null;
    }
    throw error;
  }

  // 无论是否有可解析附件，都只投递异步 AI 任务，不在爬虫进程内同步做分类/筛选。
  await enqueueAiParseJobOnce(created.id).catch((error) => {
    console.warn("[crawler:crecgec] AI 任务投递失败：", error);
  });

  await prisma.operationLog.create({
    data: {
      userName: "采集任务",
      action: "crawl.crecgec",
      bizType: "SYSTEM",
      bizId: runId,
      summary: `采集 1 条公告：${created.title}`,
      afterJson: stringifyJson({
        noticeId: created.id,
        externalId: next.externalId,
        files: files.map((file) => file.path),
      }),
    },
  });

  console.log(`[crawler:crecgec] 新增公告：${created.title}`);
  console.log(`[crawler:crecgec] 附件 ${files.length} 个`);

  return {
    noticeId: created.id.toString(),
    externalId: next.externalId,
    title: created.title,
    sourceUrl: finalUrl,
    hasFiles: files.length > 0,
    note,
  };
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
  let debugPage: Page | null = null;

  try {
    const config = await loadCrecgecConfig();
    if (!config.enabled) {
      await prisma.crawlRun.update({
        where: { id: run.id },
        data: {
          status: "STOPPED",
          finishedAt: new Date(),
          errorMessage: "采集源已停用，未执行",
        },
      });
      console.log("[crawler:crecgec] 采集源已停用");
      return;
    }

    const forceRun = process.env.CRECGEC_FORCE_RUN === "1";
    if (!forceRun && config.lastRunAt) {
      const elapsed = Date.now() - config.lastRunAt.getTime();
      const intervalMs = Math.max(30, config.intervalMinutes) * 60_000;
      if (elapsed < intervalMs) {
        const minutes = Math.ceil((intervalMs - elapsed) / 60_000);
        await prisma.crawlRun.update({
          where: { id: run.id },
          data: {
            status: "STOPPED",
            finishedAt: new Date(),
            errorMessage: `距离上次运行不足 ${config.intervalMinutes} 分钟，请 ${minutes} 分钟后再试`,
          },
        });
        console.log(
          `[crawler:crecgec] 频率限制：请 ${minutes} 分钟后再运行`,
        );
        return;
      }
    }

    browser = await launchCrawlerBrowser({
      // 默认后台无头运行；本地需要看页面时设置 CRECGEC_HEADLESS=0。
      headless: process.env.CRECGEC_HEADLESS !== "0",
      args: [
        "--disable-blink-features=AutomationControlled",
        "--no-proxy-server",
      ],
    });
    context = await ensureCrecgecSession(browser, config, { manual: false });
    await prisma.crawlerConfig.updateMany({
      where: { source: SOURCE },
      data: { lastRunAt: startedAt },
    }).catch(() => undefined);

    const page = await context.newPage();
    debugPage = page;
    await page.goto(NOTICE_URL, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    // 无头模式下 CAS / Angular 首屏较慢，等待筛选控件就绪。
    await waitForNoticeListReady(page);

    const maxItems = config.maxItemsPerRun;
    console.log(
      `[crawler:crecgec] 间隔设置：翻页 ${PAGE_DELAY_MS}ms，每条公告 ${ITEM_DELAY_MS}ms，每个附件 ${DOWNLOAD_DELAY_MS}ms`,
    );
    const items: CollectedNotice[] = [];
    let scannedTotal = 0;
    let lastError: string | null = null;
    const debugOnlyId = process.env.CRECGEC_ONLY_ID?.trim() || "";
    const debugOnlyUrl = process.env.CRECGEC_ONLY_URL?.trim() || "";
    const debugOnlyTarget = Boolean(debugOnlyId || debugOnlyUrl);

    const updateProgress = async (): Promise<void> => {
      await prisma.crawlRun
        .update({
          where: { id: run.id },
          data: {
            scannedCount: scannedTotal,
            newCount: items.length,
            itemsJson: stringifyJson(
              items.map((item) => ({
                noticeId: item.noticeId,
                externalId: item.externalId,
                title: item.title,
                sourceUrl: item.sourceUrl,
              })),
            ),
          },
        })
        .catch(() => undefined);
    };

    let candidates: Candidate[] = [];
    if (debugOnlyTarget) {
      const href =
        debugOnlyUrl ||
        `https://eproport.crecgec.com/#/notice/noticexj-detail?projectId=${debugOnlyId}&tenantId=1`;
      const decoded = decodeRedirect(href);
      const externalId = debugOnlyId || decoded.externalId;
      if (!externalId) {
        console.warn("[crawler:crecgec] CRECGEC_ONLY_ID / URL 未解析出公告 ID");
      } else {
        candidates = [
          {
            title: "",
            href,
            externalId,
            publishDate: "",
            kind: href.includes("noticexj-detail") ? "inquiry" : "notice",
          },
        ];
        console.log(`[crawler:crecgec] 调试模式仅处理指定公告：${externalId}`);
      }
    } else {
      // 一次遍历列表收集本轮候选，避免每采一条都回到列表第一页重扫
      const found = await findNextCandidates(page, run.id, maxItems);
      candidates = found.candidates;
      scannedTotal += found.scanned;
      if (candidates.length === 0) {
        console.log(
          `[crawler:crecgec] 本轮查找没有新公告（累计扫描 ${scannedTotal} 条）`,
        );
      }
    }
    await updateProgress();

    for (const [index, next] of candidates.entries()) {
      if (items.length >= maxItems) break;
      try {
        const item = await processCandidate(page, context, next, run.id);
        if (item) {
          items.push(item);
          console.log(
            `[crawler:crecgec] 本轮已采集 ${items.length}/${maxItems} 条`,
          );
          await updateProgress();
        }
      } catch (error) {
        if (error instanceof NeedsManualLoginError) throw error;
        lastError = error instanceof Error ? error.message : String(error);
        console.error(
          `[crawler:crecgec] 采集失败：${next.title.slice(0, 40)}`,
          lastError,
        );
        await updateProgress();
        break;
      }
      if (
        ITEM_DELAY_MS > 0 &&
        index < candidates.length - 1 &&
        items.length < maxItems
      ) {
        console.log(
          `[crawler:crecgec] 等待 ${(ITEM_DELAY_MS / 1000).toFixed(1)} 秒后处理下一条`,
        );
        await sleep(ITEM_DELAY_MS);
      }
    }

    const finishedAt = new Date();
    const newCount = items.length;
    const status: "SUCCESS" | "PARTIAL" | "FAILED" =
      newCount === 0 && lastError
        ? "FAILED"
        : lastError || items.some((item) => !item.hasFiles)
          ? "PARTIAL"
          : "SUCCESS";
    const notes = [
      ...new Set(
        [...(lastError ? [lastError] : []), ...items.map((item) => item.note)]
          .filter((item): item is string => Boolean(item)),
      ),
    ];
    const errorMessage =
      notes.length > 0
        ? notes.join("；").slice(0, 500)
        : newCount === 0
          ? "没有新公告"
          : null;

    await prisma.crawlRun.update({
      where: { id: run.id },
      data: {
        status,
        finishedAt,
        scannedCount: scannedTotal,
        newCount,
        itemsJson: stringifyJson(
          items.map((item) => ({
            noticeId: item.noticeId,
            externalId: item.externalId,
            title: item.title,
            sourceUrl: item.sourceUrl,
          })),
        ),
        errorMessage,
      },
    });

    if (newCount === 0) {
      console.log(`[crawler:crecgec] 本轮没有新公告（扫描 ${scannedTotal} 条）`);
    } else {
      console.log(
        `[crawler:crecgec] 本轮完成：新增 ${newCount} 条（上限 ${maxItems} 条）`,
      );
    }
    await browser.close();
  } catch (error) {
    if (error instanceof NeedsManualLoginError) {
      await prisma.crawlRun.update({
        where: { id: run.id },
        data: {
          status: "NEED_MANUAL_LOGIN",
          finishedAt: new Date(),
          errorMessage: error.screenshotPath
            ? `${error.message}；截图：${error.screenshotPath}`
            : error.message,
        },
      });
      console.error("[crawler:crecgec] 需要人工登录：", error.message);
      if (error.screenshotPath) {
        console.error("[crawler:crecgec] 登录截图：", error.screenshotPath);
      }
      process.exitCode = 1;
      return;
    }

    const message = error instanceof Error ? error.message : String(error);
    await prisma.crawlRun.update({
      where: { id: run.id },
      data: {
        status: "FAILED",
        finishedAt: new Date(),
        errorMessage: message.slice(0, 500),
      },
    });
    if (debugPage) {
      try {
        await mkdir(DEBUG_DIR, { recursive: true });
        await writeFile(
          path.join(DEBUG_DIR, `${run.id}.html`),
          await debugPage.content(),
          "utf8",
        );
        await debugPage.screenshot({
          path: path.join(DEBUG_DIR, `${run.id}.png`),
          fullPage: true,
        });
      } catch {
        // 忽略调试信息保存失败
      }
    }
    if (browser) await browser.close().catch(() => undefined);
    console.error("[crawler:crecgec] 失败：", message);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main();
