/**
 * 中建云采：零费用标书自动报名。
 *
 * 规则：
 * - 列表每行有「报名」按钮；
 * - 点击后弹窗中读取「标书费用」和「保证金」；
 * - 两者都等于 0 元：勾选弹窗中的报名选项，点击底部报名/提交；
 * - 没有弹窗、金额缺失、任意一项不为 0：跳过，不报名，也不进入数据采集；
 * - 默认真实提交，可用 CRCCEP_REGISTER_DRY_RUN=1 只检查不提交。
 *
 * 页面结构可能随版本变化，因此按文字标签和常见 Element/Ant Design 组件做兜底。
 * 任何金额无法确认的情况都按“不报名”处理，避免误提交。
 */
import type { Locator, Page } from "@playwright/test";
import { envDelayMs, sleep } from "./pacing";
import {
  CRCCEP_RECENT_HOURS,
  crccepRecentCutoff,
  hasLoadedOlderThanCutoff,
  isOlderThanCutoff,
  loadMoreCrccepCards,
} from "./crccep-list";

const FEE_LABELS = ["标书费用", "标书费"];
const DEPOSIT_LABELS = ["保证金", "投标保证金"];
const REGISTER_BUTTON_PATTERN = /^(立即报名|报名)$/;
/** 每条报名处理后的间隔，可通过环境变量调整，设为 0 关闭。 */
export const REGISTER_DELAY_MS = envDelayMs("CRCCEP_REGISTER_DELAY_MS", 3000);

/** 暂时跳过包含这些关键词的标书：不报名、不采集。 */
export const CRCCEP_EXCLUDED_KEYWORDS = ["劳务", "租赁"];

export function containsExcludedKeyword(text: string): boolean {
  return CRCCEP_EXCLUDED_KEYWORDS.some((keyword) => text.includes(keyword));
}

export const CRCCEP_PARTIAL_ZERO_DEPOSIT_NOTE =
  "当前标只有部分存在0保证金的情况，需要人工确认";

export interface CrccepRegisterDetail {
  title: string;
  bidFee: number | null;
  deposit: number | null;
  /** 报名弹窗内的包件总数（多包件表格时记录） */
  packageCount?: number;
  /** 保证金为 0 的包件数 */
  zeroDepositPackageCount?: number;
  /** 部分包件为 0 保证金、部分不为 0/无法确认时的特殊情况备注 */
  specialNotes?: string;
  status:
    | "REGISTERED"
    | "DRY_RUN"
    | "SKIPPED_FEE"
    | "SKIPPED_NO_MODAL"
    | "SKIPPED_AMBIGUOUS"
    | "SKIPPED_EXCLUDED"
    | "SKIPPED_ALREADY"
    | "FAILED";
  message?: string;
}

export interface CrccepRegisterResult {
  scanned: number;
  registered: number;
  skippedNoModal: number;
  skippedFee: number;
  skippedAmbiguous: number;
  skippedExcluded: number;
  skippedAlready: number;
  failed: number;
  details: CrccepRegisterDetail[];
}

async function isVisible(locator: Locator): Promise<boolean> {
  return locator.isVisible().catch(() => false);
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, "").replace(/[:：]$/, "");
}

/** 从一段文字里提取标签后的第一个金额。 */
function parseAmount(text: string, labels: string[]): number | null {
  const normalized = text.replace(/\u00a0/g, " ");
  const compact = normalized.replace(/\s+/g, "");

  for (const label of labels) {
    const index = compact.indexOf(label);
    if (index < 0) continue;
    const after = compact.slice(index + label.length);
    const match = after.match(/(?:￥|¥|RMB)?(\d[\d,]*(?:\.\d+)?)\s*(?:元|块)?/);
    if (!match?.[1]) continue;
    const value = Number(match[1].replace(/,/g, ""));
    if (Number.isFinite(value)) return value;
  }

  return null;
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
        !/^(报名|立即报名|已报名|查看详情|进行中|快速询价|询比采购)$/u.test(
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
      !/^(报名|立即报名|已报名|进行中|快速询价|询比采购|查看详情)$/u.test(line),
  );
  return (candidate ?? lines[0] ?? "(未识别标题)").slice(0, 160);
}

