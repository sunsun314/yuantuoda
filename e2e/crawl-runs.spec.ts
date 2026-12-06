import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, username: string) {
  await page.goto("/login");
  await page.getByLabel("账号").fill(username);
  await page.getByLabel("密码").fill("demo123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.waitForURL("/");
}

test("负责人可以查询爬虫运行记录与新增明细", async ({ page }) => {
  await login(page, "manager");
  await expect(page.getByRole("link", { name: "爬虫记录" })).toBeVisible();

  await page.goto("/crawl-runs");
  await expect(page.getByText("爬虫记录").first()).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(6);

  // 成功轮次应能查看新增标讯
  await page.getByLabel("状态").selectOption("SUCCESS");
  await page.getByRole("button", { name: "查询" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(3);

  await page.getByRole("button", { name: "明细" }).first().click();
  await expect(page.getByText("本轮新增标讯")).toBeVisible();
  await expect(page.getByRole("link", { name: "查看标讯" }).first()).toBeVisible();
  await page.getByRole("button", { name: "关闭" }).last().click();

  // 失败轮次显示错误说明
  await page.getByLabel("状态").selectOption("FAILED");
  await page.getByRole("button", { name: "查询" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.getByText(/触发平台验证码/)).toBeVisible();
});

test("业务员看不到爬虫记录", async ({ page }) => {
  await login(page, "demo");
  await expect(page.getByRole("link", { name: "爬虫记录" })).toHaveCount(0);

  await page.goto("/crawl-runs");
  await expect(page.getByText("没有访问权限")).toBeVisible();
});
