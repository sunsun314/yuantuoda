/**
 * 中建云采（https://www.crccep.cn/）招标公告采集。
 *
 * 该站点的招标公告列表是公开接口，无需登录：
 *   POST /crcc-purportal-manage/portal/specialtopic/findNoticesBynotices
 * 详情：
 *   GET  /crcc-purportal-manage/portal/specialtopic/findNoticesDetails?id=&columnId=
 *
 * 运行：npm run crawler:crccep
 *
 * 可选环境变量：
 *   CRCcEP_LIMIT       每轮最多入库条数，默认 3
 *   CRCcEP_PAGE_SIZE   列表每页条数，默认 20
 *   CRCcEP_DAYS        只取最近 N 天，默认 30
 *   CRCcEP_SUBTYPES    品类，默认 MAT,EQU,SRV,CON
 */
import type { Browser } from "@playwright/test";

import { launchCrawlerBrowser } from "./browser";

import { prisma } from "../../lib/db";
import { enqueueAiParseJobOnce, findCrawlDuplicate } from "../../lib/crawler-dedup";
import { stringifyJson } from "../../lib/json";
import { writeStorageFile } from "../../lib/storage";
import type { DemoFile } from "../../lib/types";

const SOURCE = "crccep";
const SOURCE_LABEL = "中建云采";
const BASE = "https://www.crccep.cn";
const COLUMN_ID = "BiddingAnnouncement";
const LIST_API = `${BASE}/crcc-purportal-manage/portal/specialtopic/findNoticesBynotices`;
const DETAIL_API = `${BASE}/crcc-purportal-manage/portal/specialtopic/findNoticesDetails`;
const DETAIL_PAGE = `${BASE}/findNotices?columnId=${COLUMN_ID}&noticeId=`;

const LIMIT = Math.max(1, Number(process.env.CRCcEP_LIMIT ?? "3"));
const PAGE_SIZE = Math.max(5, Number(process.env.CRCcEP_PAGE_SIZE ?? "20"));
const DAYS = Math.max(1, Number(process.env.CRCcEP_DAYS ?? "30"));
const SUBTYPES = (process.env.CRCcEP_SUBTYPES ?? "MAT,EQU,SRV,CON")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

interface CrccepListItem {
  id: string;
  noticeTitle?: string;
  tenderProjectCode?: string;
  purCompanyName?: string;
  orgSimpleName?: string;
  publishTime?: string;
  bidEndTime?: string;
  docGetDeadline?: string;
  subtypeId?: string;
  subtypeName?: string;
  sourcingModeID?: string;
  noticeType?: string;
}

interface CrccepDetail extends CrccepListItem {
  noticeContent?: string;
  tenderProjectId?: string;
}

interface PageResult {
  list: CrccepListItem[];
  total: number;
  pages: number;
}

