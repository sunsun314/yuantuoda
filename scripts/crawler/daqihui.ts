/**
 * 大企汇（https://www.daqihui.com/）询价商机采集。
 *
 * 筛选：
 *   - 发布时间：近三天（平台口径：今天与前 3 天）；
 *   - 商机类型：询价（INQUIRY_ORDER）；
 *   - 采购方：暂不过滤采购方（搜索全部采购方）；
 *   - 排除关键词：标题或采购清单包含“劳务”“租赁”的标讯跳过，不请求详情、不下载附件、不入库。
 *
 * 数据来源：登录后的商机搜索接口，使用 crawler_config 中的账号密码自动登录。
 * 采购要求：需要签署保密协议时，打开详情页等待倒计时后点击签署，并重新拉取详情。
 * 附件：没有原始附件时，生成“采购要求及商机详情.docx”作为附件。
 * 去重：复用 lib/crawler-dedup.ts，重复公告不请求详情、不下载附件、不入库。
 *
 * 运行：npm run crawler:daqihui
 *
 * 可选环境变量：
 *   DQH_MAX_PAGES    最多翻多少页（默认 200，每页 100 条）
 *   DQH_PAGE_DELAY_MS 列表翻页间隔（默认 1000ms，0 关闭）
 *   DQH_DELAY_CANNOT_SIGNUP_MS 无法在大企汇平台完成报名的标讯间隔（默认 1000ms）
 *   DQH_LIMIT        调试用每轮最多入库条数；不填时默认不限制
 *   DQH_HEADLESS     0 表示有头运行，默认无头
 */
import { existsSync } from "node:fs";

import {
  chromium,
  type Browser,
  type BrowserContext,
} from "playwright";

import { prisma } from "../../lib/db";
import { shanghaiDateTimeString } from "../../lib/convert";
import { withCrawlerProxyArgs } from "./browser";
import { enqueueAiParseJobOnce, findCrawlDuplicate } from "../../lib/crawler-dedup";
import { stringifyJson } from "../../lib/json";
import { splitTenderTitle } from "../../lib/tender-title";
import { isSupportedDocument } from "../ai/document-text";
import { generateDaqihuiDetailDocx } from "./daqihui-detail-docx";
import {
  DAQIHUI_CANNOT_SIGNUP_NOTE,
  detectDaqihuiSignupRestriction,
} from "./daqihui-signup";
import type {
  Classification,
  DemoFile,
  ParsedFields,
  ParsedNotice,
  RequirementLine,
} from "../../lib/types";
import {
  DAQIHUI_STATE_PATH,
  ensureDaqihuiSession,
  loadDaqihuiConfig,
} from "./daqihui-auth";

const SOURCE = "daqihui";
const LIST_API = "https://go.daqihui.com/bcpcrm/rest/api/opportunity/v2/mainSearchV2";
const DETAIL_API = "https://www.daqihui.com/bcpcrm/rest/api/quotation/inquiry/queryDetail";
const DETAIL_PAGE = "https://www.daqihui.com/go/detail";

/** 采购要求需要签署保密协议时，模拟人工阅读后再签署。默认开启。 */
const AUTO_SIGN_PRIVACY = process.env.DQH_AUTO_SIGN_PRIVACY !== "0";
const SIGN_WAIT_MS = Math.max(
  10_000,
  Number(process.env.DQH_SIGN_WAIT_MS ?? "10000") || 10_000,
);
const SIGN_WAIT_JITTER_MS = Math.max(
  0,
  Number(process.env.DQH_SIGN_WAIT_JITTER_MS ?? "1500") || 0,
);

/** 调试上限：默认不限制每轮总条数。 */
const DEBUG_LIMIT = (() => {
  const raw = process.env.DQH_LIMIT?.trim();
  if (!raw) return Number.POSITIVE_INFINITY;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.trunc(parsed)
    : Number.POSITIVE_INFINITY;
})();