async function isInsideDialog(button: Locator): Promise<boolean> {
  return (
    (await button
      .locator(
        "xpath=ancestor::*[contains(@class,'el-dialog') or contains(@class,'ant-modal') or @role='dialog'][1]",
      )
      .count()
      .catch(() => 0)) > 0
  );
}

async function waitForRegistrationDialog(page: Page): Promise<Locator | null> {
  const dialog = page
    .locator(
      ".el-dialog:visible, .ant-modal:visible, [role='dialog']:visible, .modal:visible",
    )
    .filter({ hasText: /标书费用|标书费/ })
    .first();

  try {
    await dialog.waitFor({ state: "visible", timeout: 8_000 });
    return dialog;
  } catch {
    return null;
  }
}

/** 读取弹窗中的标书费用和保证金。 */
async function readFees(
  dialog: Locator,
): Promise<{ bidFee: number | null; deposit: number | null; feeText: string; depositText: string }> {
  const raw = await dialog.evaluate(
    (root, labels) => {
      const result: { feeText: string; depositText: string } = {
        feeText: "",
        depositText: "",
      };
      const groups = [
        { key: "feeText" as const, list: labels.fee },
        { key: "depositText" as const, list: labels.deposit },
      ];
      const elements = Array.from(root.querySelectorAll<HTMLElement>("*"));

      for (const group of groups) {
        for (const element of elements) {
          if (element.children.length > 0) continue;
          const text = (element.textContent ?? "").trim();
          const normalized = text.replace(/\s+/g, "").replace(/[:：]$/, "");
          if (!group.list.some((label) => normalized === label || normalized.startsWith(label))) {
            continue;
          }

          const parts: string[] = [];
          const next = element.nextElementSibling as HTMLElement | null;
          if (next?.innerText) parts.push(next.innerText);

          const parent = element.parentElement;
          if (parent) {
            const siblings = Array.from(parent.children) as HTMLElement[];
            const index = siblings.indexOf(element);
            const after = siblings[index + 1];
            if (after?.innerText) parts.push(after.innerText);
          }

          const row = element.closest(
            "tr, li, .el-form-item, .ant-form-item, .row, .item",
          ) as HTMLElement | null;
          if (row?.innerText) parts.push(row.innerText);
          if (parent?.innerText) parts.push(parent.innerText);
          if (parts.length === 0) parts.push(text);

          result[group.key] = parts.join("\n");
          break;
        }
      }

      return result;
    },
    { fee: FEE_LABELS, deposit: DEPOSIT_LABELS },
  );

  return {
    bidFee: parseAmount(raw.feeText, FEE_LABELS),
    deposit: parseAmount(raw.depositText, DEPOSIT_LABELS),
    feeText: raw.feeText,
    depositText: raw.depositText,
  };
}

async function controlIsChecked(control: Locator): Promise<boolean> {
  const tagName = await control
    .evaluate((element) => element.tagName.toLowerCase())
    .catch(() => "");
  if (tagName === "input") {
    return control.isChecked().catch(() => false);
  }
  return control
    .evaluate((element) => {
      const classList = element.classList;
      return (
        classList.contains("is-checked") ||
        classList.contains("ant-checkbox-checked") ||
        classList.contains("ant-radio-checked") ||
        element.getAttribute("aria-checked") === "true" ||
        Boolean(element.querySelector("input[type='checkbox']:checked"))
      );
    })
    .catch(() => false);
}

function parseNumberCell(value: string): number | null {
  const compact = value.replace(/,/g, "").replace(/\s+/g, "");
  const match = compact.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const amount = Number(match[0]);
  return Number.isFinite(amount) ? amount : null;
}

