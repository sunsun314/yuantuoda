/**
 * 中建云采登录后列表筛选。
 *
 * 目标筛选：
 * 1. 状态：进行中
 * 2. 采购方式：快速询价 / 询比采购（页面单选，分两轮执行）
 * 3. 仅显示可报名
 *
 * 页面结构可能随前端版本变化，因此这里按“文字标签 + 常见 Element/Ant Design
 * 组件结构”做多级兜底。若某项找不到，会抛出明确错误并保留调试截图。
 */
import type { Locator, Page } from "@playwright/test";

export const CRCCEP_FILTERS = {
  status: "进行中",
  methodLabel: "采购方式",
  methods: ["快速询价", "询比采购"],
  onlyRegisterable: "仅显示可报名",
  searchButtons: ["搜索", "查询"],
} as const;

async function isVisible(locator: Locator): Promise<boolean> {
  return locator.isVisible().catch(() => false);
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
        classList.contains("ant-switch-checked") ||
        element.getAttribute("aria-checked") === "true" ||
        Boolean(element.querySelector("input[type='checkbox']:checked"))
      );
    })
    .catch(() => false);
}

/** 在 scope 内点击第一个可见的精确/模糊文字。 */
async function clickVisibleText(
  scope: Page | Locator,
  text: string,
  exact = true,
): Promise<boolean> {
  const candidates = scope.getByText(text, { exact });
  const count = await candidates.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const item = candidates.nth(index);
    if (await isVisible(item)) {
      await item.click({ timeout: 5_000 }).catch(() => undefined);
      return true;
    }
  }
  return false;
}

/** 找到同时包含「采购方式」和「仅显示可报名的」的筛选容器。 */
async function findFilterRoot(page: Page): Promise<Locator | null> {
  const label = page.getByText(CRCCEP_FILTERS.methodLabel, { exact: true }).first();
  if (!(await label.count().catch(() => 0))) return null;

  for (let level = 1; level <= 8; level += 1) {
    const node = label.locator(`xpath=ancestor::*[${level}]`);
    if (!(await node.count().catch(() => 0))) break;
    const hasCheckbox = await node
      .getByText(CRCCEP_FILTERS.onlyRegisterable, { exact: false })
      .count()
      .catch(() => 0);
    if (hasCheckbox) return node;
  }

  return label.locator("xpath=ancestor::*[1]");
}

async function applyStatusFilter(
  page: Page,
  root: Locator | null,
): Promise<void> {
  const scope = root ?? page;

  const statusTab = page.getByRole("tab", { name: new RegExp(CRCCEP_FILTERS.status) }).first();
  if (await statusTab.count().catch(() => 0)) {
    if (await isVisible(statusTab)) {
      await statusTab.click().catch(() => undefined);
      return;
    }
  }

  const tabItem = page
    .locator(".el-tabs__item")
    .filter({ hasText: CRCCEP_FILTERS.status })
    .first();
  if (await tabItem.count().catch(() => 0)) {
    if (await isVisible(tabItem)) {
      await tabItem.click().catch(() => undefined);
      return;
    }
  }

  // 文本可能带前后空格，先用非精确匹配。
  if (await clickVisibleText(scope, CRCCEP_FILTERS.status, false)) {
    return;
  }
  if (await clickVisibleText(scope, CRCCEP_FILTERS.status, true)) {
    return;
  }

  // 状态可能是下拉框：找到「状态」标签或包含“进行中”选项的 select。
  const statusLabel = scope.getByText("状态", { exact: true }).first();
  if (await statusLabel.count().catch(() => 0)) {
    const formItem = statusLabel.locator(
      "xpath=ancestor::*[contains(@class,'el-form-item') or contains(@class,'ant-form-item') or contains(@class,'form-item') or contains(@class,'filter-item')][1]",
    );
    const itemScope = (await formItem.count().catch(() => 0))
      ? formItem
      : statusLabel.locator("xpath=..");
    const trigger = itemScope.locator(".el-select, .ant-select, select").first();
    if (await trigger.count().catch(() => 0)) {
      const tagName = await trigger
        .evaluate((element) => element.tagName.toLowerCase())
        .catch(() => "");
      if (tagName === "select") {
        await trigger
          .selectOption({ label: CRCCEP_FILTERS.status })
          .catch(async () => {
            await trigger.selectOption(CRCCEP_FILTERS.status).catch(() => undefined);
          });
        return;
      }
      await trigger.click();
      await page.waitForTimeout(500);
      if (await clickVisibleText(page, CRCCEP_FILTERS.status, true)) return;
    }
  }

  // 兜底：页面上任意 select 只要包含“进行中”选项就直接选它。
  const selects = page.locator("select");
  const count = await selects.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const select = selects.nth(index);
    const hasOption = await select
      .locator("option")
      .filter({ hasText: CRCCEP_FILTERS.status })
      .count()
      .catch(() => 0);
    if (hasOption) {
      await select
        .selectOption({ label: CRCCEP_FILTERS.status })
        .catch(() => undefined);
      return;
    }
  }

  throw new Error(`筛选失败：没有找到状态「${CRCCEP_FILTERS.status}」`);
}

