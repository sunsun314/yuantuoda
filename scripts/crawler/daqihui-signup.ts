/**
 * 大企汇「立即报名」状态检测：
 * - 点击立即报名后弹出「报名意向已提交，还需前往指定平台完成报价」：
 *   说明该商机无法在大企汇平台完成报名，但仍可采集，特殊情况记录备注；
 * - 弹出填写联系人和联系电话的正常报名弹窗：视为正常，不填写表单。
 */
import type { BrowserContext } from "playwright";

export const DAQIHUI_CANNOT_SIGNUP_NOTE = "无法在大企汇平台完成报名";

const SPECIAL_MODAL_PATTERN =
  /报名意向已提交|还需前往指定平台完成报价|前往指定平台完成报名|不支持在本平台报价/;
const NORMAL_SIGNUP_PATTERN = /联系人|联系电话|手机号|手机号码|请输入姓名|报名信息/;

function compact(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

async function visibleModalText(page: import("playwright").Page): Promise<string> {
  const modals = page.locator(
    ".ant-modal-content, .ant-drawer-content, [role='dialog']",
  );
  const count = Math.min(await modals.count().catch(() => 0), 10);
  const texts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const modal = modals.nth(i);
    if (!(await modal.isVisible().catch(() => false))) continue;
    const text = await modal.innerText().catch(() => "");
    if (text.trim()) texts.push(text);
  }
  return compact(texts.join(" "));
}

/** 检测详情页点击「立即报名」后是否属于无法在大企汇完成报名的特殊情况。 */
export async function detectDaqihuiSignupRestriction(
  context: BrowserContext,
  detailUrl: string,
): Promise<string | null> {
  const page = await context.newPage();
  try {
    await page.goto(detailUrl, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForTimeout(3_000);

    // 有些商机点击后再次进入详情页会直接弹出报价提示，先检查已有弹窗
    const initialModalText = await visibleModalText(page);
    if (SPECIAL_MODAL_PATTERN.test(initialModalText)) {
      console.log(`[crawler:daqihui] 检测到无法在大企汇平台完成报名：${detailUrl}`);
      return DAQIHUI_CANNOT_SIGNUP_NOTE;
    }
    if (NORMAL_SIGNUP_PATTERN.test(initialModalText)) {
      return null;
    }

    const findMainSignupButton = async (): Promise<import("playwright").Locator | null> => {
      const buttons = page
        .locator("button, a, [role='button']")
        .filter({ hasText: /^立即报名$/ });
      const count = Math.min(await buttons.count().catch(() => 0), 30);
      for (let i = 0; i < count; i += 1) {
        const candidate = buttons.nth(i);
        if (!(await candidate.isVisible().catch(() => false))) continue;
        const box = await candidate.boundingBox().catch(() => null);
        // 只点击详情页头部的「立即报名」，避免误点相似商机列表里的按钮
        if (box && box.y < 700) return candidate;
      }
      return null;
    };

    let button = await findMainSignupButton();
    if (!button) {
      // 页面内容可能仍在加载，短暂等待按钮出现
      for (let attempt = 0; attempt < 8; attempt += 1) {
        await page.waitForTimeout(500);
        button = await findMainSignupButton();
        if (button) break;
        const modalText = await visibleModalText(page);
        if (SPECIAL_MODAL_PATTERN.test(modalText)) {
          console.log(`[crawler:daqihui] 检测到无法在大企汇平台完成报名：${detailUrl}`);
          return DAQIHUI_CANNOT_SIGNUP_NOTE;
        }
        if (NORMAL_SIGNUP_PATTERN.test(modalText)) return null;
      }
    }
    if (!button) {
      const body = compact(
        await page.locator("body").innerText().catch(() => ""),
      );
      if (/报名意向已提交|还需前往指定平台完成报价/.test(body)) {
        console.log(`[crawler:daqihui] 检测到无法在大企汇平台完成报名：${detailUrl}`);
        return DAQIHUI_CANNOT_SIGNUP_NOTE;
      }
      return null;
    }
    await button.click({ timeout: 10_000 }).catch(() => undefined);

    // 点击后等待弹窗出现（正常报名弹窗或指定平台报价提示）
    let modalText = "";
    for (let attempt = 0; attempt < 16; attempt += 1) {
      await page.waitForTimeout(500);
      modalText = await visibleModalText(page);
      if (SPECIAL_MODAL_PATTERN.test(modalText)) {
        console.log(`[crawler:daqihui] 检测到无法在大企汇平台完成报名：${detailUrl}`);
        return DAQIHUI_CANNOT_SIGNUP_NOTE;
      }
      if (NORMAL_SIGNUP_PATTERN.test(modalText)) {
        return null;
      }
    }

    // 个别页面弹窗类名不一致时，再从页面可见文本兜底判断
    const body = compact(
      await page.locator("body").innerText().catch(() => ""),
    );
    if (/报名意向已提交，还需前往指定平台完成报价/.test(body)) {
      console.log(`[crawler:daqihui] 检测到无法在大企汇平台完成报名：${detailUrl}`);
      return DAQIHUI_CANNOT_SIGNUP_NOTE;
    }
    return null;
  } catch (error) {
    console.warn(
      "[crawler:daqihui] 检测报名弹窗失败，按正常处理：",
      error instanceof Error ? error.message.split("\n")[0] : error,
    );
    return null;
  } finally {
    await page.close().catch(() => undefined);
  }
}