interface FeeTableRow {
  row: Locator;
  fee: number | null;
  deposit: number | null;
  status: string;
  checked: boolean;
}

export interface FeeTable {
  headers: string[];
  rows: FeeTableRow[];
}

/** 读取真实「报名信息」表格：标书费用/保证金按表头定位。 */
export async function readFeeTable(dialog: Locator): Promise<FeeTable | null> {
  // Element UI 把表头和表体拆成两个 table，必须从同一个 .el-table 容器分别取。
  const tableRoots = dialog.locator(".el-table");
  const rootCount = await tableRoots.count().catch(() => 0);

  for (let rootIndex = 0; rootIndex < rootCount; rootIndex += 1) {
    const tableRoot = tableRoots.nth(rootIndex);
    const headerCells = tableRoot
      .locator(".el-table__header-wrapper thead tr, thead tr")
      .first()
      .locator("th");
    const headers = (await headerCells.allInnerTexts().catch(() => []))
      .map((item) => item.replace(/\s+/g, "").trim());
    const feeIndex = headers.findIndex((item) => item.includes("标书费用"));
    const depositIndex = headers.findIndex((item) => item.includes("保证金"));
    const statusIndex = headers.findIndex((item) => item === "状态");
    if (feeIndex < 0 || depositIndex < 0) continue;

    let rowLocators = tableRoot.locator(
      ".el-table__body-wrapper tbody tr",
    );
    if (!(await rowLocators.count().catch(() => 0))) {
      rowLocators = tableRoot.locator("tbody tr");
    }
    const rowCount = await rowLocators.count().catch(() => 0);
    const rows: FeeTableRow[] = [];

    for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
      const row = rowLocators.nth(rowIndex);
      const cells = (await row.locator("td").allInnerTexts().catch(() => []))
        .map((item) => item.replace(/\s+/g, " ").trim());
      if (cells.some((cell) => cell.includes("暂无数据"))) continue;
      const checkbox = row.locator("input[type='checkbox']").first();
      rows.push({
        row,
        fee: parseNumberCell(cells[feeIndex] ?? ""),
        deposit: parseNumberCell(cells[depositIndex] ?? ""),
        status: statusIndex >= 0 ? cells[statusIndex] ?? "" : "",
        checked: await checkbox.isChecked().catch(() => false),
      });
    }

    if (rows.length > 0) return { headers, rows };
  }

  return null;
}

/** 勾选零费用行；返回实际勾选的行数。 */
async function checkZeroFeeRows(rows: FeeTableRow[]): Promise<number> {
  let checked = 0;
  for (const item of rows) {
    if (item.checked) {
      checked += 1;
      continue;
    }
    const box = item.row.locator(".el-checkbox").first();
    if (await box.count().catch(() => 0)) {
      await box.click().catch(() => undefined);
      checked += 1;
      continue;
    }
    const input = item.row.locator("input[type='checkbox']").first();
    if (await input.count().catch(() => 0)) {
      await input.check({ force: true }).catch(() => undefined);
      checked += 1;
    }
  }
  return checked;
}

/** 勾选弹窗里的「报名」选项；无法确认时返回 false，不提交。 */
async function ensureRegistrationChecked(dialog: Locator): Promise<boolean> {
  const candidateText = dialog
    .getByText(/报名/, { exact: false })
    .filter({ hasNotText: /不报名|取消报名/ })
    .first();

  if (await candidateText.count().catch(() => 0)) {
    for (let level = 1; level <= 4; level += 1) {
      const node = candidateText.locator(`xpath=ancestor::*[${level}]`);
      if (!(await node.count().catch(() => 0))) break;
      const control = node
        .locator(
          "input[type='checkbox'], input[type='radio'], .el-checkbox, .ant-checkbox, .el-radio, .ant-radio",
        )
        .first();
      if (await control.count().catch(() => 0)) {
        if (!(await isVisible(control))) continue;
        if (await controlIsChecked(control)) return true;
        await control.click();
        return true;
      }
    }
  }

  // 兜底：弹窗内只有一个复选框时直接勾选。
  const checkboxes = dialog.locator(
    "input[type='checkbox'], .el-checkbox, .ant-checkbox",
  );
  const count = await checkboxes.count().catch(() => 0);
  if (count === 1) {
    const control = checkboxes.first();
    if (await controlIsChecked(control)) return true;
    await control.click();
    return true;
  }

  return false;
}