async function selectProcurementMethods(
  page: Page,
  root: Locator | null,
  methods: string[] = [...CRCCEP_FILTERS.methods],
): Promise<void> {
  const scope = root ?? page;
  const label = scope.getByText(CRCCEP_FILTERS.methodLabel, { exact: true }).first();
  let trigger: Locator | null = null;

  if (await label.count().catch(() => 0)) {
    const formItem = label.locator(
      "xpath=ancestor::*[contains(@class,'el-form-item') or contains(@class,'ant-form-item') or contains(@class,'form-item') or contains(@class,'filter-item')][1]",
    );
    const itemScope = (await formItem.count().catch(() => 0))
      ? formItem
      : label.locator("xpath=..");
    trigger = itemScope.locator(".el-select, .ant-select, select").first();
  }

  if (!trigger || !(await trigger.count().catch(() => 0))) {
    const input = page
      .getByPlaceholder(CRCCEP_FILTERS.methodLabel)
      .first();
    if (await input.count().catch(() => 0)) {
      trigger = input.locator(
        "xpath=ancestor::*[contains(@class,'el-select') or contains(@class,'ant-select')][1]",
      );
      if (!(await trigger.count().catch(() => 0))) trigger = input;
    }
  }

  if (trigger && (await trigger.count().catch(() => 0))) {
    const tagName = await trigger
      .evaluate((element) => element.tagName.toLowerCase())
      .catch(() => "");

    if (tagName === "select") {
      for (const method of methods) {
        await trigger
          .selectOption({ label: method })
          .catch(async () => {
            await trigger.selectOption(method).catch(() => undefined);
          });
      }
      return;
    }

    await trigger.click();
    await page.waitForTimeout(500);

    const triggerText = await trigger.innerText().catch(() => "");

    for (const method of methods) {
      if (triggerText.includes(method)) {
        console.log(`[crawler:crccep] 采购方式已选中：${method}`);
        continue;
      }

      // 必须限定在可见的下拉选项中，页面卡片里也有“询比采购”等文字。
      let option = page
        .locator(".el-select-dropdown:visible .el-select-dropdown__item")
        .filter({ hasText: method })
        .first();
      let clicked =
        (await option.count().catch(() => 0)) > 0 &&
        (await isVisible(option));
      if (clicked) await option.click().catch(() => undefined);

      // 下拉可能已经关闭，重新打开再找一次。
      if (!clicked) {
        await trigger.click().catch(() => undefined);
        await page.waitForTimeout(700);
        option = page
          .locator(".el-select-dropdown:visible .el-select-dropdown__item")
          .filter({ hasText: method })
          .first();
        clicked =
          (await option.count().catch(() => 0)) > 0 &&
          (await isVisible(option));
        if (clicked) await option.click().catch(() => undefined);
      }

      // 最后才退回全页面文字匹配。
      if (!clicked) {
        clicked = await clickVisibleText(page, method, true);
      }

      if (!clicked) {
        throw new Error(`筛选失败：采购方式里没有找到「${method}」`);
      }
      await page.waitForTimeout(500);
    }

    await page.keyboard.press("Escape").catch(() => undefined);
    return;
  }

  // 兜底：采购方式可能是直接展示的复选/单选项。
  for (const method of methods) {
    let clicked = await clickVisibleText(scope, method, true);
    if (!clicked) clicked = await clickVisibleText(scope, method, false);
    if (!clicked) {
      throw new Error(`筛选失败：没有找到采购方式「${method}」`);
    }
  }
}

