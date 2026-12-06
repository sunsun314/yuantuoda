import { expect, test } from "@playwright/test";

test("作废项目后从进行中投标移除", async ({ page }) => {
  page.on("dialog", (dialog) =>
    dialog.type() === "prompt" ? dialog.accept("演示作废") : dialog.accept(),
  );

  await page.goto("/opportunities/1");
  await expect(page.getByText("阶段进度")).toBeVisible();
  await page.getByRole("button", { name: "作废" }).click();

  await page.waitForURL(/\/opportunities$/);
  await expect(page.getByText("某单位劳保用品采购项目")).toHaveCount(0);

  // 作废后进入历史投标
  await page.goto("/history");
  await expect(page.getByText("某单位劳保用品采购项目").first()).toBeVisible();
  await expect(page.getByText("已作废").first()).toBeVisible();
});
