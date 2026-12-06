import { expect, test } from "@playwright/test";

test("标讯详情：人工修正 AI 识别结果并留痕", async ({ page }) => {
  await page.goto("/notices/1");
  await expect(page.getByText("AI 解析结果")).toBeVisible();

  await page.getByRole("button", { name: "编辑" }).click();
  await expect(page.getByText("编辑标讯")).toBeVisible();

  await page.getByRole("button", { name: "AI 解析结果" }).click();
  const acceptance = page.getByPlaceholder("AI 未识别时手工填写").nth(7);
  await acceptance.fill("人工补充：按样品验收");
  await page.getByRole("button", { name: "保存" }).click();

  await expect(page.getByText("人工补充：按样品验收")).toBeVisible();

  await page.goto("/logs?bizType=OPPORTUNITY&bizId=1");
  await expect(page.getByText(/共 \d+ 条/).first()).toBeVisible();
  const body = (await page.locator("tbody").textContent()) ?? "";
  expect(body).toContain("人工修正标讯");
});
