import { expect, test } from "@playwright/test";

test("标讯详情：人工修正 AI 识别结果并留痕", async ({ page }) => {
  await page.goto("/notices/1");
  await expect(page.getByText("AI 解析结果")).toBeVisible();

  await page.getByRole("button", { name: "手工更正" }).click();
  await page.getByLabel("验收方式").fill("人工补充：按样品验收");
  await page.getByRole("button", { name: "保存" }).click();

  await expect(page.getByLabel("验收方式")).toHaveText("人工补充：按样品验收");

  await page.goto("/logs?bizType=OPPORTUNITY&bizId=1");
  await expect(page.getByText(/共 \d+ 条/).first()).toBeVisible();
  const body = (await page.locator("tbody").textContent()) ?? "";
  expect(body).toContain("人工修正标讯");
});
