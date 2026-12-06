import { expect, test } from "@playwright/test";

test.describe.configure({ mode: "serial" });

const NAME = "自动化测试供应商";

test("供应商管理：新增 → 编辑 → 拉黑 → 取消 → 删除", async ({ page }) => {
  await page.goto("/suppliers");
  await expect(page.getByRole("link", { name: "供应商" })).toBeVisible();
  await expect(page.getByText("供应商管理").first()).toBeVisible();

  // 新增
  await page.getByRole("button", { name: "新增供应商" }).click();
  await page.getByPlaceholder(/广州华南劳保用品有限公司/).fill(NAME);
  await page.getByPlaceholder("例如 张伟").fill("测试联系人");
  await page.getByPlaceholder("手机或座机").fill("13800000000");
  await page.locator('input[inputmode="numeric"]').nth(0).fill("3");
  await page.locator('input[inputmode="numeric"]').nth(1).fill("2");
  await page.locator('input[inputmode="decimal"]').nth(2).fill("4.2");
  await page.getByPlaceholder(/合作注意事项/).fill("演示新增");
  await page.getByRole("button", { name: "保存" }).click();

  const row = page.locator("tr", { hasText: NAME });
  await expect(row).toBeVisible();
  await expect(row).toContainText("SUP-0");

  // 编辑：等详情回填完成（loading 消失、保存可用）再改，避免被异步初始值覆盖
  await row.getByRole("button", { name: "编辑" }).click();
  await expect
    .poll(async () => {
      const loading = await page.getByText("正在读取完整资料").count();
      const enabled = await page.getByRole("button", { name: "保存" }).isEnabled();
      return loading === 0 && enabled;
    })
    .toBe(true);

  const quoteInput = page.locator('input[inputmode="numeric"]').nth(0);
  await expect(quoteInput).toHaveValue("3");
  await quoteInput.fill("5");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(row).toContainText("5");

  // 拉黑
  page.once("dialog", (dialog) => dialog.accept("演示拉黑原因"));
  await row.getByRole("button", { name: "拉黑" }).click();
  await expect(row.getByRole("button", { name: "取消拉黑" })).toBeVisible();
  await expect(row).toContainText("拉黑原因");

  // 取消拉黑
  page.once("dialog", (dialog) => dialog.accept());
  await row.getByRole("button", { name: "取消拉黑" }).click();
  await expect(row.getByRole("button", { name: "拉黑" })).toBeVisible();

  // 删除
  page.once("dialog", (dialog) => dialog.accept());
  await row.getByRole("button", { name: "删除" }).click();
  await expect(page.getByText(NAME)).toHaveCount(0);
});

test("供应商管理：有报价记录的供应商不能删除", async ({ page }) => {
  await page.goto("/suppliers");
  const row = page.locator("tr", { hasText: "SUP-001" });
  await expect(row).toBeVisible();

  page.once("dialog", (dialog) => dialog.accept());
  await row.getByRole("button", { name: "删除" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "已有报价记录" }),
  ).toBeVisible();
});
