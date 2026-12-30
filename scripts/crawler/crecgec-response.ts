/**
 * 鲁班网详情页「我要响应」供应商页面处理：
 * - 点击详情页「我要响应」进入供应商页面；
 * - 切换到「询价信息」卡片；
 * - 下载询价信息中的标的附件（这些文件可作为标讯附件）。
 */
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BrowserContext, Download, Locator, Page } from "@playwright/test";

import { contentTypeFor, writeStorageFile } from "../../lib/storage";
import type { DemoFile } from "../../lib/types";
import { envDelayMs, sleep } from "./pacing";

const MAX_FILES = 30;
const DOWNLOAD_DELAY_MS = envDelayMs("CRECGEC_DOWNLOAD_DELAY_MS", 500);
const FILE_EXT = /\.(pdf|docx?|xlsx?|ppt|pptx|zip|rar|7z|txt|csv)$/i;
const FILE_TEXT_PATTERN = /\.(pdf|docx?|xlsx?|zip|rar|7z)\b/i;

function compact(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function sanitizeFilename(value: string): string {
  return value.replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "附件";
}

function extensionFor(nameOrUrl: string, contentType: string | null): string {
  const fromName = nameOrUrl.split("?")[0].match(FILE_EXT)?.[1];
  if (fromName) return fromName.toLowerCase();
  const fromUrl = nameOrUrl.split("?")[0].match(/\.([a-zA-Z0-9]{2,5})$/)?.[1];
  if (fromUrl) return fromUrl.toLowerCase();
  if (contentType?.includes("pdf")) return "pdf";
  if (contentType?.includes("zip")) return "zip";
  if (contentType?.includes("word")) return "docx";
  if (contentType?.includes("excel")) return "xlsx";
  return "bin";
}

function ensureExtension(name: string, extension: string): string {
  if (FILE_EXT.test(name)) return name;
  return `${name}.${extension}`;
}

async function storeAttachment(
  buffer: Buffer,
  originalName: string,
  externalId: string,
  index: number,
  contentType: string | null = null,
): Promise<DemoFile | null> {
  if (buffer.length === 0) return null;
  const extension = extensionFor(originalName, contentType);
  const name = ensureExtension(originalName || `${externalId}-附件-${index}`, extension);
  const safe = sanitizeFilename(name);
  const stored = await writeStorageFile(`crecgec/${externalId}/${index}-${safe}`, buffer, {
    contentType: contentType ?? contentTypeFor(safe),
    upsert: true,
  });
  return {
    name,
    type: "TENDER",
    path: stored.url,
    size: stored.size,
  };
}

async function isVisible(locator: Locator): Promise<boolean> {
  return locator.isVisible().catch(() => false);
}

function normalizeMatchText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\s\-—_（）()【】\[\]{}：:、，,。.；;/\\]+/g, "")
    .toLowerCase();
}

function expectedTokenMatched(body: string, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const haystack = normalizeMatchText(body);
  return tokens.some((token) => {
    const needle = normalizeMatchText(token);
    return needle.length >= 4 && haystack.includes(needle);
  });
}

async function waitForSupplierPageMatch(
  page: Page,
  expectedTokens: string[],
  timeoutMs = 20_000,
): Promise<boolean> {
  if (expectedTokens.length === 0) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (page.isClosed()) return false;
    const body = await page.locator("body").innerText().catch(() => "");
    if (expectedTokenMatched(body, expectedTokens)) return true;
    await page.waitForTimeout(500);
  }
  return false;
}

async function inquiryInfoContentReady(page: Page): Promise<boolean> {
  const body = await page.locator("body").innerText().catch(() => "");
  return /标的明细|附件列表/.test(body);
}

async function attachmentListContentReady(page: Page): Promise<boolean> {
  const body = await page.locator("body").innerText().catch(() => "");
  if (/文件名称/.test(body)) return true;
  const activeTab = await page
    .locator(".ant-tabs-tab-active, [role='tab'][aria-selected='true']")
    .first()
    .innerText()
    .catch(() => "");
  return /附件列表/.test(activeTab);
}

