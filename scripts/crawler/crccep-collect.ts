/**
 * 中建云采：已报名标书的详情采集。
 *
 * 触发条件：
 * - 列表行状态为已报名（按钮显示「查看」）；
 * - 包括本轮自动报名成功的标书，也包括历史上已经报名、
 *   但本地库被清理后不存在记录的标书；
 * - 点击查看进入详情页，找到「采购文件」附件列表；
 * - 下载附件并保存到 storage/crccep/<externalId>/。
 *
 * 劳务、租赁标书仍然跳过；本地已存在的标书不重复入库，
 * 但会打开详情核对附件：源站补充了新文件时下载并追加到原标讯，并写入补充标记。
 */
import { createHash } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { BrowserContext, Locator, Page } from "@playwright/test";
import { envDelayMs, sleep } from "./pacing";

import { prisma } from "../../lib/db";
import {
  enqueueAiParseJobOnce,
  findCrawlDuplicate,
  normalizeCrawlTitle,
} from "../../lib/crawler-dedup";
import { stringifyJson } from "../../lib/json";
import { shanghaiDateTimeString } from "../../lib/convert";
import {
  parsePublishedAtFromText,
  parseResponseDeadlineFromText,
} from "../../lib/crawl-publish-time";
import { splitTenderTitle } from "../../lib/tender-title";
import { safeFileName, writeStorageFile } from "../../lib/storage";
import { isSupportedDocument } from "../ai/document-text";
import type { DemoFile } from "../../lib/types";
import type {
  CrccepRegisterDetail,
  CrccepRegisterResult,
} from "./crccep-register";
import { containsExcludedKeyword } from "./crccep-register";
import {
  CRCCEP_RECENT_HOURS,
  crccepRecentCutoff,
  hasLoadedOlderThanCutoff,
  isOlderThanCutoff,
  loadMoreCrccepCards,
} from "./crccep-list";
import { normalizeRequirements, readFiles, readParsed } from "../../lib/mappers";
import {
  requirementsFromDomTables,
  requirementsFromText,
} from "../../lib/crawler-material";

const SOURCE = "crccep";
const VIEW_PATTERN = /^(查看|查看详情)$/;
/** 每条公告采集后的间隔 / 每个附件下载间隔，可通过环境变量调整，设为 0 关闭。 */
export const COLLECT_DELAY_MS = envDelayMs("CRCCEP_COLLECT_DELAY_MS", 3000);
export const DOWNLOAD_DELAY_MS = envDelayMs("CRCCEP_DOWNLOAD_DELAY_MS", 500);
/** 重复标讯附件核对冷却时间，默认 4 小时；设为 0 关闭冷却。 */
const FILE_CHECK_COOLDOWN_HOURS = (() => {
  const raw = Number(process.env.CRCCEP_FILE_CHECK_INTERVAL_HOURS ?? "4");
  return Number.isFinite(raw) && raw >= 0 ? raw : 4;
})();
const FILE_CHECK_COOLDOWN_MS = FILE_CHECK_COOLDOWN_HOURS * 60 * 60 * 1000;

function shouldSkipDuplicateFileCheck(
  parsedJson: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (FILE_CHECK_COOLDOWN_MS <= 0) return false;
  const checkedAtRaw = readParsed(parsedJson)?.notice?.lastFileCheckedAt;
  if (!checkedAtRaw) return false;
  const checkedAt = Date.parse(checkedAtRaw);
  if (!Number.isFinite(checkedAt)) return false;
  return now.getTime() - checkedAt < FILE_CHECK_COOLDOWN_MS;
}