async function clickDialogSubmit(dialog: Locator): Promise<boolean> {
  const preferred = [
    "确认报名",
    "确认响应",
    "提交报名",
    "提交响应",
    "报名",
    "响应",
    "提交",
    "确定",
    "确认",
  ];
  const buttons = dialog.locator("button, .el-button, .ant-btn");
  const count = await buttons.count().catch(() => 0);

  for (const text of preferred) {
    for (let index = 0; index < count; index += 1) {
      const button = buttons.nth(index);
      if (!(await isVisible(button))) continue;
      const label = normalizeText(await button.innerText().catch(() => ""));
      if (label !== text) continue;
      const disabled =
        (await button.isDisabled().catch(() => false)) ||
        (await button.getAttribute("aria-disabled")) === "true" ||
        (await button.getAttribute("disabled")) !== null;
      if (disabled) continue;
      await button.click();
      return true;
    }
  }

  return false;
}

async function closeDialog(page: Page, dialog: Locator): Promise<void> {
  const cancel = dialog
    .getByRole("button", { name: /取消|关闭/ })
    .first();
  if (await cancel.count().catch(() => 0)) {
    if (await isVisible(cancel)) {
      await cancel.click().catch(() => undefined);
      await page.waitForTimeout(500);
      if (!(await isVisible(dialog))) return;
    }
  }

  const closeIcon = dialog
    .locator(".el-dialog__close, .ant-modal-close, [aria-label='Close']")
    .first();
  if (await closeIcon.count().catch(() => 0)) {
    if (await isVisible(closeIcon)) {
      await closeIcon.click().catch(() => undefined);
      await page.waitForTimeout(500);
      if (!(await isVisible(dialog))) return;
    }
  }

  await page.keyboard.press("Escape").catch(() => undefined);
  await page.waitForTimeout(500);
}

/**
 * 等待 Element UI 全屏 loading 遮罩消失。
 * 报名/刷新列表期间遮罩会盖住整个页面，阿里云网络较慢时如果立刻点下一条会被遮罩拦截。
 * 极端情况下遮罩可能残留，等待较长时间后清理残留节点，避免整轮任务被卡死。
 */
async function waitForLoadingMaskGone(
  page: Page,
  timeoutMs = 45_000,
): Promise<void> {
  const mask = page.locator(".el-loading-mask:visible").first();
  try {
    await mask.waitFor({ state: "hidden", timeout: timeoutMs });
  } catch {
    // 遮罩长时间不消失：如果确实已无加载动作，移除残留遮罩防止后续点击被永久拦截
    const stillVisible = await mask.isVisible().catch(() => false);
    if (stillVisible) {
      console.warn(
        "[crawler:crccep] 全屏 loading 遮罩超过等待时间仍未消失，尝试清理残留遮罩",
      );
      await page
        .locator(".el-loading-mask")
        .evaluateAll((nodes) => {
          for (const node of nodes) node.remove();
        })
        .catch(() => undefined);
    }
  }
  await page.waitForTimeout(150);
}

/** 点击前清理提示框与 loading 遮罩；被遮罩拦截时重试。 */
async function clickRegistrationButton(
  page: Page,
  button: Locator,
): Promise<void> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await waitForLoadingMaskGone(page);
    await dismissMessageBoxes(page);
    try {
      await button.click({ timeout: 10_000 });
      return;
    } catch (error) {
      lastError = error;
      await page.waitForTimeout(500);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("点击报名按钮失败");
}