/**
 * 等待供应商页面完成首屏加载。
 * 鲁班供应商首页是 Angular SPA：从 redirect.html 跳转后可能需要 15~30 秒才渲染步骤条，
 * 旧实现固定等待 3 秒后只给 20 秒查找页签，服务器并发时会误判为「未找到询价信息」。
 */
/** 等附件表格行稳定渲染完成，避免切页签后只读到第一行。 */
async function waitForAttachmentRowsReady(page: Page, timeoutMs = 15_000): Promise<number> {
  const fileRows = page
    .locator("tr, li, .ant-list-item, .attachment-item, .file-item, .ant-card, .upload-list-item")
    .filter({ hasText: /\.(pdf|docx?|xlsx?|zip|rar|7z)\b/i });
  const deadline = Date.now() + timeoutMs;
  let last = -1;
  let stable = 0;
  while (Date.now() < deadline) {
    const count = await fileRows.count().catch(() => 0);
    if (count > 0 && count === last) {
      stable += 1;
      if (stable >= 2) return count;
    } else {
      stable = 0;
      last = count;
    }
    await page.waitForTimeout(400);
  }
  if (last < 0) {
    console.warn("[crawler:crecgec] 等待附件列表行超时，继续尝试读取当前页面");
  }
  return Math.max(0, last);
}

async function waitForSupplierPageReady(
  page: Page,
  timeoutMs = 45_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (page.isClosed()) return false;
    const body = await page.locator("body").innerText().catch(() => "");
    if (/询价信息/.test(body)) return true;
    const step = page
      .locator(".ant-steps-item-container, .ant-steps-item, .ant-tabs-tab")
      .filter({ hasText: /询价信息/ })
      .first();
    if (await isVisible(step)) return true;
    await page.waitForTimeout(500);
  }
  return false;
}

async function clickInquiryInfoTab(page: Page): Promise<boolean> {
  const deadline = Date.now() + 35_000;
  let clickAttempts = 0;
  while (Date.now() < deadline && clickAttempts < 4) {
    const candidates = [
      // 鲁班供应商页把「询价信息 / 响应报价 / 成交结果」做成步骤条，必须点步骤容器
      page
        .locator("nz-steps nz-step .ant-steps-item-container, .ant-steps-item-container")
        .filter({ hasText: /询价信息/ })
        .first(),
      page.getByRole("tab", { name: /询价信息/ }).first(),
      page
        .locator(".ant-tabs-tab, .ant-menu-item, .el-tabs__item, [role='tab'], .tab-item, .nav-item")
        .filter({ hasText: /询价信息/ })
        .first(),
      page.getByText("询价信息", { exact: true }).first(),
    ];
    let clicked = false;
    for (const candidate of candidates) {
      if (!(await candidate.count().catch(() => 0))) continue;
      if (!(await isVisible(candidate))) continue;
      clicked = true;
      clickAttempts += 1;
      await candidate.click({ timeout: 8_000 }).catch(() => undefined);
      for (let wait = 0; wait < 12 && Date.now() < deadline; wait += 1) {
        await page.waitForTimeout(500);
        if (await inquiryInfoContentReady(page)) {
          console.log("[crawler:crecgec] 已切换到「询价信息」");
          return true;
        }
      }
      // 某些步骤条节点被加载遮罩覆盖时坐标点击无效，直接触发 DOM click
      await candidate
        .evaluate((element) => (element as HTMLElement).click())
        .catch(() => undefined);
      for (let wait = 0; wait < 12 && Date.now() < deadline; wait += 1) {
        await page.waitForTimeout(500);
        if (await inquiryInfoContentReady(page)) {
          console.log("[crawler:crecgec] 已切换到「询价信息」");
          return true;
        }
      }
      // 某些步骤条节点需要强制点击容器才会触发 Angular 路由切换
      await candidate.click({ timeout: 8_000, force: true }).catch(() => undefined);
      for (let wait = 0; wait < 12 && Date.now() < deadline; wait += 1) {
        await page.waitForTimeout(500);
        if (await inquiryInfoContentReady(page)) {
          console.log("[crawler:crecgec] 已切换到「询价信息」");
          return true;
        }
      }
    }
    if (clicked) continue;
    await page.waitForTimeout(500);
  }
  console.warn("[crawler:crecgec] 未找到「询价信息」页签，继续尝试读取当前页面附件");
  return false;
}