/** 每条公告之间的间隔：无附件固定 10 秒，有附件 10~30 秒随机。 */
const DELAY_NO_ATTACHMENT_MS = Math.max(
  0,
  Number(process.env.DQH_DELAY_MS ?? "10000"),
);
const DELAY_ATTACHMENT_MIN_MS = Math.max(
  0,
  Number(process.env.DQH_DELAY_MIN_MS ?? "10000"),
);
const DELAY_ATTACHMENT_MAX_MS = Math.max(
  DELAY_ATTACHMENT_MIN_MS,
  Number(process.env.DQH_DELAY_MAX_MS ?? "30000"),
);
/** 列表接口翻页间隔，默认 1000ms，设为 0 关闭。 */
const PAGE_DELAY_MS = Math.max(
  0,
  Number(process.env.DQH_PAGE_DELAY_MS ?? "1000") || 0,
);
/** 无法在大企汇平台完成报名的标讯，入库间隔默认 1 秒。 */
const DELAY_CANNOT_SIGNUP_MS = (() => {
  const raw = Number(process.env.DQH_DELAY_CANNOT_SIGNUP_MS ?? "1000");
  return Number.isFinite(raw) ? Math.max(0, raw) : 1000;
})();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function delayFor(hasAttachments: boolean): number {
  if (!hasAttachments) return DELAY_NO_ATTACHMENT_MS;
  return Math.round(
    DELAY_ATTACHMENT_MIN_MS +
      Math.random() * (DELAY_ATTACHMENT_MAX_MS - DELAY_ATTACHMENT_MIN_MS),
  );
}
class ExpiredDaqihuiNoticeError extends Error {
  constructor(deadline: Date) {
    super(`标讯已截止：${deadline.toISOString()}`);
    this.name = "ExpiredDaqihuiNoticeError";
  }
}

/** 暂时跳过包含这些关键词的标讯：不请求详情、不下载附件、不入库。 */
export const DAQIHUI_EXCLUDED_KEYWORDS = ["劳务", "租赁"];

export function daqihuiExcludedKeywords(
  ...values: Array<string | null | undefined>
): string[] {
  const joined = values.filter(Boolean).join("\n");
  return DAQIHUI_EXCLUDED_KEYWORDS.filter((keyword) => joined.includes(keyword));
}

class ExcludedDaqihuiNoticeError extends Error {
  readonly keywords: string[];

  constructor(keywords: string[]) {
    super(`包含排除关键词：${keywords.join("、")}`);
    this.name = "ExcludedDaqihuiNoticeError";
    this.keywords = keywords;
  }
}

const HEADLESS = process.env.DQH_HEADLESS !== "0";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

interface DaqihuiListItem {
  id?: string;
  title?: string;
  companyName?: string;
  companyId?: string;
  createTime?: number;
  deadline?: number;
  typeTag?: string;
  materialDetails?: string;
  receiveProvince?: string;
  receiveCity?: string;
}

interface DaqihuiCandidate {
  externalId: string;
  title: string;
  detailUrl: string;
  publishAt: Date | null;
  deadline: Date | null;
  purchaser: string | null;
  companyId: string;
}