async function checkOnlyRegisterable(
  page: Page,
  root: Locator | null,
): Promise<void> {
  const scope = root ?? page;
  const label = scope
    .getByText(CRCCEP_FILTERS.onlyRegisterable, { exact: false })
    .first();

  // 选择采购方式/状态后页面可能短暂刷新，等筛选栏重新出现。
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if ((await label.count().catch(() => 0)) > 0 && (await isVisible(label))) {
      break;
    }
    await page.waitForTimeout(500);
  }

  if (!(await label.count().catch(() => 0))) {
    throw new Error(
      `筛选失败：页面上没有找到「${CRCCEP_FILTERS.onlyRegisterable}」`,
    );
  }

  // 1) 文字在 label 内，先判断是否已勾选。
  const labelWrapper = label.locator("xpath=ancestor::label[1]");
  if (await labelWrapper.count().catch(() => 0)) {
    const control = labelWrapper
      .locator(
        "input[type='checkbox'], .el-checkbox, .ant-checkbox, .el-switch, .ant-switch",
      )
      .first();
    if (await control.count().catch(() => 0)) {
      if (await controlIsChecked(control)) return;
      await control.click();
      return;
    }
    if (await labelWrapper.locator("input[type='checkbox']").isChecked().catch(() => false)) {
      return;
    }
    await labelWrapper.click();
    return;
  }

  // 2) 向上找 checkbox/switch 组件。
  for (let level = 1; level <= 5; level += 1) {
    const node = label.locator(`xpath=ancestor::*[${level}]`);
    if (!(await node.count().catch(() => 0))) break;
    const control = node
      .locator(
        "input[type='checkbox'], .el-checkbox, .ant-checkbox, .el-switch, .ant-switch",
      )
      .first();
    if (await control.count().catch(() => 0)) {
      if (await isVisible(control)) {
        if (await controlIsChecked(control)) return;
        await control.click();
        return;
      }
    }
  }

  // 3) 最后直接点文字。
  await label.click();
}

/**
 * 应用列表筛选：进行中 + 快速询价/询比采购 + 仅显示可报名的。
 * 返回实际尝试的设置，便于写入日志。
 */
export async function applyCrccepFilters(
  page: Page,
  options: { method?: string; onlyRegisterable?: boolean } = {},
): Promise<{
  status: string;
  methods: string[];
  onlyRegisterable: boolean;
}> {
  // 真实页面里“采购方式”是下拉框 placeholder，不是文字标签；
  // 卡片里也有“采购方式”文字，不能再拿它当筛选容器锚点。
  const root: Locator | null = null;

  await applyStatusFilter(page, root);
  await page.waitForTimeout(500);

  const methods = options.method
    ? [options.method]
    : [...CRCCEP_FILTERS.methods];
  await selectProcurementMethods(page, root, methods);
  await page.waitForTimeout(500);

  const onlyRegisterable = options.onlyRegisterable !== false;
  if (onlyRegisterable) {
    await checkOnlyRegisterable(page, root);
    await page.waitForTimeout(500);
  }

  for (const button of CRCCEP_FILTERS.searchButtons) {
    if (await clickVisibleText(root ?? page, button, true)) {
      break;
    }
  }

  await page.waitForTimeout(2_000);

  console.log(
    `[crawler:crccep] 已应用筛选：${CRCCEP_FILTERS.status} / ` +
      `${methods.join(" + ")}` +
      (onlyRegisterable ? ` / ${CRCCEP_FILTERS.onlyRegisterable}` : ""),
  );

  return {
    status: CRCCEP_FILTERS.status,
    methods,
    onlyRegisterable,
  };
}