/**
 * 关闭遗留的 Element UI 提示框（如「您已报名成功，是否确认进入项目详情页？」）。
 * 优先点「取消」/关闭，避免被带入详情页或继续遮挡列表操作。
 */
async function dismissMessageBoxes(page: Page): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    const box = page.locator(".el-message-box__wrapper:visible").first();
    if (!(await box.count().catch(() => 0))) return;
    const cancel = box
      .locator("button")
      .filter({ hasText: /^(取消|关闭|我知道了|好的)$/ })
      .first();
    const confirm = box
      .locator("button")
      .filter({ hasText: /^(确定|确认)$/ })
      .first();
    if (await cancel.count().catch(() => 0)) {
      await cancel.click({ timeout: 5_000 }).catch(() => undefined);
    } else if (await confirm.count().catch(() => 0)) {
      await confirm.click({ timeout: 5_000 }).catch(() => undefined);
    } else {
      await page.keyboard.press("Escape").catch(() => undefined);
    }
    await box.waitFor({ state: "hidden", timeout: 3_000 }).catch(() => undefined);
  }
}

async function waitForRegistrationResult(
  page: Page,
  dialog: Locator,
): Promise<boolean> {
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(300);
    if (!(await isVisible(dialog))) return true;
    const body = await page.locator("body").innerText().catch(() => "");
    if (/报名成功|响应成功|提交成功|操作成功/.test(body)) return true;
  }
  return false;
}

/**
 * 逐个处理列表中的「报名」按钮。
 * 只有弹窗存在且标书费用、保证金都为 0 时才提交报名。
 */