interface DaqihuiDetail {
  candidate: DaqihuiCandidate;
  title: string;
  purchaser: string | null;
  projectCode: string | null;
  tenderCode: string | null;
  budgetAmount: number | null;
  bidDeadline: Date | null;
  publishAt: Date | null;
  rawText: string;
  files: DemoFile[];
  /** 是否包含原始附件（不包含系统自动生成的采购要求 DOCX） */
  hasOriginalAttachments: boolean;
  parsed: ParsedNotice;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function num(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseShanghaiDate(value: string | null | undefined): Date | null {
  const raw = text(value);
  if (!raw) return null;
  const iso = raw.includes("T") ? raw : raw.replace(" ", "T");
  const withZone = /[zZ]|[+-]\d{2}:\d{2}$/.test(iso) ? iso : `${iso}+08:00`;
  const date = new Date(withZone);
  return Number.isFinite(date.getTime()) ? date : null;
}

function shanghaiDay(offsetDays: number): string {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function releaseWindow(): { start: string; end: string } {
  return {
    start: `${shanghaiDay(-3)} 00:00:00`,
    end: `${shanghaiDay(0)} 23:59:59`,
  };
}

function detailUrlOf(id: string, companyId: string): string {
  return companyId
    ? `${DETAIL_PAGE}/${id}?companyId=${companyId}&memberId=${companyId}`
    : `${DETAIL_PAGE}/${id}`;
}

async function launchBrowser(): Promise<{
  browser: Browser;
  context: BrowserContext;
}> {
  const browser = await chromium.launch({
    headless: HEADLESS,
    args: withCrawlerProxyArgs(["--no-sandbox", "--disable-dev-shm-usage"]),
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

/** 调用商机搜索接口；pageEmpty 时返回 null。 */
async function searchPage(
  context: BrowserContext,
  body: Record<string, unknown>,
): Promise<{ total: number; list: DaqihuiListItem[] } | null> {
  const response = await context.request.post(LIST_API, {
    data: body,
    headers: {
      "content-type": "application/json",
      referer: "https://go.daqihui.com/go/search?cmIframe=supplier",
    },
    timeout: 60_000,
  });
  if (!response.ok()) {
    throw new Error(`商机搜索接口 HTTP ${response.status()}`);
  }
  const json = (await response.json()) as {
    success?: boolean;
    data?: { total?: number; list?: DaqihuiListItem[] } | null;
    errorMsg?: string | null;
  };
  if (!json.success) {
    throw new Error(json.errorMsg || "商机搜索接口返回失败");
  }
  if (!json.data) return null;
  return { total: json.data.total ?? 0, list: json.data.list ?? [] };
}

/** 近三天 + 询价拉取候选，暂不限制采购方，自动分页并按 id 去重。 */
async function fetchCandidates(
  context: BrowserContext,
): Promise<DaqihuiCandidate[]> {
  const window = releaseWindow();
  const envPages = Number(process.env.DQH_MAX_PAGES ?? "");
  const maxPages =
    Number.isFinite(envPages) && envPages > 0 ? Math.min(500, Math.floor(envPages)) : 200;
  console.log(
    `[crawler:${SOURCE}] 筛选窗口：${window.start} ~ ${window.end}，暂不限制采购方；最多翻 ${maxPages} 页`,
  );

  const candidates = new Map<string, DaqihuiCandidate>();
  let current = 1;
  let fetched = 0;
  let total = 0;
  let skippedExcluded = 0;

  while (current <= maxPages) {
    const data = await searchPage(context, {
      current,
      pageSize: 100,
      industryCodes: [],
      keyWordList: [],
      frontCategoryId: null,
      categoryNameList: [],
      typeTagList: ["INQUIRY_ORDER"],
      releaseStartTime: window.start,
      releaseEndTime: window.end,
      companyId: null,
    });

    if (!data) break;
    total = data.total;
    fetched += data.list.length;

    for (const item of data.list) {
      const id = text(item.id);
      if (!id || item.typeTag !== "INQUIRY_ORDER") continue;
      if (candidates.has(id)) continue;

      const title = text(item.title) || "未命名询价单";
      const excluded = daqihuiExcludedKeywords(
        title,
        text(item.materialDetails),
      );
      if (excluded.length > 0) {
        skippedExcluded += 1;
        console.log(
          `[crawler:${SOURCE}] 跳过（${excluded.join("、")}）：${title}`,
        );
        continue;
      }

      const companyId = text(item.companyId);
      const publishAt = item.createTime ? new Date(item.createTime) : null;
      const deadline = item.deadline ? new Date(item.deadline) : null;
      candidates.set(id, {
        externalId: id,
        title,
        detailUrl: detailUrlOf(id, companyId),
        publishAt:
          publishAt && Number.isFinite(publishAt.getTime()) ? publishAt : null,
        deadline:
          deadline && Number.isFinite(deadline.getTime()) ? deadline : null,
        purchaser: text(item.companyName) || null,
        companyId,
      });
    }

    if (data.list.length < 100 || fetched >= total) break;
    if (PAGE_DELAY_MS > 0) await sleep(PAGE_DELAY_MS);
    current += 1;
  }

  console.log(
    `[crawler:${SOURCE}] 全部采购方：候选 ${candidates.size} 条（接口 total=${total}）${
      skippedExcluded > 0
        ? `，列表已排除劳务/租赁 ${skippedExcluded} 条`
        : ""
    }`,
  );
  return [...candidates.values()];
}

interface MaterialItem {
  subject?: string;
  modelNumber?: string;
  productFeature?: string;
  unit?: string;
  purchaseAmount?: number | string;
  lineNum?: string | number;
  category?: string;
  outerDescribeNote?: string;
  attachments?: unknown;
}

function parseMaterials(raw: unknown): MaterialItem[] {
  if (Array.isArray(raw)) return raw as MaterialItem[];
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as MaterialItem[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

interface AttachmentRef {
  url: string;
  name: string;
}

function absoluteUrl(value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith("//")) return `https:${raw}`;
  if (raw.startsWith("/")) return `https://www.daqihui.com${raw}`;
  return null;
}

/** 从物料 attachments / 补充说明附件的文件地址；兼容不同字段命名。 */
function collectAttachments(
  materials: MaterialItem[],
  extraAttachments?: unknown,
): AttachmentRef[] {
  const result: AttachmentRef[] = [];
  const seen = new Set<string>();

  const walk = (value: unknown, depth: number): void => {
    if (depth > 4 || value === null || value === undefined) return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    const row = value as Record<string, unknown>;
    const urlCandidate = [
      row.url,
      row.fileUrl,
      row.downloadUrl,
      row.filePath,
      row.path,
      row.attachmentUrl,
    ]
      .map((item) => (typeof item === "string" ? absoluteUrl(item) : null))
      .find(Boolean);

    if (urlCandidate && !seen.has(urlCandidate)) {
      seen.add(urlCandidate);
      const name =
        text(row.name) ||
        text(row.fileName) ||
        text(row.originalName) ||
        urlCandidate.split("/").pop() ||
        `attachment-${result.length + 1}`;
      result.push({ url: urlCandidate, name });
      return;
    }

    for (const item of Object.values(row)) walk(item, depth + 1);
  };

  for (const material of materials) walk(material.attachments, 0);
  walk(extraAttachments, 0);
  return result.slice(0, 10);
}

async function downloadAttachments(
  context: BrowserContext,
  candidate: DaqihuiCandidate,
  materials: MaterialItem[],
  extraAttachments?: unknown,
): Promise<DemoFile[]> {
  const refs = collectAttachments(materials, extraAttachments);
  if (refs.length === 0) return [];

  const { safeFileName, writeStorageFile } = await import("../../lib/storage");
  const files: DemoFile[] = [];

  for (const [index, ref] of refs.entries()) {
    try {
      const response = await context.request.get(ref.url, { timeout: 60_000 });
      if (!response.ok()) {
        console.warn(
          `[crawler:${SOURCE}] 附件下载失败 HTTP ${response.status()}：${ref.url}`,
        );
        continue;
      }
      const buffer = Buffer.from(await response.body());
      if (buffer.length === 0) continue;

      const storedName = safeFileName(ref.name, "attachment");
      const key = `daqihui/${candidate.externalId}/${Date.now()}-${index}-${storedName}`;
      const stored = await writeStorageFile(key, buffer, {
        contentType:
          response.headers()["content-type"] ?? "application/octet-stream",
      });
      files.push({
        name: ref.name,
        type: "TENDER",
        path: stored.url,
        size: stored.size,
      });
    } catch (error) {
      console.warn(
        `[crawler:${SOURCE}] 附件保存失败：${ref.url}`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  return files;
}

interface DaqihuiDetailResponse {
  success?: boolean;
  data?: {
    buyoffer?: Record<string, unknown>;
    visitor?: Record<string, unknown>;
    config?: Record<string, unknown>;
    buyerProfileCompanyName?: string;
  } | null;
  errorMsg?: string | null;
}

async function fetchInquiryDetail(
  context: BrowserContext,
  candidate: DaqihuiCandidate,
): Promise<DaqihuiDetailResponse> {
  const response = await context.request.get(
    `${DETAIL_API}?opportunityId=${candidate.externalId}`,
    {
      timeout: 60_000,
      headers: { "cache-control": "no-cache" },
    },
  );
  if (!response.ok()) {
    throw new Error(`详情接口 HTTP ${response.status()}`);
  }
  return (await response.json()) as DaqihuiDetailResponse;
}

/**
 * 未签署保密协议时，打开详情页，点击“请阅读并同意《保密协议》”，
 * 等待倒计时结束后再点击确定。
 *
 * 注意：这里刻意走页面交互，不直接调用 signPrivacy 接口。
 */
async function signPrivacyIfNeeded(
  context: BrowserContext,
  candidate: DaqihuiCandidate,
  buyoffer: Record<string, unknown>,
  signedContract: boolean,
): Promise<boolean> {
  const needSign = Boolean(buyoffer.needSignAgreement);
  if (!needSign || signedContract) return false;
  if (!AUTO_SIGN_PRIVACY) {
    console.log(
      `[crawler:${SOURCE}] 商机需要签署保密协议，但 DQH_AUTO_SIGN_PRIVACY=0，跳过：${candidate.externalId}`,
    );
    return false;
  }

  const waitMs = SIGN_WAIT_MS + Math.floor(Math.random() * SIGN_WAIT_JITTER_MS);
  console.log(
    `[crawler:${SOURCE}] 采购要求需要签署保密协议，打开详情页等待 ${Math.round(
      waitMs / 1000,
    )} 秒后点击确定：${candidate.externalId}`,
  );

  const page = await context.newPage();
  try {
    await page.goto(candidate.detailUrl, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForTimeout(2_500);

    const scopedGate = page
      .locator("#purchasingRequirements")
      .getByText(/请阅读并同意/)
      .first();
    try {
      // 这个入口有时被外层容器判定为不可见，但实际可点击；使用 force 避免误判。
      await scopedGate.click({ force: true, timeout: 15_000 });
    } catch {
      const fallbackGate = page.getByText(/请阅读并同意/).first();
      try {
        await fallbackGate.click({ force: true, timeout: 10_000 });
      } catch {
        console.warn(
          `[crawler:${SOURCE}] 未找到保密协议入口，可能已签署或页面结构变化：${candidate.externalId}`,
        );
        return false;
      }
    }
    const confirm = page.getByRole("button", { name: /确定/ }).last();
    await confirm.waitFor({ state: "visible", timeout: 15_000 });

    // 页面本身有倒计时；这里再等待 10 秒，确保点击时倒计时已结束。
    await page.waitForTimeout(waitMs);

    const checkboxText = page.getByText(/您已同意以上协议/).first();
    if (await checkboxText.isVisible().catch(() => false)) {
      await checkboxText.click().catch(() => undefined);
    }
    const checkbox = page.locator('.ant-modal input[type="checkbox"]').last();
    if (await checkbox.count().catch(() => 0)) {
      await checkbox.check({ force: true }).catch(() => undefined);
    }

    await confirm.click({ timeout: 10_000 });
    await page.waitForTimeout(1_500);

    // 如果勾选未生效，弹窗不会关闭；再补一次勾选和确定。
    const modal = page.locator(".ant-modal-wrap").last();
    if (await modal.isVisible().catch(() => false)) {
      if (await checkbox.count().catch(() => 0)) {
        await checkbox.check({ force: true }).catch(() => undefined);
      }
      await confirm.click({ timeout: 10_000 }).catch(() => undefined);
      await page.waitForTimeout(1_500);
    }

    const stillOpen = await modal.isVisible().catch(() => false);
    if (stillOpen) {
      console.warn(
        `[crawler:${SOURCE}] 保密协议弹窗未关闭，签署可能未完成：${candidate.externalId}`,
      );
      return false;
    }

    console.log(
      `[crawler:${SOURCE}] 保密协议已通过页面点击签署：${candidate.externalId}`,
    );
    // 给服务端一点时间把签署状态同步到详情接口。
    await page.waitForTimeout(1_000 + Math.floor(Math.random() * 1_000));
    return true;
  } catch (error) {
    console.warn(
      `[crawler:${SOURCE}] 页面签署保密协议失败：`,
      error instanceof Error ? error.message : error,
    );
    return false;
  } finally {
    await page.close().catch(() => undefined);
  }
}

function formatShanghaiDateTime(value: Date | null): string | null {
  if (!value) return null;
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(value);
}

function htmlToText(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  return value
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*td\s*>/gi, " | ")
    .replace(/<\/\s*(p|div|li|tr|h[1-6])\s*>/gi, "\n")
    .replace(/<\s*li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 调用详情接口，组装 opportunity 字段与采购清单。 */
async function parseDetail(
  context: BrowserContext,
  candidate: DaqihuiCandidate,
): Promise<DaqihuiDetail> {
  let json = await fetchInquiryDetail(context, candidate);
  if (!json.success || !json.data?.buyoffer) {
    throw new Error(json.errorMsg || "详情接口返回为空");
  }

  let buyoffer = json.data.buyoffer;
  let signedContract = Boolean(json.data.visitor?.signedContract);

  const signed = await signPrivacyIfNeeded(
    context,
    candidate,
    buyoffer,
    signedContract,
  );
  if (signed) {
    json = await fetchInquiryDetail(context, candidate);
    if (!json.success || !json.data?.buyoffer) {
      throw new Error(json.errorMsg || "签署后详情接口返回为空");
    }
    buyoffer = json.data.buyoffer;
    signedContract = Boolean(json.data.visitor?.signedContract);
    if (signedContract) {
      console.log(
        `[crawler:${SOURCE}] 已获取签署后的采购要求：${candidate.externalId}`,
      );
    }
  }

  if (AUTO_SIGN_PRIVACY && Boolean(buyoffer.needSignAgreement) && !signedContract) {
    throw new Error("采购要求需签署保密协议，自动签署后仍未解锁，稍后重试");
  }

  const materials = parseMaterials(buyoffer.purchaseItemWriteParamStr);

  const requirements: RequirementLine[] = materials.map((material, index) => ({
    lineNo: num(material.lineNum) ?? index + 1,
    name: text(material.subject) || "未命名物料",
    spec:
      text(material.modelNumber) ||
      text(material.productFeature).slice(0, 300),
    unit: text(material.unit),
    qty: num(material.purchaseAmount) ?? 0,
    remark: text(material.outerDescribeNote) || text(material.category) || null,
  }));

  const first = requirements[0];
  const receiveAddress =
    buyoffer.receiveAddress && typeof buyoffer.receiveAddress === "object"
      ? (buyoffer.receiveAddress as Record<string, unknown>)
      : null;
  const projectLocation =
    text(buyoffer.receiptAddressUnion) ||
    [text(receiveAddress?.provinceName), text(receiveAddress?.cityName), text(receiveAddress?.detail)]
      .filter(Boolean)
      .join(" ");

  const fields: ParsedFields = {
    projectLocation: projectLocation || null,
    product:
      text(buyoffer.l3CategoryNameList) ||
      text(buyoffer.category) ||
      first?.name ||
      null,
    specification: first?.spec || null,
    unit: first?.unit || null,
    quantity: first?.qty ?? null,
    batch: null,
    delivery: text(buyoffer.deliveryPeriod) || null,
    payment:
      [text(buyoffer.tradeMode), text(buyoffer.payType)]
        .filter(Boolean)
        .join("；") || null,
  };

  const fieldLabels: Array<[keyof ParsedFields, string]> = [
    ["projectLocation", "项目地点"],
    ["product", "采购品类"],
    ["specification", "规格要求"],
    ["unit", "计量单位"],
    ["quantity", "数量"],
    ["delivery", "交付时间"],
    ["payment", "付款方式"],
  ];
  const missing = fieldLabels
    .filter(([key]) => {
      const value = fields[key];
      return value === null || value === undefined || value === "";
    })
    .map(([, label]) => label);

  if (Boolean(buyoffer.needSignAgreement) && !signedContract) {
    missing.push("采购要求");
  }

  const complete = Boolean(
    fields.product && fields.unit && fields.quantity !== null && fields.delivery,
  );
  const classification: Classification = complete ? "SIMPLE" : "UNKNOWN";

  const rawTitle = text(buyoffer.subject) || candidate.title;
  const excluded = daqihuiExcludedKeywords(
    rawTitle,
    fields.product,
    ...requirements.flatMap((item) => [item.name, item.spec, item.remark]),
  );
  if (excluded.length > 0) {
    throw new ExcludedDaqihuiNoticeError(excluded);
  }
  const purchaser =
    text(buyoffer.corporationName) ||
    text(json.data.buyerProfileCompanyName) ||
    candidate.purchaser;
  const projectCode =
    text(buyoffer.id) || text(buyoffer.outSideRefId) || candidate.externalId;
  const { title, tenderCode } = splitTenderTitle(rawTitle, projectCode);
  const publishAt =
    parseShanghaiDate(text(buyoffer.gmtCreate)) || candidate.publishAt;
  const deadlineValue = num(buyoffer.gmtQuotationExpire);
  const bidDeadline =
    deadlineValue !== null
      ? new Date(deadlineValue)
      : candidate.deadline;
  fields.bidDeadline = shanghaiDateTimeString(bidDeadline);
  if (!fields.bidDeadline) missing.push("投标截止时间");
  const budgetAmount = null;

  // 已截止的标讯不下载附件、不入库
  if (bidDeadline && bidDeadline.getTime() <= Date.now()) {
    throw new ExpiredDaqihuiNoticeError(bidDeadline);
  }

  // 点击详情页「立即报名 / 立即报价」判断平台内是否可直接报价：
  // 只有进入大企汇报价单页面才算正常；指定平台报名、公司资质不匹配等情况写入 fields.specialNotes。
  const signupRestrictionNote = await detectDaqihuiSignupRestriction(
    context,
    candidate.detailUrl,
  );
  if (signupRestrictionNote) {
    fields.specialNotes = signupRestrictionNote;
  }

  const files = await downloadAttachments(
    context,
    candidate,
    materials,
    buyoffer.addedAttach,
  );
  const originalAttachmentCount = files.length;

  const quotationRequirement = text(buyoffer.quotationRequirement);
  const addedDescHtml = text(buyoffer.addedDesc);
  const addedDescText = htmlToText(addedDescHtml);
  const gatedRequirement =
    Boolean(buyoffer.needSignAgreement) && !signedContract;
  const requirementFallback = gatedRequirement
    ? "需签署保密协议后可见"
    : "—";

  if (files.length === 0 && (quotationRequirement || addedDescText || requirements.length > 0)) {
    try {
      const generated = await generateDaqihuiDetailDocx({
        title,
        externalId: candidate.externalId,
        projectCode,
        purchaser,
        publishAt: formatShanghaiDateTime(publishAt),
        bidDeadline: formatShanghaiDateTime(bidDeadline),
        projectLocation,
        sourceUrl: candidate.detailUrl,
        quotationRequirement,
        addedDesc: addedDescHtml,
        materials: requirements,
      });
      files.push(generated);
      console.log(
        `[crawler:${SOURCE}] 未找到原始附件，已生成采购要求 DOCX：${generated.name}`,
      );
    } catch (error) {
      console.warn(
        `[crawler:${SOURCE}] 生成采购要求 DOCX 失败：`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  const rawText = [
    `采购人：${purchaser ?? "—"}`,
    `商机编号：${projectCode ?? "—"}`,
    `发布时间：${formatShanghaiDateTime(publishAt) ?? "—"}`,
    `截止时间：${formatShanghaiDateTime(bidDeadline) ?? "—"}`,
    `收货地址：${projectLocation || "—"}`,
    `采购清单：`,
    ...requirements.map(
      (item) =>
        `${item.lineNo}. ${item.name}｜${item.spec || "—"}｜${item.qty}${item.unit || ""}`,
    ),
    `采购要求：${quotationRequirement || requirementFallback}`,
    `补充说明描述：`,
    addedDescText || requirementFallback,
    `交易方式：${text(buyoffer.tradeMode) || "—"}`,
    `支付方式：${text(buyoffer.payType) || "—"}`,
    `交货期：${text(buyoffer.deliveryPeriod) || "—"}`,
  ].join("\n");

  const parsed: ParsedNotice = {
    classification,
    classificationReason: complete
      ? "大企汇询价单字段完整，可直接询价"
      : "大企汇询价单信息不完整，需人工或 AI 补充",
    confidence: complete ? 0.62 : 0.35,
    model: "daqihui-scraper",
    parsedAt: new Date().toISOString(),
    fields,
    missing,
    requirements,
    notice: { status: "NEW" },
  };

  return {
    candidate,
    title,
    purchaser,
    projectCode,
    tenderCode,
    budgetAmount,
    bidDeadline,
    publishAt,
    rawText,
    files,
    hasOriginalAttachments: originalAttachmentCount > 0,
    parsed,
  };
}

async function persistNotice(
  detail: DaqihuiDetail,
): Promise<{ id: number } | null> {
  const duplicate = await findCrawlDuplicate({
    source: SOURCE,
    externalId: detail.candidate.externalId,
    sourceUrl: detail.candidate.detailUrl,
    title: detail.title,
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
        title: detail.title,
        projectCode: detail.projectCode,
        tenderCode: detail.tenderCode,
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

    // 无论是否有可解析附件，都只投递异步 AI 任务，不在爬虫进程内同步做分类/筛选。
    await enqueueAiParseJobOnce(created.id).catch((error) => {
      console.warn(`[crawler:${SOURCE}] AI 任务投递失败：`, error);
    });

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
    const config = await loadDaqihuiConfig();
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

    const allCandidates = await fetchCandidates(launched.context);
    const onlyId = process.env.DQH_ONLY_ID?.trim();
    const candidates = onlyId
      ? allCandidates.filter((item) => item.externalId === onlyId)
      : allCandidates;
    if (onlyId) {
      console.log(
        `[crawler:${SOURCE}] 调试模式仅处理指定商机 ${onlyId}：${
          candidates.length > 0 ? "已找到" : "未找到"
        }`,
      );
    }
    const maxItems = Number.isFinite(DEBUG_LIMIT)
      ? DEBUG_LIMIT
      : Number.POSITIVE_INFINITY;
    console.log(
      `[crawler:${SOURCE}] 候选公告 ${candidates.length} 条；不限制每轮总条数${
        Number.isFinite(DEBUG_LIMIT) ? `（调试上限 ${DEBUG_LIMIT} 条）` : ""
      }`,
    );
    console.log(
      `[crawler:${SOURCE}] 入库间隔：无附件 ${Math.round(
        DELAY_NO_ATTACHMENT_MS / 1000,
      )} 秒；有附件 ${Math.round(
        DELAY_ATTACHMENT_MIN_MS / 1000,
      )}~${Math.round(DELAY_ATTACHMENT_MAX_MS / 1000)} 秒随机；无法在大企汇平台完成报名 ${(
        DELAY_CANNOT_SIGNUP_MS / 1000
      ).toFixed(1)} 秒`,
    );

    const createdItems: Array<{
      noticeId: string;
      externalId: string;
      title: string;
      sourceUrl: string;
    }> = [];
    let skipped = 0;
    let skippedExpired = 0;
    let skippedExcluded = 0;
    let failures = 0;

    for (const [index, candidate] of candidates.entries()) {
      if (createdItems.length >= maxItems) {
        console.log(
          `[crawler:${SOURCE}] 已达到每轮新增上限 ${maxItems} 条，停止继续处理`,
        );
        break;
      }

      const candidateExcluded = daqihuiExcludedKeywords(candidate.title);
      if (candidateExcluded.length > 0) {
        skippedExcluded += 1;
        console.log(
          `[crawler:${SOURCE}] 跳过（${candidateExcluded.join("、")}）：${candidate.title}`,
        );
        continue;
      }

      if (candidate.deadline && candidate.deadline.getTime() <= Date.now()) {
        skippedExpired += 1;
        console.log(
          `[crawler:${SOURCE}] 跳过已截止：${candidate.title}`,
        );
        continue;
      }

      const duplicate = await findCrawlDuplicate({
        source: SOURCE,
        externalId: candidate.externalId,
        sourceUrl: candidate.detailUrl,
        title: candidate.title,
        purchaser: candidate.purchaser,
      });
      if (duplicate.duplicate) {
        skipped += 1;
        console.log(
          `[crawler:${SOURCE}] 跳过已存在：${candidate.title}（${duplicate.matchBy}）`,
        );
        continue;
      }

      let waitMs = 0;
      let waitLabel = "";
      try {
        const detail = await parseDetail(launched.context, candidate);
        const created = await persistNotice(detail);
        if (!created) {
          skipped += 1;
          continue;
        }
        createdItems.push({
          noticeId: created.id.toString(),
          externalId: candidate.externalId,
          title: detail.title,
          sourceUrl: candidate.detailUrl,
        });
        await prisma.crawlRun
          .update({
            where: { id: run.id },
            data: {
              scannedCount: index + 1,
              newCount: createdItems.length,
              itemsJson: stringifyJson(createdItems),
            },
          })
          .catch(() => undefined);
        if (detail.parsed.fields.specialNotes === DAQIHUI_CANNOT_SIGNUP_NOTE) {
          waitMs = DELAY_CANNOT_SIGNUP_MS;
          waitLabel = DAQIHUI_CANNOT_SIGNUP_NOTE;
        } else {
          waitMs = delayFor(detail.hasOriginalAttachments);
          waitLabel = detail.hasOriginalAttachments
            ? `含 ${detail.files.length} 个附件`
            : detail.files.length > 0
              ? "仅系统生成详情 DOCX"
              : "无附件";
        }
        console.log(
          `[crawler:${SOURCE}] 新增：${detail.title}（附件 ${detail.files.length} 个）`,
        );
      } catch (error) {
        if (error instanceof ExpiredDaqihuiNoticeError) {
          skippedExpired += 1;
          console.log(`[crawler:${SOURCE}] 跳过已截止：${candidate.title}`);
          continue;
        }
        if (error instanceof ExcludedDaqihuiNoticeError) {
          skippedExcluded += 1;
          console.log(
            `[crawler:${SOURCE}] 跳过（${error.keywords.join("、")}）：${candidate.title}`,
          );
          continue;
        }
        failures += 1;
        waitMs = DELAY_NO_ATTACHMENT_MS;
        waitLabel = "采集失败后";
        console.warn(
          `[crawler:${SOURCE}] 采集失败：${candidate.title}`,
          error instanceof Error ? error.message : error,
        );
      }

      const hasNext = index < candidates.length - 1;
      if (waitMs > 0 && hasNext && createdItems.length < maxItems) {
        console.log(
          `[crawler:${SOURCE}] ${waitLabel}，等待 ${(waitMs / 1000).toFixed(1)} 秒后处理下一条`,
        );
        await sleep(waitMs);
      }
    }

    const status =
      failures > 0
        ? createdItems.length > 0
          ? "PARTIAL"
          : "FAILED"
        : "SUCCESS";
    const skippedParts = [`跳过 ${skipped} 条重复`];
    if (skippedExpired > 0) skippedParts.push(`跳过 ${skippedExpired} 条已截止`);
    if (skippedExcluded > 0) {
      skippedParts.push(`跳过 ${skippedExcluded} 条劳务/租赁`);
    }
    const skippedSummary = skippedParts.join("，");
    await markRun(run.id, {
      status,
      scannedCount: candidates.length,
      newCount: createdItems.length,
      itemsJson: stringifyJson(createdItems),
      errorMessage:
        failures > 0
          ? `${failures} 条采集失败，${skippedSummary}`
          : createdItems.length === 0
            ? `没有新公告（${skippedSummary}）`
            : skippedExpired > 0 || skippedExcluded > 0
              ? skippedSummary
              : null,
    });
    console.log(
      `[crawler:${SOURCE}] 完成：新增 ${createdItems.length} 条，跳过 ${skipped} 条重复，跳过 ${skippedExpired} 条已截止，跳过 ${skippedExcluded} 条劳务/租赁，失败 ${failures} 条`,
    );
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
