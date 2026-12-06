import { expect, test } from "@playwright/test";

async function login(page: import("@playwright/test").Page, username: string) {
  await page.goto("/login");
  await page.getByLabel("账号").fill(username);
  await page.getByLabel("密码").fill("demo123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.waitForURL("/");
}

test("负责人可以维护用户与密码", async ({ page }) => {
  await login(page, "manager");
  await expect(page.getByRole("link", { name: "用户管理" })).toBeVisible();

  await page.goto("/users");
  await expect(page.getByText("用户管理").first()).toBeVisible();

  // 新增
  await page.getByRole("button", { name: "新增用户" }).click();
  await page.getByLabel("账号").fill("testuser");
  await page.getByLabel("姓名").fill("测试账号");
  await page.getByLabel("初始密码").fill("test123");
  await page.getByLabel("确认密码").fill("test123");
  await page.getByRole("button", { name: "保存" }).click();

  const row = page.locator("tr", { hasText: "testuser" });
  await expect(row).toBeVisible();

  // 编辑姓名
  await row.getByRole("button", { name: "编辑" }).click();
  await page.getByLabel("姓名").fill("测试账号B");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(row).toContainText("测试账号B");

  // 重置密码
  await row.getByRole("button", { name: "重置密码" }).click();
  await page.getByLabel("新密码", { exact: true }).fill("newpass123");
  await page.getByLabel("确认新密码").fill("newpass123");
  await page
    .getByRole("button", { name: "重置密码" })
    .last()
    .click();
  await expect(page.getByRole("status").filter({ hasText: "密码已重置" })).toBeVisible();

  // 删除
  page.once("dialog", (dialog) => dialog.accept());
  await row.getByRole("button", { name: "删除" }).click();
  await expect(page.getByText("testuser")).toHaveCount(0);
});

test("业务员看不到用户管理", async ({ page }) => {
  await login(page, "demo");
  await expect(page.getByRole("link", { name: "用户管理" })).toHaveCount(0);

  await page.goto("/users");
  await expect(page.getByText("没有访问权限")).toBeVisible();
});