function formatDate(date: Date, endOfDay = false): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d} ${endOfDay ? "23:59:59" : "00:00:00"}`;
}

function parseDate(value?: string | null): Date | null {
  if (!value) return null;
  const normalized = value.trim().replace(" ", "T");
  if (!normalized) return null;
  const date = new Date(`${normalized}+08:00`);
  return Number.isFinite(date.getTime()) ? date : null;
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/\son\w+\s*=\s*"[^"]*"/gi, "")
    .replace(/\son\w+\s*=\s*'[^']*'/gi, "")
    .replace(/javascript:/gi, "");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function parseBudget(text: string): number | null {
  const match = text.match(
    /(?:预算金额|项目金额|招标金额|采购预算|控制价|最高限价)[^\d]{0,20}([\d,]+(?:\.\d+)?)\s*(万元|元)?/,
  );
  if (!match) return null;
  const value = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  return match[2] === "万元" ? value * 10_000 : value;
}

async function fetchPage(pageNum: number): Promise<PageResult> {
  const end = new Date();
  const start = new Date(end.getTime() - DAYS * 86_400_000);
  const payload = {
    pageNum,
    pageSize: PAGE_SIZE,
    noticeType: "1,2",
    sourcingModeID: "ZBCG",
    subtypeIdList: SUBTYPES,
    publishTimeBegin: formatDate(start),
    publishTimeEnd: formatDate(end, true),
    likeKey: "",
    purCompanyName: "",
    noticeContent: "",
  };

  const response = await fetch(LIST_API, {
    method: "POST",
    headers: {
      "Content-Type": "application/json;charset=UTF-8",
      Accept: "application/json, text/plain, */*",
      Origin: BASE,
      Referer: `${BASE}/findNoticesList?index=${COLUMN_ID}&type=MAT`,
      "User-Agent": USER_AGENT,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(`列表接口 HTTP ${response.status}`);
  const json = (await response.json()) as Partial<PageResult>;
  return {
    list: Array.isArray(json.list) ? json.list : [],
    total: Number(json.total ?? 0),
    pages: Number(json.pages ?? 0),
  };
}

async function fetchDetail(id: string): Promise<CrccepDetail> {
  const url = `${DETAIL_API}?id=${encodeURIComponent(id)}&columnId=${COLUMN_ID}`;
  const response = await fetch(url, {
    headers: {
      Accept: "application/json, text/plain, */*",
      Referer: `${DETAIL_PAGE}${id}`,
      "User-Agent": USER_AGENT,
    },
  });
  if (!response.ok) throw new Error(`详情接口 HTTP ${response.status}`);
  return (await response.json()) as CrccepDetail;
}

async function renderNoticePdf(
  browser: Browser,
  title: string,
  content: string,
): Promise<Buffer> {
  const page = await browser.newPage();
  try {
    const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<base href="${BASE}/">
<style>
  body { font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; font-size: 14px; line-height: 1.85; color: #111; margin: 0; }
  h1 { font-size: 20px; line-height: 1.5; margin: 0 0 18px; }
  .meta { color: #666; font-size: 12px; margin-bottom: 16px; }
  img { max-width: 100%; height: auto; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0; }
  th, td { border: 1px solid #999; padding: 5px 6px; vertical-align: top; }
  p { margin: 6px 0; }
</style></head><body>
<h1>${escapeHtml(title)}</h1>
<div class="meta">来源：${SOURCE_LABEL}（${BASE}）</div>
<div class="content">${sanitizeHtml(content)}</div>
</body></html>`;
    await page.setContent(html, { waitUntil: "domcontentloaded", timeout: 20_000 });
    return await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "18mm", bottom: "18mm", left: "16mm", right: "16mm" },
    });
  } finally {
    await page.close().catch(() => undefined);
  }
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
    const first = await fetchPage(1);
    const candidates: CrccepListItem[] = [];
    for (const item of first.list) {
      if (!item.id) continue;
      const duplicate = await findCrawlDuplicate({
        source: SOURCE,
        externalId: item.id,
        title: item.noticeTitle ?? "",
        purchaser: item.purCompanyName ?? null,
      });
      if (duplicate.duplicate) {
        console.log(
          `[crawler:crccep] 跳过已存在公告 ${item.id}（${duplicate.matchBy}）`,
        );
        continue;
      }
      candidates.push(item);
      if (candidates.length >= LIMIT) break;
    }

    if (candidates.length === 0) {
      await prisma.crawlRun.update({
        where: { id: run.id },
        data: {
          status: "SUCCESS",
          finishedAt: new Date(),
          scannedCount: first.total,
          newCount: 0,
          errorMessage: "没有新公告",
        },
      });
      console.log(`[crawler:crccep] 本轮没有新公告（总数 ${first.total} 条）`);
      return;
    }

    browser = await launchCrawlerBrowser({ headless: true });
    const createdItems: Array<{
      noticeId: string;
      externalId: string;
      title: string;
      sourceUrl: string;
    }> = [];

    for (const item of candidates) {
      const detail = await fetchDetail(item.id);
      const title = (detail.noticeTitle || item.noticeTitle || "").trim();
      if (!title) continue;

      const content = detail.noticeContent || "";
      const plainText = stripHtml(content);
      const pdf = await renderNoticePdf(browser, title, content);
      const stored = await writeStorageFile(`crccep/${item.id}.pdf`, pdf, {
        contentType: "application/pdf",
        upsert: true,
      });

      const files: DemoFile[] = [
        {
          name: `${item.id}.pdf`,
          type: "TENDER",
          path: stored.url,
          size: stored.size,
        },
      ];

      const missing = ["品类", "规格要求", "数量", "验收方式", "付款方式"];
      const parsed = {
        classification: "UNKNOWN",
        classificationReason: "来自中建云采招标公告，品类与规格需 AI 或人工确认",
        confidence: 0.35,
        model: "crccep-scraper",
        parsedAt: new Date().toISOString(),
        fields: {
          projectLocation: null,
          product: title,
          specification: null,
          unit: "批",
          quantity: 1,
          batch: null,
          delivery: null,
          acceptance: null,
          payment: null,
        },
        missing,
        requirements: [],
        notice: { status: "NEW" },
      };

      let created;
      try {
        created = await prisma.opportunity.create({
          data: {
            title,
          projectCode: detail.tenderProjectCode ?? item.tenderProjectCode ?? null,
          source: SOURCE,
          sourceUrl: `${DETAIL_PAGE}${item.id}`,
          externalId: item.id,
          purchaser: detail.purCompanyName ?? item.purCompanyName ?? null,
          agency: detail.orgSimpleName ?? item.orgSimpleName ?? null,
          regionCode: null,
          budgetAmount: parseBudget(plainText),
          publishAt: parseDate(detail.publishTime ?? item.publishTime),
          signupDeadline: parseDate(detail.docGetDeadline ?? item.docGetDeadline),
          bidDeadline: parseDate(detail.bidEndTime ?? item.bidEndTime),
          openAt: null,
          depositRequired: null,
          caRequired: null,
          categoryCode: null,
          isCore: false,
          stage: "NEW",
          files: stringifyJson(files),
          rawText: plainText.slice(0, 50_000),
          parsedJson: stringifyJson(parsed),
          parsedAt: new Date(),
          parseModel: "crccep-scraper",
          parseConfidence: 0.35,
          aiMissing: stringifyJson(missing),
            bidFiles: "[]",
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === "P2002") {
          console.log(`[crawler:crccep] 并发重复，跳过 ${item.id}`);
          continue;
        }
        throw error;
      }

      if (files.length > 0) {
        await enqueueAiParseJobOnce(created.id).catch((error) => {
          console.warn("[crawler:crccep] AI 任务投递失败：", error);
        });
      }

      createdItems.push({
        noticeId: created.id.toString(),
        externalId: item.id,
        title: created.title,
        sourceUrl: `${DETAIL_PAGE}${item.id}`,
      });
      console.log(`[crawler:crccep] 新增：${created.title}`);
    }

    await prisma.crawlRun.update({
      where: { id: run.id },
      data: {
        status: "SUCCESS",
        finishedAt: new Date(),
        scannedCount: first.total,
        newCount: createdItems.length,
        itemsJson: stringifyJson(createdItems),
        errorMessage: createdItems.length === 0 ? "没有可入库的新公告" : null,
      },
    });

    if (createdItems.length > 0) {
      await prisma.operationLog.create({
        data: {
          userName: "采集任务",
          action: "crawl.crccep",
          bizType: "SYSTEM",
          bizId: run.id,
          summary: `采集 ${createdItems.length} 条中建云采招标公告`,
          afterJson: stringifyJson(createdItems),
        },
      });
    }

    console.log(
      `[crawler:crccep] 完成：扫描 ${first.total} 条，新增 ${createdItems.length} 条`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.crawlRun.update({
      where: { id: run.id },
      data: {
        status: "FAILED",
        finishedAt: new Date(),
        errorMessage: message.slice(0, 500),
      },
    });
    console.error("[crawler:crccep] 失败：", message);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    await prisma.$disconnect();
  }
}

main();
