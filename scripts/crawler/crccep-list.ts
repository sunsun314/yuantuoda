/**
 * 铁建云链列表滚动加载与最近时间窗口过滤。
 *
 * 页面列表按「发布时间」倒序排列，默认每批 20 条；
 * 列表容器 `.bid-list-content` 使用 Element UI 的 v-infinite-scroll，
 * 需要真实滚轮滚动到底部才会加载下一批。
 */
import type { Page } from "@playwright/test";

import { parsePublishedAtFromText } from "../../lib/crawl-publish-time";

export const CRCCEP_CARD_SELECTOR = ".bid-list-data-card-item";

/** 默认只扫描最近 48 小时；可用 CRCCEP_RECENT_HOURS 覆盖。 */
export const CRCCEP_RECENT_HOURS = (() => {
  const value = Number(process.env.CRCCEP_RECENT_HOURS ?? "48");
  return Number.isFinite(value) && value > 0 ? value : 48;
})();

export function crccepRecentCutoff(now = new Date()): Date {
  return new Date(now.getTime() - CRCCEP_RECENT_HOURS * 60 * 60 * 1000);
}

/** 解析列表卡片「发布时间」；解析不到时返回 null。 */
export function parseCardPublishAt(text: string): Date | null {
  return parsePublishedAtFromText(text);
}

/** 有明确发布时间且早于截止时间时返回 true；解析不到时间不跳过，避免漏采。 */
export function isOlderThanCutoff(text: string, cutoff: Date): boolean {
  const publishAt = parseCardPublishAt(text);
  return publishAt !== null && publishAt.getTime() < cutoff.getTime();
}

/** 页面按发布时间倒序；最后一张已加载卡片早于截止时间即可停止继续滚动。 */
export async function hasLoadedOlderThanCutoff(
  page: Page,
  cutoff: Date,
): Promise<boolean> {
  const cards = page.locator(CRCCEP_CARD_SELECTOR);
  const count = await cards.count().catch(() => 0);
  if (count === 0) return false;
  for (let index = count - 1; index >= Math.max(0, count - 8); index -= 1) {
    const text = await cards.nth(index).innerText().catch(() => "");
    const publishAt = parseCardPublishAt(text);
    if (publishAt) return publishAt.getTime() < cutoff.getTime();
  }
  return false;
}

/**
 * 触发列表无限滚动加载下一批。
 * 返回是否真的新增了卡片；连续多次仍未增长视为已到列表末尾。
 */
export async function loadMoreCrccepCards(
  page: Page,
  options: { timeoutMs?: number; attempts?: number } = {},
): Promise<boolean> {
  const cards = page.locator(CRCCEP_CARD_SELECTOR);
  const before = await cards.count().catch(() => 0);
  const container = page.locator(".bid-list-content").first();
  if (!(await container.count().catch(() => 0))) return false;

  const timeoutMs = options.timeoutMs ?? 6_000;
  const attempts = options.attempts ?? 3;
  await container.scrollIntoViewIfNeeded().catch(() => undefined);
  await container.hover().catch(() => undefined);

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // 先把容器滚到底，再用真实滚轮事件触发 v-infinite-scroll。
    await container
      .evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      })
      .catch(() => undefined);
    await page.mouse.wheel(0, 3000).catch(() => undefined);

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await page.waitForTimeout(250);
      const nowCount = await cards.count().catch(() => 0);
      if (nowCount > before) {
        console.log(
          `[crawler:crccep] 滚动加载列表：${before} → ${nowCount} 条`,
        );
        return true;
      }
    }
  }
  return false;
}