async function clickAttachmentListTab(page: Page): Promise<boolean> {
  const deadline = Date.now() + 30_000;
  let clickAttempts = 0;
  while (Date.now() < deadline && clickAttempts < 4) {
    const candidates = [
      page.getByRole("tab", { name: /附件列表/ }).first(),
      page
        .locator(".ant-tabs-tab, .ant-menu-item, .el-tabs__item, [role='tab'], .tab-item, .nav-item")
        .filter({ hasText: /附件列表/ })
        .first(),
      page.locator("a[href*='/attachment']").filter({ hasText: /附件列表/ }).first(),
      page.getByText("附件列表", { exact: true }).first(),
    ];
    let clicked = false;
    for (const candidate of candidates) {
      if (!(await candidate.count().catch(() => 0))) continue;
      if (!(await isVisible(candidate))) continue;
      clicked = true;
      clickAttempts += 1;
      await candidate.click({ timeout: 8_000 }).catch(() => undefined);
      for (let wait = 0; wait < 12 && Date.now() < deadline; wait += 1) {
        await page.waitForTimeout(500);
        if (await attachmentListContentReady(page)) {
          console.log("[crawler:crecgec] 已切换到「附件列表」");
          return true;
        }
      }
      await candidate
        .evaluate((element) => (element as HTMLElement).click())
        .catch(() => undefined);
      for (let wait = 0; wait < 12 && Date.now() < deadline; wait += 1) {
        await page.waitForTimeout(500);
        if (await attachmentListContentReady(page)) {
          console.log("[crawler:crecgec] 已切换到「附件列表」");
          return true;
        }
      }
      await candidate.click({ timeout: 8_000, force: true }).catch(() => undefined);
      for (let wait = 0; wait < 12 && Date.now() < deadline; wait += 1) {
        await page.waitForTimeout(500);
        if (await attachmentListContentReady(page)) {
          console.log("[crawler:crecgec] 已切换到「附件列表」");
          return true;
        }
      }
    }
    if (clicked) continue;
    await page.waitForTimeout(500);
  }
  console.warn("[crawler:crecgec] 未找到「附件列表」页签，继续尝试读取当前页面附件");
  return false;
}
/** 点击「我要响应」，进入供应商页面并切换到「询价信息」。 */
export async function openSupplierResponseInquiry(
  detailPage: Page,
  context: BrowserContext,
  expectedTokens: string[] = [],
): Promise<Page | null> {
  const button = detailPage.getByRole("button", { name: /我要响应/ }).first();
  const fallback = detailPage.getByText("我要响应", { exact: true }).first();
  const target = (await button.count().catch(() => 0)) ? button : fallback;
  if (!(await target.count().catch(() => 0))) {
    console.warn("[crawler:crecgec] 详情页没有找到「我要响应」按钮");
    return null;
  }
  if (!(await isVisible(target))) {
    console.warn("[crawler:crecgec] 「我要响应」按钮不可见");
    return null;
  }
  const disabled =
    (await target.isDisabled().catch(() => false)) ||
    (await target.getAttribute("disabled").catch(() => null)) !== null ||
    (await target.getAttribute("class").catch(() => ""))?.includes("disabled");
  if (disabled) {
    console.warn("[crawler:crecgec] 「我要响应」按钮不可用（可能已截止或未登录）");
    return null;
  }

  const beforePages = new Set(context.pages());
  try {
    await target.click({ timeout: 10_000 });
  } catch (error) {
    console.warn(
      "[crawler:crecgec] 点击「我要响应」失败：",
      error instanceof Error ? error.message.split("\n")[0] : error,
    );
    return null;
  }
  let newPage: Page | null = null;
  const pageDeadline = Date.now() + 8_000;
  while (Date.now() < pageDeadline) {
    newPage = context.pages().find((item) => !beforePages.has(item)) ?? null;
    if (newPage) break;
    await detailPage.waitForTimeout(250);
  }
  const targetPage = newPage ?? detailPage;
  if (newPage) {
    await newPage.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => undefined);
  }
  const ready = await waitForSupplierPageReady(targetPage);
  if (!ready) {
    if (targetPage.url().includes("passport.crecgec.com")) {
      console.warn("[crawler:crecgec] 点击「我要响应」后跳转到了登录页");
      if (newPage) await newPage.close().catch(() => undefined);
      return null;
    }
    console.warn(
      `[crawler:crecgec] 供应商页面首屏加载超时（仍尝试读取）：${targetPage.url()}`,
    );
  } else {
    // 等待步骤条完成 Angular 首屏事件绑定，避免刚渲染时点击无效
    await targetPage.waitForTimeout(500);
  }
  console.log(`[crawler:crecgec] 已进入供应商页面：${targetPage.url()}`);
  await clickInquiryInfoTab(targetPage);
  if (expectedTokens.length > 0) {
    const matched = await waitForSupplierPageMatch(targetPage, expectedTokens);
    if (!matched) {
      console.warn(
        `[crawler:crecgec] 供应商页面内容与当前公告不匹配，跳过供应商页附件：${targetPage.url()}`,
      );
      if (newPage) await newPage.close().catch(() => undefined);
      return null;
    }
  }
  return targetPage;
}

