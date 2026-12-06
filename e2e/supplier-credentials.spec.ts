import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, username: string) {
  await page.goto("/login");
  await page.getByLabel("账号").fill(username);
  await page.getByLabel("密码").fill("demo123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.waitForURL("/");
}

test("匹配页可浏览并核验供应商资质档案", async ({ page }) => {
  await login(page, "demo");
  await page.goto("/opportunities/1/match");
  await expect(page.getByRole("button", { name: "档案" }).first()).toBeVisible();

  await page.getByRole("button", { name: "档案" }).first().click();
  await expect(page.getByText("资质档案")).toBeVisible();

  for (const label of ["营业执照", "厂区照片", "完税证明", "店面门头照片"]) {
    await expect(page.getByText(label).first()).toBeVisible();
  }

  expect(await page.locator("img").count()).toBeGreaterThanOrEqual(5);
  await expect(page.getByText("待核验").first()).toBeVisible();

  await page.getByRole("button", { name: "确认资质已核验" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "资质材料已确认核验" }),
  ).toBeVisible();
});