const FILE_EXTENSION_PATTERN =
  /\.(pdf|docx?|xlsx?|zip|rar|7z)(?:$|[?#])/i;
const DOWNLOAD_HINT_PATTERN = /下载|附件|采购文件|招标文件|询价文件/;
const DOWNLOAD_URL_PATTERN = /download|attach|file|fujian|oss/i;

export interface CrccepCollectItem {
  noticeId: string;
  externalId: string;
  title: string;
  sourceUrl: string | null;
}

export interface CrccepCollectDetail {
  title: string;
  status:
    | "COLLECTED"
    | "SKIPPED_DUPLICATE"
    | "SKIPPED_NO_FILES"
    | "SKIPPED_UNREGISTERED"
    | "FAILED";
  files: number;
  message?: string;
}

export interface CrccepCollectResult {
  scanned: number;
  collected: number;
  skippedDuplicate: number;
  skippedNoFiles: number;
  skippedUnregistered: number;
  skippedExcluded: number;
  supplemented: number;
  failed: number;
  items: CrccepCollectItem[];
  details: CrccepCollectDetail[];
}

async function isVisible(locator: Locator): Promise<boolean> {
  return locator.isVisible().catch(() => false);
}

async function findRowRoot(button: Locator): Promise<Locator> {
  for (const tag of ["tr", "li"]) {
    const node = button.locator(`xpath=ancestor::${tag}[1]`);
    if (await node.count().catch(() => 0)) return node;
  }
  for (const className of [
    "el-table__row",
    "ant-table-row",
    "el-card",
    "ant-card",
    "list-item",
    "card",
    "item",
  ]) {
    const node = button.locator(
      `xpath=ancestor::*[contains(@class,'${className}')][1]`,
    );
    if (await node.count().catch(() => 0)) return node;
  }

  // 没有标准行容器时，向上找最近的、包含标题文本的祖先，避免爬到 body/html
  // 后把多个标书当成同一行。
  for (let level = 1; level <= 8; level += 1) {
    const node = button.locator(`xpath=ancestor::*[${level}]`);
    if (!(await node.count().catch(() => 0))) break;
    const text = await node.innerText().catch(() => "");
    const lines = text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const hasTitle = lines.some(
      (line) =>
        line.length >= 2 &&
        !/^(报名|立即报名|已报名|查看|查看详情|进行中|快速询价|询比采购)$/u.test(
          line,
        ),
    );
    if (hasTitle) return node;
  }

  return button.locator("xpath=ancestor::*[2]");
}

async function rowTitle(row: Locator): Promise<string> {
  const text = await row.innerText().catch(() => "");
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const candidate = lines.find(
    (line) =>
      line.length >= 8 &&
      !/^(报名|立即报名|已报名|查看|查看详情|进行中|快速询价|询比采购)$/u.test(
        line,
      ),
  );
  return (candidate ?? lines[0] ?? "(未识别标题)").slice(0, 160);
}

function externalIdFromUrl(url: string, title: string): string {
  const keys = [
    "id",
    "noticeId",
    "projectId",
    "tenderId",
    "tenderProjectId",
    "bidId",
    "purchaseId",
  ];
  const queryCandidates: string[] = [];

  if (url.includes("?")) {
    queryCandidates.push(url.slice(url.indexOf("?") + 1).split("#")[0]);
  }
  const hashIndex = url.indexOf("#");
  if (hashIndex >= 0) {
    const hash = url.slice(hashIndex);
    const question = hash.indexOf("?");
    if (question >= 0) queryCandidates.push(hash.slice(question + 1));
  }

  for (const query of queryCandidates) {
    const params = new URLSearchParams(query);
    for (const key of keys) {
      const value = params.get(key)?.trim();
      if (value) return value;
    }
  }

  const numeric = url.match(/\/(\d{5,})(?:[/?#]|$)/);
  if (numeric?.[1]) return numeric[1];

  return `crccep-${createHash("sha1")
    .update(title || url)
    .digest("hex")
    .slice(0, 16)}`;
}

/** 中建云采详情可能仍停留在 ManageInfo 列表页，不能把列表 URL 当唯一标识。 */
function normalizeDetailUrl(url: string | null | undefined): string | null {
  const value = (url ?? "").trim();
  if (!value) return null;
  const hasId =
    /[?&#](id|noticeId|projectId|tenderId|tenderProjectId|bidId|purchaseId)=/i.test(
      value,
    ) || /\/\d{5,}(?:[/?#]|$)/.test(value);
  if (!hasId) return null;
  return value;
}

/**
 * 点击列表行内的「公告公示」，捕获平台为该项目生成的公告页地址：
 * https://bid.crccep.cn/#/notice/index?tenderProjectId=<id>
 * 该地址同时包含项目唯一 ID，可作为 sourceUrl / externalId。
 */
async function resolveNoticeUrl(
  context: BrowserContext,
  row: Locator,
): Promise<string | null> {
  const labels = row.getByText("公告公示", { exact: true });
  const findVisible = async (): Promise<Locator | null> => {
    const count = await labels.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const item = labels.nth(index);
      if (await isVisible(item)) return item;
    }
    return null;
  };

  let button = await findVisible();
  if (!button) {
    await row.hover().catch(() => undefined);
    await row.page().waitForTimeout(300).catch(() => undefined);
    button = await findVisible();
  }
  if (!button) return null;

  const popupPromise = context
    .waitForEvent("page", { timeout: 8_000 })
    .catch(() => null);
  await button.click({ timeout: 8_000 }).catch(() => undefined);
  const popup = await popupPromise;
  if (!popup) return null;

  try {
    const seen: string[] = [];
    popup.on("framenavigated", (frame) => {
      if (frame === popup.mainFrame()) seen.push(frame.url());
    });
    await popup
      .waitForURL(/[?&]tenderProjectId=\d+/, { timeout: 8_000 })
      .catch(() => undefined);
    return (
      [popup.url(), ...seen].find((url) =>
        /[?&]tenderProjectId=\d+/.test(url),
      ) ?? null
    );
  } finally {
    await popup.close().catch(() => undefined);
    await row.page().bringToFront().catch(() => undefined);
  }
}

function textAfterLabel(body: string, labels: string[]): string | null {
  for (const label of labels) {
    const pattern = new RegExp(
      `${label}\\s*[：:]?\\s*([^\\n\\r]{1,120})`,
    );
    const match = body.match(pattern);
    if (match?.[1]?.trim()) return match[1].trim();
  }
  return null;
}

function filenameFromDisposition(value: string): string | null {
  if (!value) return null;
  const utf8 = value.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (utf8) {
    try {
      return decodeURIComponent(utf8);
    } catch {
      return utf8;
    }
  }
  const plain = value.match(/filename="?([^";]+)"?/i)?.[1];
  return plain?.trim() || null;
}

function filenameFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const name = decodeURIComponent(parsed.pathname.split("/").pop() || "");
    return name || null;
  } catch {
    return null;
  }
}

function isFileLike(href: string, text: string): boolean {
  return (
    FILE_EXTENSION_PATTERN.test(href) ||
    DOWNLOAD_URL_PATTERN.test(href) ||
    DOWNLOAD_HINT_PATTERN.test(text)
  );
}

async function waitForDetailLoad(page: Page): Promise<void> {
  await page.waitForLoadState("domcontentloaded").catch(() => undefined);
  await page.waitForTimeout(3_000);
}

async function openDetail(
  context: BrowserContext,
  listPage: Page,
  view: Locator,
): Promise<{ page: Page; close: () => Promise<void> }> {
  const href = await view
    .evaluate((element) => {
      const anchor = element.closest("a");
      return anchor instanceof HTMLAnchorElement ? anchor.href : "";
    })
    .catch(() => "");

  if (href && /^https?:/i.test(href)) {
    const detailPage = await context.newPage();
    await detailPage.goto(href, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await waitForDetailLoad(detailPage);
    return {
      page: detailPage,
      close: async () => {
        await detailPage.close().catch(() => undefined);
      },
    };
  }

  const beforeUrl = listPage.url();
  const pagesBefore = new Set(context.pages());
  await view.click();
  await listPage.waitForTimeout(3_000);

  const newPage = context.pages().find((item) => !pagesBefore.has(item));
  if (newPage) {
    await waitForDetailLoad(newPage);
    return {
      page: newPage,
      close: async () => {
        await newPage.close().catch(() => undefined);
      },
    };
  }

  // 真实页面：点「查看」后在当前页切换到详情视图，URL 可能仍是 ManageInfo。
  const detailMarker = listPage.getByText("采购项目详情", { exact: false }).first();
  const backMarker = listPage.getByText("返回列表", { exact: false }).first();
  try {
    await Promise.race([
      detailMarker.waitFor({ state: "visible", timeout: 10_000 }),
      backMarker.waitFor({ state: "visible", timeout: 10_000 }),
    ]);
  } catch {
    // 继续按 URL 判断。
  }

  if (await isVisible(backMarker)) {
    return {
      page: listPage,
      close: async () => {
        await backMarker.click().catch(() => undefined);
        await listPage.waitForTimeout(3_000);
      },
    };
  }

  if (listPage.url() !== beforeUrl) {
    return {
      page: listPage,
      close: async () => {
        await listPage
          .goBack({ waitUntil: "domcontentloaded", timeout: 60_000 })
          .catch(() => undefined);
        await waitForDetailLoad(listPage);
      },
    };
  }

  // 详情可能是当前页弹窗/抽屉。
  return {
    page: listPage,
    close: async () => {
      await listPage.keyboard.press("Escape").catch(() => undefined);
      await listPage.waitForTimeout(500);
    },
  };
}

/** 找到「采购文件」附件区域；找不到时返回 null，避免误下载其它文件。 */
async function findVisibleFileBox(page: Page): Promise<Locator | null> {
  const boxes = page.locator(".file-box");
  const count = await boxes.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const box = boxes.nth(index);
    if (!(await isVisible(box))) continue;
    if ((await box.locator(".file-preview-group").count().catch(() => 0)) === 0) {
      continue;
    }
    return box;
  }
  return null;
}

async function findPurchaseFileScope(page: Page): Promise<Locator | null> {
  let label = page.getByText("采购文件", { exact: false }).first();
  if (!(await label.count().catch(() => 0))) return null;

  // 真实详情页：采购文件在一个 .file-box 里，文件名无 href，右侧图标触发下载。
  const fileBox = label.locator(
    "xpath=ancestor::*[contains(@class,'file-box')][1]",
  );
  if (await fileBox.count().catch(() => 0)) return fileBox;

  if (await isVisible(label)) {
    const insideLink = await label
      .evaluate((element) => Boolean(element.closest("a[href]")))
      .catch(() => false);
    if (!insideLink) {
      await label.click({ timeout: 5_000 }).catch(() => undefined);
      await page.waitForTimeout(1_500);
      label = page.getByText("采购文件", { exact: false }).first();
    }
  }

  for (let level = 1; level <= 10; level += 1) {
    const node = label.locator(`xpath=ancestor::*[${level}]`);
    if (!(await node.count().catch(() => 0))) break;
    const controls = node.locator(
      "a[href], button, .el-button, .ant-btn, .file-preview-group",
    );
    if (await controls.count().catch(() => 0)) {
      const text = await node.innerText().catch(() => "");
      if (text.length < 30_000) return node;
    }
  }

  return null;
}

async function downloadByRequest(
  context: BrowserContext,
  page: Page,
  url: string,
  text: string,
  externalId: string,
  index: number,
): Promise<DemoFile | null> {
  try {
    const response = await context.request.get(url, {
      timeout: 60_000,
      headers: { Referer: page.url() },
    });
    if (!response.ok()) {
      console.warn(
        `[crawler:${SOURCE}] 附件下载失败 HTTP ${response.status()}：${url}`,
      );
      return null;
    }

    const contentType = response.headers()["content-type"] ?? "";
    const buffer = Buffer.from(await response.body());
    if (buffer.length === 0) return null;

    if (
      contentType.includes("text/html") &&
      buffer.slice(0, 200).toString("utf8").trimStart().startsWith("<")
    ) {
      return null;
    }

    const name =
      filenameFromDisposition(
        response.headers()["content-disposition"] ?? "",
      ) ||
      text ||
      filenameFromUrl(url) ||
      `采购文件-${index + 1}`;
    const safe = safeFileName(name, `crccep-${index + 1}`);
    const stored = await writeStorageFile(
      `crccep/${externalId}/${index + 1}-${safe}`,
      buffer,
      {
        contentType: contentType || undefined,
        upsert: true,
      },
    );
    return {
      name,
      type: "TENDER",
      path: stored.url,
      size: stored.size,
    };
  } catch (error) {
    console.warn(
      `[crawler:${SOURCE}] 附件保存失败：${url}`,
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

async function downloadByClick(
  page: Page,
  button: Locator,
  text: string,
  externalId: string,
  index: number,
): Promise<DemoFile | null> {
  const tempPath = path.join(
    tmpdir(),
    `crccep-${externalId}-${Date.now()}-${index}`,
  );
  try {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 20_000 }),
      button.click(),
    ]);
    await download.saveAs(tempPath);
    const buffer = await readFile(tempPath);
    if (buffer.length === 0) return null;

    const name = download.suggestedFilename() || text || `采购文件-${index + 1}`;
    const safe = safeFileName(name, `crccep-${index + 1}`);
    const stored = await writeStorageFile(
      `crccep/${externalId}/${index + 1}-${safe}`,
      buffer,
      { upsert: true },
    );
    return {
      name,
      type: "TENDER",
      path: stored.url,
      size: stored.size,
    };
  } catch (error) {
    console.warn(
      `[crawler:${SOURCE}] 点击下载失败：${text || button}`,
      error instanceof Error ? error.message : error,
    );
    return null;
  } finally {
    await unlink(tempPath).catch(() => undefined);
  }
}

function normalizeAttachmentName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

interface AttachmentEntry {
  name: string;
  download: (externalId: string, index: number) => Promise<DemoFile | null>;
}

async function collectAttachmentEntries(
  context: BrowserContext,
  detailPage: Page,
): Promise<AttachmentEntry[]> {
  // 详情页的「采购文件」区域可能比 DOMContentLoaded 晚几秒渲染，
  // 先显式等待文件区域出现，避免过早判断为“没有附件”。
  await detailPage
    .locator(".file-box:visible, .file-preview-group:visible")
    .first()
    .waitFor({ state: "visible", timeout: 20_000 })
    .catch(() => undefined);
  await detailPage.waitForTimeout(1_000);

  const scope =
    (await findVisibleFileBox(detailPage)) ??
    (await findPurchaseFileScope(detailPage));
  if (!scope) {
    console.warn(`[crawler:${SOURCE}] 详情页没有找到「采购文件」区域`);
    return [];
  }
  const entries: AttachmentEntry[] = [];
  const seen = new Set<string>();

  // 真实详情页的附件：文件名 + 右侧下载图标，文件名本身没有 href。
  const fileGroups = scope.locator(".file-preview-group");
  const fileGroupCount = await fileGroups.count().catch(() => 0);
  for (let index = 0; index < fileGroupCount; index += 1) {
    const group = fileGroups.nth(index);
    const name = (await group.locator("a").first().innerText().catch(() => "")).trim();
    if (!name || seen.has(`group:${name}`)) continue;
    seen.add(`group:${name}`);
    const icon = group.locator(".file-preview-icon").first();
    if (!(await icon.count().catch(() => 0))) continue;
    if (!(await isVisible(icon))) continue;
    entries.push({
      name,
      download: (externalId, itemIndex) =>
        downloadByClick(detailPage, icon, name, externalId, itemIndex),
    });
  }
  if (entries.length > 0) return entries;

  const anchors = scope.locator("a[href]");
  const anchorCount = await anchors.count().catch(() => 0);
  for (let index = 0; index < anchorCount; index += 1) {
    const anchor = anchors.nth(index);
    if (!(await isVisible(anchor))) continue;
    const href = await anchor.getAttribute("href");
    if (!href || href.startsWith("#") || href.startsWith("javascript:")) {
      continue;
    }
    const text = (await anchor.innerText().catch(() => "")).trim();
    if (!isFileLike(href, text)) continue;

    let url: string;
    try {
      url = new URL(href, detailPage.url()).toString();
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    const name = text || filenameFromUrl(url) || `采购文件-${index + 1}`;
    entries.push({
      name,
      download: (externalId, itemIndex) =>
        downloadByRequest(context, detailPage, url, name, externalId, itemIndex),
    });
  }

  const buttons = scope.locator("button, .el-button, .ant-btn");
  const buttonCount = await buttons.count().catch(() => 0);
  for (let index = 0; index < buttonCount; index += 1) {
    const button = buttons.nth(index);
    if (!(await isVisible(button))) continue;
    const text = (await button.innerText().catch(() => "")).trim();
    if (!DOWNLOAD_HINT_PATTERN.test(text)) continue;
    if (seen.has(`button:${text}:${index}`)) continue;
    seen.add(`button:${text}:${index}`);
    entries.push({
      name: text || `采购文件-${index + 1}`,
      download: (externalId, itemIndex) =>
        downloadByClick(detailPage, button, text, externalId, itemIndex),
    });
  }

  return entries;
}

export async function downloadAttachments(
  context: BrowserContext,
  detailPage: Page,
  externalId: string,
): Promise<DemoFile[]> {
  const entries = await collectAttachmentEntries(context, detailPage);
  const files: DemoFile[] = [];
  const seenNames = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    const key = normalizeAttachmentName(entry.name);
    if (key && seenNames.has(key)) continue;
    if (key) seenNames.add(key);
    await sleep(DOWNLOAD_DELAY_MS);
    const file = await entry.download(externalId, index);
    if (file) files.push(file);
  }
  return files;
}

/** 已存在标讯再次被爬到时，核对源站附件；发现新增文件则下载并追加到原记录。 */
async function supplementExistingFiles(
  context: BrowserContext,
  detailPage: Page,
  existing: {
    id: number;
    title: string;
    externalId: string | null;
    files: string;
    parsedJson: string | null;
  },
): Promise<DemoFile[]> {
  const now = new Date();
  const parsed = readParsed(existing.parsedJson) ?? {
    classification: "UNKNOWN" as const,
    fields: {},
    missing: [],
  };
  const existingFiles = readFiles(existing.files);
  const persistCheckResult = async (downloaded: DemoFile[]): Promise<DemoFile[]> => {
    const previousNames = parsed.notice?.fileSupplementNames ?? [];
    const nextParsed = {
      ...parsed,
      notice: {
        ...(parsed.notice ?? { status: "NEW" as const }),
        lastFileCheckedAt: now.toISOString(),
        ...(downloaded.length > 0
          ? {
              fileSupplementedAt: now.toISOString(),
              fileSupplementNames: [
                ...new Set([...previousNames, ...downloaded.map((file) => file.name)]),
              ].slice(-30),
            }
          : {}),
      },
    };
    await prisma.opportunity.update({
      where: { id: existing.id },
      data: {
        ...(downloaded.length > 0
          ? { files: stringifyJson([...existingFiles, ...downloaded]) }
          : {}),
        parsedJson: stringifyJson(nextParsed),
        updatedAt: now,
      },
    });
    return downloaded;
  };

  const entries = await collectAttachmentEntries(context, detailPage);
  if (entries.length === 0) return persistCheckResult([]);

  const existingNames = new Set(
    existingFiles.map((file) => normalizeAttachmentName(file.name)),
  );
  const sourceEntries = new Map<string, AttachmentEntry>();
  for (const entry of entries) {
    const key = normalizeAttachmentName(entry.name);
    if (!key || sourceEntries.has(key)) continue;
    sourceEntries.set(key, entry);
  }
  const newEntries = [...sourceEntries.entries()]
    .filter(([key]) => !existingNames.has(key))
    .map(([, entry]) => entry);
  if (newEntries.length === 0) return persistCheckResult([]);

  const externalId =
    existing.externalId?.trim() ||
    externalIdFromUrl(detailPage.url(), existing.title);
  const downloaded: DemoFile[] = [];
  for (const [offset, entry] of newEntries.entries()) {
    await sleep(DOWNLOAD_DELAY_MS);
    const file = await entry.download(externalId, existingFiles.length + offset);
    if (file) downloaded.push(file);
  }
  return persistCheckResult(downloaded);
}

async function collectDetail(
  context: BrowserContext,
  detailPage: Page,
  fallbackTitle: string,
  preferredUrl?: string | null,
  listRowText?: string | null,
): Promise<{
  title: string;
  detailUrl: string;
  externalId: string;
  body: string;
  tables: string[][][];
  files: DemoFile[];
  publishAt: Date | null;
}> {
  // 详情是在当前页切换视图，body 里还包含隐藏的列表；只取详情容器。
  const detailScope = detailPage
    .locator(".bid-detail-main, .bid-detail-data-content")
    .first();
  const scope =
    (await detailScope.count().catch(() => 0)) > 0
      ? detailScope
      : detailPage.locator("body");
  const body = await scope.innerText().catch(() => "");
  // 中建云采明细可能直接出现在详情页 HTML 表格中，也可能在采购文件附件中。
  const tables = await scope
    .locator("table")
    .evaluateAll((elements) =>
      elements.slice(0, 20).map((table) =>
        [...table.querySelectorAll("tr")].slice(0, 500).map((row) =>
          [...row.querySelectorAll("th,td")].map((cell) =>
            ((cell as HTMLElement).innerText || cell.textContent || "")
              .replace(/\s+/g, " ")
              .trim(),
          ),
        ),
      ),
    )
    .catch(() => [] as string[][][]);
  // 不能用 h1，隐藏列表里还有卡片标题；
  // 否则会取到列表第一张卡片的标题。以详情头部标题为准，兜底用行标题。
  const heading = await detailPage
    .locator(".bid-detail-header .el-tooltip.item")
    .first()
    .innerText()
    .catch(() => "");
  const fallback = fallbackTitle.trim();
  const title = (
    fallback && fallback !== "(未识别标题)" ? fallback : heading
  )
    .trim()
    .slice(0, 500);
  const detailUrl = normalizeDetailUrl(preferredUrl) ?? detailPage.url();
  const externalId = externalIdFromUrl(detailUrl, title);
  const files = await downloadAttachments(context, detailPage, externalId);
  // 铁建云链详情页通常没有「发布时间」，列表卡片有；优先取列表卡片，详情正文兜底。
  const publishAt =
    parsePublishedAtFromText(listRowText) ?? parsePublishedAtFromText(body);
  return { title, detailUrl, externalId, body, tables, files, publishAt };
}

function findRegistrationDetail(
  registration: CrccepRegisterResult,
  titles: string[],
): CrccepRegisterDetail | null {
  const registered = registration.details.filter(
    (item) => item.status === "REGISTERED",
  );
  if (registered.length === 0) return null;
  const keys = titles
    .map((title) => normalizeCrawlTitle(title))
    .filter(Boolean);
  for (const key of keys) {
    const exact = registered.find(
      (item) => normalizeCrawlTitle(item.title) === key,
    );
    if (exact) return exact;
  }
  for (const key of keys) {
    const partial = registered.find((item) => {
      const other = normalizeCrawlTitle(item.title);
      return (
        other.length >= 8 &&
        key.length >= 8 &&
        (other.includes(key) || key.includes(other))
      );
    });
    if (partial) return partial;
  }
  return null;
}

async function createOpportunity(params: {
  title: string;
  detailUrl: string;
  externalId: string;
  body: string;
  tables?: string[][][];
  files: DemoFile[];
  publishAt?: Date | null;
  /** 报名弹窗识别的特殊情况（如部分包件 0 保证金） */
  specialNotes?: string | null;
}): Promise<number | null> {
  const sourceUrl = normalizeDetailUrl(params.detailUrl);
  const explicitCode = textAfterLabel(params.body, [
    "项目编号",
    "招标编号",
    "采购编号",
    "项目编码",
  ]);
  const { title, tenderCode } = splitTenderTitle(params.title, explicitCode);
  const duplicate = await findCrawlDuplicate({
    source: SOURCE,
    externalId: params.externalId,
    sourceUrl,
    title,
  });
  if (duplicate.duplicate) return null;

  const purchaser = textAfterLabel(params.body, [
    "采购组织单位",
    "采购人",
    "招标人",
    "采购单位",
  ]);
  const projectCode = tenderCode;
  const bidDeadline = parseResponseDeadlineFromText(params.body);
  const bidDeadlineText = shanghaiDateTimeString(bidDeadline);
  const requirements = (() => {
    const fromTables = normalizeRequirements(
      requirementsFromDomTables(params.tables),
    );
    if (fromTables.length > 0) return fromTables;
    return normalizeRequirements(requirementsFromText(params.body));
  })();
  const firstRequirement = requirements[0];
  const missing = ["品类", "规格要求", "数量", "验收方式", "付款方式"];
  const parsed = {
    classification: "UNKNOWN",
    classificationReason:
      requirements.length > 0
        ? "铁建云链已报名标书，已从详情页提取采购清单，字段待 AI 或人工确认"
        : "铁建云链已报名标书，采购文件已下载，字段待 AI 或人工确认",
    confidence: requirements.length > 0 ? 0.45 : 0.3,
    model: "crccep-scraper",
    parsedAt: new Date().toISOString(),
    fields: {
      product: firstRequirement?.name || title,
      unit: firstRequirement?.unit || "批",
      quantity: firstRequirement?.qty || 1,
      specification: firstRequirement?.spec || null,
      delivery: null,
      payment: null,
      bidDeadline: bidDeadlineText,
      ...(params.specialNotes
        ? { specialNotes: params.specialNotes }
        : {}),
    },
    missing,
    requirements,
    notice: { status: "NEW" },
  };

  const created = await prisma.opportunity.create({
    data: {
      title,
      projectCode,
      tenderCode,
      source: SOURCE,
      sourceUrl,
      externalId: params.externalId,
      purchaser,
      regionCode: null,
      budgetAmount: null,
      publishAt: params.publishAt ?? null,
      signupDeadline: null,
      bidDeadline,
      openAt: null,
      depositRequired: null,
      caRequired: null,
      categoryCode: null,
      isCore: false,
      stage: "NEW",
      files: stringifyJson(params.files),
      rawText: params.body.slice(0, 50_000),
      parsedJson: stringifyJson(parsed),
      parsedAt: new Date(),
      parseModel: "crccep-scraper",
      parseConfidence: 0.3,
      aiMissing: stringifyJson(missing),
      bidFiles: "[]",
    },
  });

  // 无论是否有可解析附件，都只投递异步 AI 任务，不在爬虫进程内同步做分类/筛选。
  await enqueueAiParseJobOnce(created.id).catch((error) => {
    console.warn(`[crawler:${SOURCE}] AI 任务投递失败：`, error);
  });

  return created.id;
}

/**
 * 只处理本轮报名成功、且列表按钮已变成「查看」的标书。
 */
export async function collectRegisteredTenders(
  context: BrowserContext,
  listPage: Page,
  registration: CrccepRegisterResult,
  options: {
    limit?: number;
    /** 每处理一条后回调，供上层实时更新爬虫运行进度 */
    onProgress?: (result: CrccepCollectResult) => void | Promise<void>;
    /** 跨批次共享：已采集/处理过的标题不再重复打开详情 */
    skipTitles?: Set<string>;
  } = {},
): Promise<CrccepCollectResult> {
  const notifyProgress = async (): Promise<void> => {
    if (options.onProgress) {
      await Promise.resolve(options.onProgress(result)).catch(() => undefined);
    }
  };
  const result: CrccepCollectResult = {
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

  // 不再只处理本轮报名成功的标书：
  // 用户会频繁清理本地库，只要平台侧已经是「已报名 / 查看」状态，
  // 即使本轮没有新报名，也要补录到本地库。
  const newlyRegistered = registration.details.filter(
    (item) => item.status === "REGISTERED",
  ).length;
  if (newlyRegistered === 0) {
    console.log(
      `[crawler:${SOURCE}] 本轮没有新报名，开始补录平台侧已报名但本地缺失的标书`,
    );
  }

  const envLimit = Number(process.env.CRCCEP_COLLECT_LIMIT ?? "");
  const limit =
    options.limit ??
    (Number.isFinite(envLimit) && envLimit > 0 ? envLimit : Infinity);
  const processed = new Set<string>();
  const skipTitles = options.skipTitles;
  const maxRounds = 5_000;
  const cutoff = crccepRecentCutoff();
  console.log(
    `[crawler:${SOURCE}] 详情仅扫描最近 ${CRCCEP_RECENT_HOURS} 小时（发布时间 >= ${cutoff.toISOString()}）`,
  );

  for (let round = 0; round < maxRounds; round += 1) {
    if (result.collected >= limit) {
      console.log(
        `[crawler:${SOURCE}] 已达到采集上限 ${limit} 条，停止本轮补录`,
      );
      break;
    }
    if (round > 0 && COLLECT_DELAY_MS > 0) {
      await sleep(COLLECT_DELAY_MS);
    }
    const views = listPage.getByText(VIEW_PATTERN);
    let target: { view: Locator; row: Locator; title: string } | null = null;

    // 已处理行在 DOM 上打标，并一次性在浏览器内扫描出下一个未处理行，
    // 避免每处理一条都通过 Playwright 逐行执行 findRowRoot / innerText（O(n²)）。
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const skippedKeys = Array.from(
        new Set([
          ...processed,
          ...(skipTitles ? Array.from(skipTitles) : []),
        ]),
      );
      const picked = await views
        .evaluateAll((elements, normalizedKeys) => {
          const processedKeys = new Set(normalizedKeys as string[]);
          const buttonTextPattern =
            /^(报名|立即报名|已报名|查看|查看详情|进行中|快速询价|询比采购)$/u;
          for (let index = 0; index < elements.length; index += 1) {
            const element = elements[index] as HTMLElement;
            const visible =
              Boolean(element.offsetParent !== null) ||
              element.getClientRects().length > 0;
            if (!visible) continue;
            if (element.dataset.crccepCollected === "1") continue;

            let row: Element | null = element.closest("tr") || element.closest("li");
            if (!row) {
              const classNames = [
                "el-table__row",
                "ant-table-row",
                "el-card",
                "ant-card",
                "list-item",
                "card",
                "item",
              ];
              for (let ci = 0; ci < classNames.length && !row; ci += 1) {
                let parent = element.parentElement;
                while (parent) {
                  if (
                    typeof parent.className === "string" &&
                    parent.className.includes(classNames[ci])
                  ) {
                    row = parent;
                    break;
                  }
                  parent = parent.parentElement;
                }
              }
            }
            if (!row) {
              let parent = element.parentElement;
              for (let level = 1; level <= 8 && parent; level += 1) {
                const text = (parent as HTMLElement).innerText || "";
                let hasTitle = false;
                for (const rawLine of text.split("\n")) {
                  const line = rawLine.trim();
                  if (
                    line &&
                    line.length >= 2 &&
                    !buttonTextPattern.test(line)
                  ) {
                    hasTitle = true;
                    break;
                  }
                }
                if (hasTitle) {
                  row = parent;
                  break;
                }
                parent = parent.parentElement;
              }
            }
            if (!row) row = element.parentElement?.parentElement ?? element;
            const rowText = (row as HTMLElement).innerText || "";
            let title = "";
            let firstLine = "";
            for (const rawLine of rowText.split("\n")) {
              const line = rawLine.trim();
              if (!line) continue;
              if (!firstLine) firstLine = line;
              if (
                line.length >= 8 &&
                !buttonTextPattern.test(line)
              ) {
                title = line;
                break;
              }
            }
            if (!title) title = firstLine || "(未识别标题)";
            title = title.slice(0, 160);
            const key = title
              .normalize("NFKC")
              .replace(/[\s\u3000]+/g, "")
              .replace(
                /[（）()【】\[\]「」『』《》〈〉<>:：,，.。;；、\-—_/\\|·•]/g,
                "",
              )
              .replace(
                /(询价公告|询价单|采购公告|招标公告|竞价公告|招募公告|询价|采购)$/g,
                "",
              )
              .toLowerCase();
            if (processedKeys.has(key)) {
              element.dataset.crccepCollected = "1";
              continue;
            }
            return { index, title };
          }
          return null;
        }, skippedKeys)
        .catch((error) => {
          console.warn(
            `[crawler:${SOURCE}] 选择下一条待查看标讯失败：`,
            error instanceof Error ? error.message : error,
          );
          return null;
        });
      if (!picked) break;

      const view = views.nth(picked.index);
      const row = await findRowRoot(view);
      const title = picked.title || (await rowTitle(row));
      const key = normalizeCrawlTitle(title);
      if (processed.has(key)) {
        await view
          .evaluate((el) => {
            (el as HTMLElement).dataset.crccepCollected = "1";
          })
          .catch(() => undefined);
        continue;
      }
      if (skipTitles?.has(key)) {
        processed.add(key);
        await view
          .evaluate((el) => {
            (el as HTMLElement).dataset.crccepCollected = "1";
          })
          .catch(() => undefined);
        continue;
      }
      const rowTextForTime = await row.innerText().catch(() => "");
      if (isOlderThanCutoff(rowTextForTime, cutoff)) {
        processed.add(key);
        skipTitles?.add(key);
        await view
          .evaluate((el) => {
            (el as HTMLElement).dataset.crccepCollected = "1";
          })
          .catch(() => undefined);
        continue;
      }
      target = { view, row, title };
      await view
        .evaluate((el) => {
          (el as HTMLElement).dataset.crccepCollected = "1";
        })
        .catch(() => undefined);
      break;
    }

    if (!target) {
      if (await hasLoadedOlderThanCutoff(listPage, cutoff)) break;
      if (await loadMoreCrccepCards(listPage)) continue;
      break;
    }
    const key = normalizeCrawlTitle(target.title);
    processed.add(key);
    skipTitles?.add(key);
    result.scanned += 1;
    await notifyProgress();
    console.log(`[crawler:${SOURCE}] 处理查看：${target.title}`);

    const rowText = await target.row.innerText().catch(() => "");
    if (
      containsExcludedKeyword(target.title) ||
      containsExcludedKeyword(rowText)
    ) {
      result.skippedExcluded += 1;
      result.details.push({
        title: target.title,
        status: "SKIPPED_UNREGISTERED",
        files: 0,
        message: "劳务/租赁标书，按规则跳过",
      });
      console.log(
        `[crawler:${SOURCE}] 跳过（劳务/租赁）：${target.title}`,
      );
      continue;
    }

    const href = await target.view
      .evaluate((element) => {
        const anchor = element.closest("a");
        return anchor instanceof HTMLAnchorElement ? anchor.href : "";
      })
      .catch(() => "");

    const preDuplicate = await findCrawlDuplicate({
      source: SOURCE,
      sourceUrl: normalizeDetailUrl(href),
      // 列表行标题可能带采购编号前缀，需先拆分再与库内标题匹配，
      // 否则重复标讯会走完整详情采集并重复下载附件，且无法进入附件补充核对。
      title: splitTenderTitle(
        target.title,
        textAfterLabel(rowText, ["项目编号", "招标编号", "采购编号", "项目编码"]),
      ).title,
    });
    if (preDuplicate.duplicate) {
      let supplementedFiles: DemoFile[] = [];
      let skippedFileCheck = false;
      if (preDuplicate.existingId !== null) {
        const existing = await prisma.opportunity.findUnique({
          where: { id: preDuplicate.existingId },
          select: {
            id: true,
            title: true,
            externalId: true,
            files: true,
            parsedJson: true,
            publishAt: true,
          },
        });
        if (existing) {
          const listPublishAt = parsePublishedAtFromText(rowText);
          if (!existing.publishAt && listPublishAt) {
            await prisma.opportunity
              .update({
                where: { id: existing.id },
                data: { publishAt: listPublishAt, updatedAt: new Date() },
              })
              .catch((error) => {
                console.warn(
                  `[crawler:${SOURCE}] 回填发布时间失败：${target.title}`,
                  error instanceof Error ? error.message : error,
                );
              });
          }
          skippedFileCheck = shouldSkipDuplicateFileCheck(existing.parsedJson);
          if (!skippedFileCheck) {
            let duplicateDetail: Awaited<ReturnType<typeof openDetail>> | null = null;
            try {
              duplicateDetail = await openDetail(context, listPage, target.view);
              supplementedFiles = await supplementExistingFiles(
                context,
                duplicateDetail.page,
                existing,
              );
              if (supplementedFiles.length > 0) {
                result.supplemented += 1;
                console.log(
                  `[crawler:${SOURCE}] 已有标讯补充附件：${target.title}（新增 ${supplementedFiles.length} 个）`,
                );
              }
            } catch (error) {
              console.warn(
                `[crawler:${SOURCE}] 重复标讯附件核对失败：${target.title}`,
                error instanceof Error ? error.message : error,
              );
            } finally {
              if (duplicateDetail) await duplicateDetail.close();
            }
          }
        }
      }
      result.skippedDuplicate += 1;
      result.details.push({
        title: target.title,
        status: "SKIPPED_DUPLICATE",
        files: supplementedFiles.length,
        message:
          supplementedFiles.length > 0
            ? `已存在（${preDuplicate.matchBy}），补充附件 ${supplementedFiles.length} 个`
            : skippedFileCheck
              ? `已存在（${preDuplicate.matchBy}），${FILE_CHECK_COOLDOWN_HOURS}小时内已核对附件`
              : `已存在（${preDuplicate.matchBy}）`,
      });
      continue;
    }

    let detail: Awaited<ReturnType<typeof openDetail>> | null = null;
    try {
      const noticeUrl = await resolveNoticeUrl(context, target.row);
      detail = await openDetail(context, listPage, target.view);
      const collected = await collectDetail(
        context,
        detail.page,
        target.title,
        noticeUrl,
        rowText,
      );

      // 已报名的标书即使附件下载失败，也要先入库，避免本地库一直缺失。
      const hasFiles = collected.files.length > 0;
      if (!hasFiles) {
        result.skippedNoFiles += 1;
        console.log(
          `[crawler:${SOURCE}] 无采购文件，仅创建记录：${collected.title}`,
        );
      }

      const matchedRegistration = findRegistrationDetail(registration, [
        target.title,
        collected.title,
      ]);
      const specialNotes = matchedRegistration?.specialNotes ?? null;
      if (specialNotes) {
        console.log(
          `[crawler:${SOURCE}] 写入特殊情况备注：${collected.title} -> ${specialNotes}`,
        );
      }
      const noticeId = await createOpportunity({
        ...collected,
        specialNotes,
      });
      if (noticeId === null) {
        result.skippedDuplicate += 1;
        result.details.push({
          title: collected.title,
          status: "SKIPPED_DUPLICATE",
          files: collected.files.length,
          message: "入库时发现重复",
        });
        continue;
      }

      result.collected += 1;
      result.items.push({
        noticeId: noticeId.toString(),
        externalId: collected.externalId,
        title: collected.title,
        sourceUrl: normalizeDetailUrl(collected.detailUrl),
      });
      result.details.push({
        title: collected.title,
        status: "COLLECTED",
        files: collected.files.length,
        message: hasFiles ? undefined : "详情页没有可下载文件，仅创建记录",
      });
      console.log(
        `[crawler:${SOURCE}] 采集成功：${collected.title}（附件 ${collected.files.length} 个）`,
      );
      await notifyProgress();
    } catch (error) {
      result.failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      result.details.push({
        title: target.title,
        status: "FAILED",
        files: 0,
        message,
      });
      console.log(`[crawler:${SOURCE}] 采集失败：${target.title} ${message}`);
      await notifyProgress();
    } finally {
      if (detail) await detail.close();
    }
  }

  console.log(
    `[crawler:${SOURCE}] 详情采集 ${result.scanned} 条：成功 ${result.collected}，` +
      `重复 ${result.skippedDuplicate}，无附件 ${result.skippedNoFiles}，` +
      `劳务/租赁 ${result.skippedExcluded}，失败 ${result.failed}`,
  );

  return result;
}
