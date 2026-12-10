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
 * 1. 默认无头后台打开电子采购门户；本地调试可设 CRECGEC_HEADLESS=0；
 * 2. 从公告列表里找第一条数据库中没有的公告；
 * 3. 打开详情，抽取基础字段，下载附件到共享存储 crecgec/；
 * 4. 写入 opportunity，并记录一轮 crawl_run；
 * 5. 没有新公告时只记录一轮成功（新增 0）。
 *
 * 默认无头；如需看页面：CRECGEC_HEADLESS=0 npm run crawler:crecgec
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
import { enqueueAiParseJobOnce, findCrawlDuplicate } from "../../lib/crawler-dedup";
import { classifyNotice } from "../../lib/actions/notice-classify";
import { screenNotice } from "../../lib/actions/notice-screening";
import { stringifyJson } from "../../lib/json";
import { contentTypeFor, writeStorageFile } from "../../lib/storage";
import { extractLineItems } from "./extract";
import { generateItemsPdf } from "./items-pdf";
import { isSupportedDocument } from "../ai/document-text";
import type { DemoFile } from "../../lib/types";

const SOURCE = "crecgec";
const SOURCE_LABEL = "中国中铁采购电子商务平台";
const HOME_URL = "https://eproport.crecgec.com/#/home";
const DEBUG_DIR = path.join(process.cwd(), ".data", "crawler-debug");

interface Candidate {
  title: string;
  href: string;
  externalId: string;
  /** notice=招标公告，inquiry=询价采购；优先招标公告（通常有招标文件） */
  kind: "notice" | "inquiry";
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

async function collectCandidates(page: Page): Promise<Candidate[]> {
  const anchors = await page.locator("a").evaluateAll((elements) =>
    elements.map((element) => ({
      text: (element.textContent ?? "").trim(),
      href: element.getAttribute("href") ?? "",
    })),
  );

  const seen = new Set<string>();
  const result: Candidate[] = [];
  for (const anchor of anchors) {
    if (!anchor.href.includes("notice-detail") && !anchor.href.includes("noticexj-detail")) {
      continue;
    }
    if (anchor.text.length < 8 || /补遗|中标|结果|终止/.test(anchor.text)) continue;
    const { externalId, detailUrl } = decodeRedirect(anchor.href);
    if (!externalId || seen.has(externalId)) continue;
    seen.add(externalId);
    result.push({
      title: anchor.text,
      href: detailUrl,
      externalId,
      kind: anchor.href.includes("notice-detail") ? "notice" : "inquiry",
    });
  }
  return result.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "notice" ? -1 : 1));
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
    await page.goto(HOME_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
    // 无头模式下 CAS 跳转可能比有头慢，给足重定向时间。
    await page.waitForTimeout(8_000);

    const candidates = await collectCandidates(page);
    let next: Candidate | null = null;
    for (const candidate of candidates) {
      const duplicate = await findCrawlDuplicate({
        source: SOURCE,
        externalId: candidate.externalId,
        sourceUrl: candidate.href,
        title: candidate.title,
      });
      if (duplicate.duplicate) {
        console.log(
          `[crawler:crecgec] 跳过已存在公告 ${candidate.externalId || candidate.title}（${duplicate.matchBy}）`,
        );
        continue;
      }
      next = candidate;
      break;
    }

    if (!next) {
      await prisma.crawlRun.update({
        where: { id: run.id },
        data: {
          status: "SUCCESS",
          finishedAt: new Date(),
          scannedCount: candidates.length,
          newCount: 0,
          errorMessage: "没有新公告",
        },
      });
      console.log(`[crawler:crecgec] 本轮没有新公告（扫描 ${candidates.length} 条）`);
      await browser.close();
      return;
    }

    await page.goto(next.href, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForTimeout(5000);

    const finalUrl = page.url();
    if (finalUrl.includes("passport.crecgec.com")) {
      throw new Error("打开详情时被重定向到登录页，请重新登录");
    }

    const body = await page.locator("body").innerText().catch(() => "");
    const title =
      (await page.locator("h1").first().innerText().catch(() => "")) ||
      next.title;

    if (!title || title.trim().length < 4) {
      throw new Error("未能识别公告标题");
    }

    const projectCode =
      textBetween(body, ["项目编号", "招标编号", "采购编号", "招标项目编号"]) ??
      null;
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

    const lineItems = await extractLineItems(page);
    const { files: downloadedFiles, note: downloadNote } = await downloadAttachments(
      page,
      context,
      next.externalId,
    );
    const files = [...downloadedFiles];
    let note = downloadNote;

    // 询价公告没有附件时，根据标的明细生成一份 PDF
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

    const parsed = {
      classification: firstItem ? "SIMPLE" : "UNKNOWN",
      classificationReason: firstItem
        ? "已从询价公告提取标的明细，品类与响应要求仍需人工确认"
        : "爬虫自动抓取，品类与规格需人工确认",
      confidence: firstItem ? 0.6 : 0.3,
      model: "crecgec-scraper",
      parsedAt: new Date().toISOString(),
      fields: {
        projectLocation: location ?? deliveryAddress,
        product: firstItem?.name ?? title,
        specification: firstItem?.spec ?? null,
        unit: firstItem?.unit ?? "批",
        quantity: firstItem ? totalQty || 1 : 1,
        batch: null,
        delivery,
        acceptance: null,
        payment: null,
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
        source: SOURCE,
        sourceUrl: finalUrl,
        externalId: next.externalId,
        purchaser,
        regionCode: null,
        budgetAmount,
        publishAt: new Date(),
        signupDeadline,
        bidDeadline,
        openAt,
        depositRequired: null,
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
        await prisma.crawlRun.update({
          where: { id: run.id },
          data: {
            status: "SUCCESS",
            finishedAt: new Date(),
            scannedCount: candidates.length,
            newCount: 0,
            errorMessage: "并发重复，已跳过",
          },
        });
        await browser.close();
        return;
      }
      throw error;
    }

    const hasParsable = files.some((file) => isSupportedDocument(file.path));
    if (files.length > 0 && hasParsable) {
      try {
        await enqueueAiParseJobOnce(created.id);
      } catch (error) {
        console.warn("[crawler:crecgec] AI 任务投递失败：", error);
      }
    } else {
      try {
        await classifyNotice({ noticeId: created.id });
        await screenNotice({ noticeId: created.id });
      } catch (error) {
        console.warn("[crawler:crecgec] AI 分类/筛选失败：", error);
      }
    }

    const finishedAt = new Date();
    await prisma.crawlRun.update({
      where: { id: run.id },
      data: {
        status: files.length > 0 ? "SUCCESS" : "PARTIAL",
        finishedAt,
        scannedCount: candidates.length,
        newCount: 1,
        itemsJson: stringifyJson([
          {
            noticeId: created.id.toString(),
            externalId: next.externalId,
            title: created.title,
            sourceUrl: finalUrl,
          },
        ]),
        errorMessage: note,
      },
    });

    await prisma.operationLog.create({
      data: {
        userName: "采集任务",
        action: "crawl.crecgec",
        bizType: "SYSTEM",
        bizId: run.id,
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