export async function registerZeroFeeTenders(
  page: Page,
  options: {
    dryRun?: boolean;
    limit?: number;
    maxRegistrations?: number;
    /** 跨批次共享：已处理过的标题本轮不再重复点击/等待 */
    skipTitles?: Set<string>;
  } = {},
): Promise<CrccepRegisterResult> {
  const dryRun =
    options.dryRun ?? process.env.CRCCEP_REGISTER_DRY_RUN === "1";
  const targetKeyword = (process.env.CRCCEP_REGISTER_TARGET ?? "").replace(/\s+/g, "");
  const envLimit = Number(process.env.CRCCEP_REGISTER_LIMIT ?? "");
  const limit =
    options.limit ?? (Number.isFinite(envLimit) && envLimit > 0 ? envLimit : Infinity);
  const maxRegistrationsRaw =
    options.maxRegistrations ?? Number.POSITIVE_INFINITY;
  const maxRegistrations =
    maxRegistrationsRaw === Number.POSITIVE_INFINITY
      ? Number.POSITIVE_INFINITY
      : Math.max(0, Math.trunc(Number(maxRegistrationsRaw)));
  const result: CrccepRegisterResult = {
    scanned: 0,
    registered: 0,
    skippedNoModal: 0,
    skippedFee: 0,
    skippedAmbiguous: 0,
    skippedExcluded: 0,
    skippedAlready: 0,
    failed: 0,
    details: [],
  };
  const processed = new Set<string>();
  const skipTitles = options.skipTitles;
  const maxRounds = 5_000;
  const cutoff = crccepRecentCutoff();
  console.log(
    `[crawler:crccep] 报名仅扫描最近 ${CRCCEP_RECENT_HOURS} 小时（发布时间 >= ${cutoff.toISOString()}）`,
  );

  for (let round = 0; round < maxRounds; round += 1) {
    if (result.scanned >= limit) break;
    if (result.registered >= maxRegistrations) {
      console.log(
        `[crawler:crccep] 本轮报名已达上限 ${maxRegistrations} 条，停止继续扫描`,
      );
      break;
    }
    if (round > 0 && REGISTER_DELAY_MS > 0) {
      await sleep(REGISTER_DELAY_MS);
    }
    await waitForLoadingMaskGone(page);
    await dismissMessageBoxes(page);
    const buttons = page.getByText(REGISTER_BUTTON_PATTERN);
    const count = await buttons.count().catch(() => 0);
    let target: { button: Locator; row: Locator; title: string } | null = null;

    for (let index = 0; index < count; index += 1) {
      const button = buttons.nth(index);
      if (!(await isVisible(button))) continue;
      if (
        await button
          .getAttribute("data-crccep-reg-processed")
          .then((value) => value === "1")
          .catch(() => false)
      ) {
        continue;
      }
      if (await isInsideDialog(button)) continue;
      const row = await findRowRoot(button);
      const title = await rowTitle(row);
      if (processed.has(title)) continue;
      if (skipTitles?.has(title)) {
        processed.add(title);
        continue;
      }
      if (targetKeyword && !title.replace(/\s+/g, "").includes(targetKeyword)) {
        processed.add(title);
        skipTitles?.add(title);
        continue;
      }
      const rowTextForTime = await row.innerText().catch(() => "");
      if (isOlderThanCutoff(rowTextForTime, cutoff)) {
        processed.add(title);
        skipTitles?.add(title);
        continue;
      }
      target = { button, row, title };
      break;
    }

    if (!target) {
      if (await hasLoadedOlderThanCutoff(page, cutoff)) break;
      if (await loadMoreCrccepCards(page)) continue;
      break;
    }
    processed.add(target.title);
    skipTitles?.add(target.title);
    await target.button
      .evaluate((element) => element.setAttribute("data-crccep-reg-processed", "1"))
      .catch(() => undefined);
    result.scanned += 1;

    const rowText = await target.row.innerText().catch(() => "");

    if (containsExcludedKeyword(rowText)) {
      result.skippedExcluded += 1;
      result.details.push({
        title: target.title,
        bidFee: null,
        deposit: null,
        status: "SKIPPED_EXCLUDED",
        message: `包含排除关键词：${CRCCEP_EXCLUDED_KEYWORDS.filter((keyword) => rowText.includes(keyword)).join("、")}`,
      });
      console.log(
        `[crawler:crccep] 跳过（包含排除关键词）：${target.title}`,
      );
      continue;
    }

    if (/已报名|报名成功/.test(rowText)) {
      result.skippedAlready += 1;
      result.details.push({
        title: target.title,
        bidFee: null,
        deposit: null,
        status: "SKIPPED_ALREADY",
      });
      continue;
    }

    try {
      await target.row.hover().catch(() => undefined);
      await page.waitForTimeout(120);
      await clickRegistrationButton(page, target.button);
    } catch (error) {
      result.failed += 1;
      result.details.push({
        title: target.title,
        bidFee: null,
        deposit: null,
        status: "FAILED",
        message: `点击报名按钮失败：${
          error instanceof Error ? error.message.slice(0, 120) : "未知错误"
        }`,
      });
      console.log(
        `[crawler:crccep] 点击报名按钮失败，跳过：${target.title}`,
        error instanceof Error ? error.message.split("\n")[0] : error,
      );
      continue;
    }
    const dialog = await waitForRegistrationDialog(page);

    if (!dialog) {
      result.skippedNoModal += 1;
      result.details.push({
        title: target.title,
        bidFee: null,
        deposit: null,
        status: "SKIPPED_NO_MODAL",
        message: "点击报名后没有出现费用弹窗",
      });
      console.log(`[crawler:crccep] 跳过（无弹窗）：${target.title}`);
      continue;
    }

    const feeTable = await readFeeTable(dialog);
    if (feeTable) {
      const rows = feeTable.rows;
      const unknownRows = rows.filter(
        (item) => item.fee === null || item.deposit === null,
      );
      const blockedRows = rows.filter((item) =>
        /已报名|已响应|已投标|已中标/.test(item.status),
      );
      const zeroRows = rows.filter(
        (item) =>
          item.fee === 0 &&
          item.deposit === 0 &&
          !/已报名|已响应|已投标|已中标/.test(item.status),
      );
      const sample = rows.find(
        (item) => item.fee !== null || item.deposit !== null,
      );

      console.log(
        `[crawler:crccep] 报名弹窗 ${rows.length} 个包件，零费用 ${zeroRows.length} 个`,
      );

      if (zeroRows.length === 0) {
        if (unknownRows.length > 0) {
          result.skippedAmbiguous += 1;
          result.details.push({
            title: target.title,
            bidFee: sample?.fee ?? null,
            deposit: sample?.deposit ?? null,
            status: "SKIPPED_AMBIGUOUS",
            message: "部分包件费用无法确认",
          });
          console.log(
            `[crawler:crccep] 跳过（包件费用无法确认）：${target.title}`,
          );
        } else if (blockedRows.length === rows.length) {
          result.skippedAlready += 1;
          result.details.push({
            title: target.title,
            bidFee: sample?.fee ?? null,
            deposit: sample?.deposit ?? null,
            status: "SKIPPED_ALREADY",
          });
          console.log(`[crawler:crccep] 跳过（包件已报名/已响应）：${target.title}`);
        } else {
          result.skippedFee += 1;
          result.details.push({
            title: target.title,
            bidFee: sample?.fee ?? null,
            deposit: sample?.deposit ?? null,
            status: "SKIPPED_FEE",
          });
          console.log(
            `[crawler:crccep] 跳过（非零费用）：${target.title} 标书=${sample?.fee ?? "?"} 保证金=${sample?.deposit ?? "?"}`,
          );
        }
        await closeDialog(page, dialog);
        continue;
      }

      if (dryRun) {
        result.details.push({
          title: target.title,
          bidFee: 0,
          deposit: 0,
          status: "DRY_RUN",
        });
        console.log(
          `[crawler:crccep] DRY RUN：${target.title} 有 ${zeroRows.length} 个零费用包件，未提交`,
        );
        await closeDialog(page, dialog);
        continue;
      }

      const checkedCount = await checkZeroFeeRows(zeroRows);
      if (checkedCount === 0) {
        result.skippedAmbiguous += 1;
        result.details.push({
          title: target.title,
          bidFee: 0,
          deposit: 0,
          status: "SKIPPED_AMBIGUOUS",
          message: "零费用包件无法勾选",
        });
        console.log(`[crawler:crccep] 跳过（零费用包件无法勾选）：${target.title}`);
        await closeDialog(page, dialog);
        continue;
      }

      await page.waitForTimeout(300);
      const submitted = await clickDialogSubmit(dialog);
      if (!submitted) {
        result.failed += 1;
        result.details.push({
          title: target.title,
          bidFee: 0,
          deposit: 0,
          status: "FAILED",
          message: "找不到报名/响应提交按钮",
        });
        console.log(
          `[crawler:crccep] 失败（找不到提交按钮）：${target.title}`,
        );
        await closeDialog(page, dialog);
        continue;
      }

      const success = await waitForRegistrationResult(page, dialog);
      await page.waitForTimeout(150);
      await dismissMessageBoxes(page);
      await waitForLoadingMaskGone(page);
      if (success) {
        const zeroDepositPackageCount = rows.filter(
          (item) => item.deposit === 0,
        ).length;
        const partialZeroDeposit =
          zeroDepositPackageCount > 0 &&
          zeroDepositPackageCount < rows.length;
        const partialNote = partialZeroDeposit
          ? CRCCEP_PARTIAL_ZERO_DEPOSIT_NOTE
          : undefined;
        result.registered += 1;
        result.details.push({
          title: target.title,
          bidFee: 0,
          deposit: 0,
          packageCount: rows.length,
          zeroDepositPackageCount,
          ...(partialNote ? { specialNotes: partialNote } : {}),
          status: "REGISTERED",
        });
        console.log(
          `[crawler:crccep] 报名成功：${target.title}（${checkedCount} 个零费用包件）`,
        );
        if (partialNote) {
          console.log(
            `[crawler:crccep] 特殊情况记录：${target.title} -> ${partialNote}`,
          );
        }
      } else {
        result.failed += 1;
        result.details.push({
          title: target.title,
          bidFee: 0,
          deposit: 0,
          status: "FAILED",
          message: "提交后未确认成功",
        });
        console.log(`[crawler:crccep] 报名结果未确认：${target.title}`);
        await closeDialog(page, dialog);
      }
      continue;
    }

    const fees = await readFees(dialog);
    if (fees.bidFee === null || fees.deposit === null) {
      result.skippedAmbiguous += 1;
      result.details.push({
        title: target.title,
        bidFee: fees.bidFee,
        deposit: fees.deposit,
        status: "SKIPPED_AMBIGUOUS",
        message: "无法确认标书费用或保证金",
      });
      console.log(
        `[crawler:crccep] 跳过（费用无法确认）：${target.title} 标书=${fees.bidFee ?? "?"} 保证金=${fees.deposit ?? "?"}`,
      );
      await closeDialog(page, dialog);
      continue;
    }

    if (fees.bidFee !== 0 || fees.deposit !== 0) {
      result.skippedFee += 1;
      result.details.push({
        title: target.title,
        bidFee: fees.bidFee,
        deposit: fees.deposit,
        status: "SKIPPED_FEE",
      });
      console.log(
        `[crawler:crccep] 跳过（非零费用）：${target.title} 标书=${fees.bidFee} 保证金=${fees.deposit}`,
      );
      await closeDialog(page, dialog);
      continue;
    }

    if (dryRun) {
      result.details.push({
        title: target.title,
        bidFee: fees.bidFee,
        deposit: fees.deposit,
        status: "DRY_RUN",
      });
      console.log(
        `[crawler:crccep] DRY RUN：${target.title} 标书=0 保证金=0，未提交`,
      );
      await closeDialog(page, dialog);
      continue;
    }

    const checked = await ensureRegistrationChecked(dialog);
    if (!checked) {
      result.skippedAmbiguous += 1;
      result.details.push({
        title: target.title,
        bidFee: fees.bidFee,
        deposit: fees.deposit,
        status: "SKIPPED_AMBIGUOUS",
        message: "找不到报名勾选项",
      });
      console.log(`[crawler:crccep] 跳过（找不到报名勾选项）：${target.title}`);
      await closeDialog(page, dialog);
      continue;
    }

    const submitted = await clickDialogSubmit(dialog);
    if (!submitted) {
      result.failed += 1;
      result.details.push({
        title: target.title,
        bidFee: fees.bidFee,
        deposit: fees.deposit,
        status: "FAILED",
        message: "找不到报名提交按钮",
      });
      console.log(`[crawler:crccep] 失败（找不到提交按钮）：${target.title}`);
      await closeDialog(page, dialog);
      continue;
    }

    const success = await waitForRegistrationResult(page, dialog);
    if (success) {
      result.registered += 1;
      result.details.push({
        title: target.title,
        bidFee: fees.bidFee,
        deposit: fees.deposit,
        status: "REGISTERED",
      });
      console.log(`[crawler:crccep] 报名成功：${target.title}`);
    } else {
      result.failed += 1;
      result.details.push({
        title: target.title,
        bidFee: fees.bidFee,
        deposit: fees.deposit,
        status: "FAILED",
        message: "提交后未确认成功",
      });
      console.log(`[crawler:crccep] 报名结果未确认：${target.title}`);
      await closeDialog(page, dialog);
    }
  }

  console.log(
    `[crawler:crccep] 报名扫描 ${result.scanned} 条：成功 ${result.registered}，` +
      `非零费用 ${result.skippedFee}，无弹窗 ${result.skippedNoModal}，` +
      `无法确认 ${result.skippedAmbiguous}，排除 ${result.skippedExcluded}，` +
      `已报名 ${result.skippedAlready}，失败 ${result.failed}`,
  );

  return result;
}
