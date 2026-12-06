import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";

const BASE = "http://localhost:3100";
const OUT = resolve(process.cwd(), "client-docs", "screenshots");
await mkdir(OUT, { recursive: true });

const browser = await chromium.launch();

async function newPage() {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1.5,
  });
  return { context, page: await context.newPage() };
}

async function login(page, username, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle", timeout: 30_000 });
  await page.fill('input[autocomplete="username"]', username);
  await page.fill('input[autocomplete="current-password"]', password);
  await Promise.all([
    page.waitForURL(`${BASE}/`, { timeout: 30_000 }),
    page.getByRole("button", { name: "登录", exact: true }).click(),
  ]);
  await page.waitForTimeout(1200);
}

async function shot(page, name, wait = 1500) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(wait);
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.screenshot({ path: resolve(OUT, `${name}.png`), fullPage: false });
  console.log("captured", name, page.url());
}

async function capture(page, path, name, wait = 1500) {
  try {
    await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 30_000 });
    await shot(page, name, wait);
  } catch (error) {
    console.error("failed", name, error instanceof Error ? error.message : error);
  }
}

// 01 登录页
{
  const { context, page } = await newPage();
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle", timeout: 30_000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: resolve(OUT, "01-login.png"), fullPage: false });
  console.log("captured 01-login", page.url());
  await context.close();
}

// 02-13 业务员视角
{
  const { context, page } = await newPage();
  await login(page, "demo", "demo123");

  await capture(page, "/", "02-workbench");
  await capture(page, "/notices", "03-notices");
  await capture(page, "/notices/1", "04-notice-detail", 2500);
  await capture(page, "/opportunities/1", "05-opportunity");
  await capture(page, "/opportunities/1/match", "06-supplier-match", 4000);
  await capture(page, "/opportunities/1/quotes", "07-quotes", 2500);
  await capture(page, "/opportunities/1/cost", "08-cost", 6000);
  await capture(page, "/opportunities/1/documents", "09-documents", 2500);
  await capture(page, "/suppliers", "10-suppliers");
  await capture(page, "/opportunities", "11-active-bids");
  await capture(page, "/history", "12-history");
  await capture(page, "/logs", "13-logs");

  await context.close();
}

// 14 审批中心
{
  const { context, page } = await newPage();
  await login(page, "bidlead", "demo123");
  await capture(page, "/approvals", "14-approvals", 2500);
  await context.close();
}

// 15-22 管理视角
{
  const { context, page } = await newPage();
  await login(page, "manager", "demo123");

  await capture(page, "/users", "15-users");
  await capture(page, "/crawl-runs", "16-crawl-runs");
  await capture(page, "/skills", "17-skills");
  await capture(page, "/skills/notice-classify", "18-skill-notice-classify");
  await capture(page, "/skills/supplier-match", "19-skill-supplier-match");
  await capture(page, "/skills/inquiry-checklist", "20-skill-inquiry-checklist");
  await capture(page, "/skills/quote-advice", "21-skill-quote-advice");
  await capture(page, "/skills/document-generate", "22-skill-document-generate");

  await context.close();
}

await browser.close();
console.log("screenshots saved to", OUT);