async function clickNextAttachmentPage(page: Page): Promise<boolean> {
  const buttons = page.locator(
    ".ant-pagination-next:not(.ant-pagination-disabled) button, .ant-pagination-next:not(.ant-pagination-disabled) a",
  );
  const count = Math.min(await buttons.count().catch(() => 0), 10);
  for (let i = 0; i < count; i += 1) {
    const button = buttons.nth(i);
    if (!(await isVisible(button))) continue;
    await button.click({ timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(2_500);
    return true;
  }
  return false;
}

async function downloadByUrl(
  context: BrowserContext,
  page: Page,
  url: string,
  name: string,
  externalId: string,
  index: number,
): Promise<DemoFile | null> {
  try {
    const response = await context.request.get(url, {
      timeout: 45_000,
      headers: { Referer: page.url() },
    });
    if (!response.ok()) return null;
    const contentType = response.headers()["content-type"] ?? null;
    if (contentType?.includes("text/html")) return null;
    const body = await response.body();
    return storeAttachment(body, name, externalId, index, contentType);
  } catch {
    return null;
  }
}

async function downloadByClick(
  page: Page,
  target: Locator,
  name: string,
): Promise<{ buffer: Buffer; name: string } | null> {
  const downloadPromise: Promise<Download | null> = page
    .waitForEvent("download", { timeout: 20_000 })
    .catch(() => null);
  try {
    await target.click({ timeout: 10_000 });
  } catch (error) {
    console.warn(
      `[crawler:crecgec] 点击附件下载失败：${name}`,
      error instanceof Error ? error.message.split("\n")[0] : error,
    );
    return null;
  }
  const download: Download | null = await downloadPromise;
  if (!download) {
    console.warn(`[crawler:crecgec] 等待附件下载超时：${name}`);
    return null;
  }
  const tempPath = path.join(
    tmpdir(),
    `crecgec-supplier-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  try {
    const suggested = download.suggestedFilename() || name;
    await download.saveAs(tempPath);
    const buffer = await readFile(tempPath);
    if (buffer.length === 0) {
      console.warn(`[crawler:crecgec] 下载附件为空：${suggested}`);
      return null;
    }
    return { buffer, name: suggested || name };
  } catch (error) {
    console.warn(
      `[crawler:crecgec] 保存临时下载文件失败：${name}`,
      error instanceof Error ? error.message : error,
    );
    return null;
  } finally {
    await unlink(tempPath).catch(() => undefined);
  }
}

/**
 * 下载供应商「询价信息」页面中的附件。
 * 支持：PDF iframe、带 href 的下载链接、表格/列表行内「下载」按钮或文件名点击下载。
 */
export async function downloadSupplierResponseAttachments(
  page: Page,
  context: BrowserContext,
  externalId: string,
  startIndex = 0,
): Promise<DemoFile[]> {
  const attachmentTabReady = await clickAttachmentListTab(page);
  if (!attachmentTabReady) {
    // 首次可能因供应商页面尚未切到「询价信息」而找不到附件页签，重试一次完整切换。
    const inquiryReady = await clickInquiryInfoTab(page);
    if (inquiryReady) await clickAttachmentListTab(page);
  }
  await waitForAttachmentRowsReady(page);
  const files: DemoFile[] = [];
  const seenUrls = new Set<string>();
  const seenNames = new Set<string>();
  const expectedNames = new Set<string>();
  let index = startIndex;
  let attempts = 0;
  const nextIndex = () => {
    index += 1;
    return index;
  };
  const addFile = (file: DemoFile | null) => {
    if (!file) return false;
    const key = compact(file.name).toLowerCase();
    if (key && seenNames.has(key)) return false;
    if (key) seenNames.add(key);
    files.push(file);
    return true;
  };

  // 1) 内嵌 PDF iframe
  const iframeSources = await page
    .locator("iframe")
    .evaluateAll((elements) => elements.map((element) => element.getAttribute("src") ?? ""))
    .catch(() => [] as string[]);
  for (const src of iframeSources) {
    if (!src || !src.includes("file=") || files.length >= MAX_FILES) continue;
    try {
      const iframeUrl = new URL(src, page.url());
      const fileUrl = iframeUrl.searchParams.get("file");
      if (!fileUrl || seenUrls.has(fileUrl)) continue;
      seenUrls.add(fileUrl);
      await sleep(DOWNLOAD_DELAY_MS);
      attempts += 1;
      const file = await downloadByUrl(
        context,
        page,
        fileUrl,
        `${externalId}-标的文件-${attempts}`,
        externalId,
        nextIndex(),
      );
      addFile(file);
    } catch {
      // 忽略单个附件
    }
  }

  // 2) 带真实 href 的附件链接
  const anchors = await page
    .locator("a[href]")
    .evaluateAll((elements) =>
      elements.map((element) => ({
        text: (element.textContent ?? "").replace(/\s+/g, " ").trim(),
        href: element.getAttribute("href") ?? "",
        title: element.getAttribute("title") ?? "",
      })),
    )
    .catch(() => [] as Array<{ text: string; href: string; title: string }>);
  for (const anchor of anchors) {
    if (files.length >= MAX_FILES) break;
    if (!anchor.href || anchor.href.startsWith("javascript:") || anchor.href.startsWith("#")) {
      continue;
    }
    const looksLikeFile =
      /附件|下载|文件|询价|采购|标的|需求/.test(anchor.text) ||
      FILE_EXT.test(anchor.text) ||
      /download|attach|file|\.pdf|\.zip|\.docx?|\.xlsx?/i.test(anchor.href);
    if (!looksLikeFile) continue;
    const absolute = new URL(anchor.href, page.url()).toString();
    if (seenUrls.has(absolute)) continue;
    seenUrls.add(absolute);
    const name =
      anchor.text && anchor.text.length <= 100 && !/^(下载|附件)$/.test(anchor.text)
        ? anchor.text
        : anchor.title || `${externalId}-标的文件-${attempts + 1}`;
    await sleep(DOWNLOAD_DELAY_MS);
    attempts += 1;
    const file = await downloadByUrl(context, page, absolute, name, externalId, nextIndex());
    addFile(file);
  }

  // 3) 表格/列表行内点击下载，兼容 Angular (click) 下载；同时翻页读取附件列表
  for (let pageNo = 0; pageNo < 15 && files.length < MAX_FILES; pageNo += 1) {
  let sawAttachmentRow = false;
  const rows = page.locator(
    "tr, li, .ant-list-item, .attachment-item, .file-item, .ant-card, .upload-list-item",
  );
  const rowCount = Math.min(await rows.count().catch(() => 0), 150);
  for (let rowIndex = 0; rowIndex < rowCount && files.length < MAX_FILES; rowIndex += 1) {
    const row = rows.nth(rowIndex);
    if (!(await isVisible(row))) continue;
    // 跳过包裹整张表格的卡片/容器，避免同一附件被重复点击下载
    if ((await row.locator("table").count().catch(() => 0)) > 0) continue;
    const rowText = compact(await row.innerText().catch(() => ""));
    if (rowText.length > 300) continue;
    if (!rowText) continue;
    const fileNameMatch = rowText.match(
      /[\w\u4e00-\u9fff（）()\-—_. ]+\.(?:pdf|docx?|xlsx?|zip|rar|7z)/i,
    );
    const hasDownloadText = /下载|附件/.test(rowText);
    if (!fileNameMatch && !hasDownloadText) continue;
    if (!fileNameMatch && !/询价|采购|需求|标的/.test(rowText)) continue;
    sawAttachmentRow = true;
    const downloadAttr = await row
      .locator("a[download]")
      .first()
      .getAttribute("download")
      .catch(() => null);
    const fileName = (downloadAttr?.trim() || fileNameMatch?.[0]?.trim() || "").replace(
      /^\d+\s+(?=\d+\.)/,
      "",
    );
    if (fileName) expectedNames.add(compact(fileName).toLowerCase());
    const nameKey = `${compact(fileName || rowText).toLowerCase()}`;
    if (fileName && seenNames.has(fileName.toLowerCase())) continue;

    const controls = row.locator(
      "a, button, .ant-btn, [role='button'], .download, .download-btn, .file-name, .attachment-name",
    );
    const controlCount = Math.min(await controls.count().catch(() => 0), 8);
    let clicked = false;
    const ordered: Locator[] = [];
    for (let i = 0; i < controlCount; i += 1) {
      const control = controls.nth(i);
      if (!(await isVisible(control))) continue;
      const text = compact(await control.innerText().catch(() => ""));
      if (/下载|附件|文件|询价|采购|标的|需求/.test(text) || text === fileName) {
        ordered.push(control);
      }
    }
    if (ordered.length === 0) {
      for (let i = 0; i < controlCount; i += 1) {
        const control = controls.nth(i);
        if (await isVisible(control)) ordered.push(control);
      }
    }
    if (fileName) {
      const fileNameLocator = row.getByText(fileName, { exact: false }).first();
      if (await fileNameLocator.count().catch(() => 0)) ordered.push(fileNameLocator);
    }
    for (const control of ordered) {
      const href = await control.getAttribute("href").catch(() => null);
      if (href && !href.startsWith("javascript:") && !href.startsWith("#")) continue;
      const suggested = fileName || `标的文件-${attempts + 1}`;
      await sleep(DOWNLOAD_DELAY_MS);
      attempts += 1;
      let raw = await downloadByClick(page, control, suggested);
      if (!raw) {
        await page.waitForTimeout(800);
        raw = await downloadByClick(page, control, suggested);
      }
      if (!raw) continue;
      const key = compact(raw.name).toLowerCase();
      // 实际文件名去重后再写入存储，避免重复产生未被引用的附件副本
      if (key && seenNames.has(key)) continue;
      let file: DemoFile | null = null;
      try {
        file = await storeAttachment(
          raw.buffer,
          raw.name,
          externalId,
          nextIndex(),
        );
      } catch (error) {
        console.warn(
          `[crawler:crecgec] 跳过无法保存的附件：${raw.name}`,
          error instanceof Error ? error.message : error,
        );
      }
      if (file && addFile(file)) {
        clicked = true;
        break;
      }
    }
    if (!clicked) continue;
    if (nameKey && files.length > 0) seenNames.add(nameKey);
  }
  if (!sawAttachmentRow) break;
  if (!(await clickNextAttachmentPage(page))) break;
  }

  for (const expected of expectedNames) {
    if (!seenNames.has(expected)) {
      console.warn(
        `[crawler:crecgec] 附件列表文件未下载成功：${expected}`,
      );
    }
  }

  return files;
}
