/**
 * 大企汇详情页「立即报名 / 立即报价」状态检测：
 * - 只有点击「立即报价」后直接进入大企汇报价单页面（qcs.daqihui.com）才算平台内可直接报价；
 * - 点击「立即报名」或「立即报价」后出现弹窗：
 *   - 「报名意向已提交，还需前往指定平台完成报价」等：无法在大企汇平台完成报名；
 *   - 「您的能力未满足采购方要求 / 供货区域不匹配」等：公司资质不匹配；
 *   - 其他阻止直接报价的弹窗：无法在大企汇平台完成报名；
 * - 对应情况写入 parsedJson.fields.specialNotes，标讯仍然正常采集。
 */
import type { BrowserContext, Locator, Page } from "playwright";

export const DAQIHUI_CANNOT_SIGNUP_NOTE = "无法在大企汇平台完成报名";
export const DAQIHUI_QUALIFICATION_MISMATCH_NOTE = "公司资质不匹配";

const ACTION_BUTTON_PATTERN = /^(立即报名|立即报价)$/;
const DIRECT_QUOTE_URL_PATTERN = /qcs\.daqihui\.com|crm_quotation_order_form/i;
const SPECIAL_MODAL_PATTERN =
  /报名意向已提交|还需前往指定平台完成报价|前往指定平台完成报名|不支持在本平台报价/;
const QUALIFICATION_MODAL_PATTERN =
  /能力未满足采购方要求|资质[^。；\n]{0,30}(?:不匹配|不符|不满足|不符合)|供货区域[^。；\n]{0,30}不匹配|未满足采购方要求|企业资质[^。；\n]{0,20}(?:不符|不匹配|不满足)|去完善/;
const REGISTRATION_FORM_PATTERN = /联系人|联系电话|手机号|手机号码|报名信息|请输入姓名/;

function compact(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

async function visibleModalText(page: Page): Promise<string> {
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

function classifyModalText(text: string): string | null {
  if (!text) return null;
  if (SPECIAL_MODAL_PATTERN.test(text)) {
    return DAQIHUI_CANNOT_SIGNUP_NOTE;
  }
  if (QUALIFICATION_MODAL_PATTERN.test(text)) {
    return DAQIHUI_QUALIFICATION_MISMATCH_NOTE;
  }
  if (REGISTRATION_FORM_PATTERN.test(text)) {
    return DAQIHUI_CANNOT_SIGNUP_NOTE;
  }
  return null;
}

async function findMainActionButton(page: Page): Promise<Locator | null> {
  const buttons = page
    .locator("button, a, [role='button']")
    .filter({ hasText: ACTION_BUTTON_PATTERN });
  const count = Math.min(await buttons.count().catch(() => 0), 30);
  for (let i = 0; i < count; i += 1) {
    const candidate = buttons.nth(i);
    if (!(await candidate.isVisible().catch(() => false))) continue;
    const box = await candidate.boundingBox().catch(() => null);
    // 只点击详情页头部主按钮，避免误点“相似商机”里的按钮
    if (box && box.y < 700) return candidate;
  }
  return null;
}

/** 检测详情页是否无法在大企汇直接报价，并返回需要写入特殊情况的备注。 */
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

    // 部分商机再次进入详情页会直接弹出提示
    const initialModalText = await visibleModalText(page);
    const initialNote = classifyModalText(initialModalText);
    if (initialNote) {
      console.log(`[crawler:daqihui] 特殊情况记录：${initialNote}（${detailUrl}）`);
      return initialNote;
    }

    let button = await findMainActionButton(page);
    if (!button) {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await page.waitForTimeout(500);
        if (DIRECT_QUOTE_URL_PATTERN.test(page.url())) return null;
        button = await findMainActionButton(page);
        if (button) break;
        const modalText = await visibleModalText(page);
        const note = classifyModalText(modalText);
        if (note) {
          console.log(`[crawler:daqihui] 特殊情况记录：${note}（${detailUrl}）`);
          return note;
        }
      }
    }

    if (!button) {
      const body = compact(await page.locator("body").innerText().catch(() => ""));
      const note = classifyModalText(body);
      if (note) {
        console.log(`[crawler:daqihui] 特殊情况记录：${note}（${detailUrl}）`);
        return note;
      }
      return null;
    }

    const actionText = compact(await button.innerText().catch(() => ""));
    await button.click({ timeout: 10_000 }).catch(() => undefined);

    // 点击后等待：直接跳转报价单页面 = 平台内可直接报价；弹窗 = 其他异常情况
    for (let attempt = 0; attempt < 14; attempt += 1) {
      await page.waitForTimeout(500);
      if (DIRECT_QUOTE_URL_PATTERN.test(page.url())) {
        console.log(`[crawler:daqihui] 平台内可直接报价（${actionText}）：${detailUrl}`);
        return null;
      }
      const modalText = await visibleModalText(page);
      const note = classifyModalText(modalText);
      if (note) {
        console.log(
          `[crawler:daqihui] 特殊情况记录：${note}（${actionText}，${detailUrl}）`,
        );
        return note;
      }
    }

    if (DIRECT_QUOTE_URL_PATTERN.test(page.url())) return null;
    const body = compact(await page.locator("body").innerText().catch(() => ""));
    const fallbackNote = classifyModalText(body);
    if (fallbackNote) {
      console.log(`[crawler:daqihui] 特殊情况记录：${fallbackNote}（${detailUrl}）`);
      return fallbackNote;
    }
    return null;
  } catch (error) {
    console.warn(
      "[crawler:daqihui] 检测报名/报价状态失败，按正常处理：",
      error instanceof Error ? error.message.split("\n")[0] : error,
    );
    return null;
  } finally {
    await page.close().catch(() => undefined);
  }
}
