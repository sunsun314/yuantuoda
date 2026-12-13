import { expect, test, type Page } from "@playwright/test";
import AdmZip from "adm-zip";

async function login(page: Page, username: string) {
  await page.goto("/login");
  await page.getByLabel("账号").fill(username);
  await page.getByLabel("密码").fill("demo123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.waitForURL("/");
}

function buildSkillZip(name: string, version: string): Buffer {
  const zip = new AdmZip();
  zip.addFile(
    "SKILL.md",
    Buffer.from(
      `---\nname: ${name}\ndescription: 用于自动化验收技能上传、解析、启用与恢复默认。\nversion: ${version}\n---\n# demo skill\n`,
      "utf8",
    ),
  );
  zip.addFile("prompts/quote.md", Buffer.from("demo prompt", "utf8"));
  return zip.toBuffer();
}

test("技能规则管理：上传解析 → 设为当前 → 恢复默认", async ({ page }) => {
  const name = `自动化测试报价技能-${Date.now()}`;
  const version = "9.9.9";

  page.on("dialog", (dialog) => dialog.accept());
  await login(page, "manager");
  await page.getByRole("link", { name: "技能规则管理" }).click();
  await expect(page.getByText("招标内容识别划分Skill管理")).toBeVisible();

  await page.getByRole("link", { name: /报价推荐Skill管理/ }).click();
  await expect(page).toHaveURL(/\/skills\/quote-advice$/);
  await expect(page.getByText("报价推荐Skill管理").first()).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles({
    name: "quote-test.zip",
    mimeType: "application/zip",
    buffer: buildSkillZip(name, version),
  });
  await page.getByRole("button", { name: "上传并解析" }).click();
  await expect(page.getByText(new RegExp(`已解析：${name} v${version}`))).toBeVisible({
    timeout: 20_000,
  });

  const row = page.locator("tr", { hasText: name });
  await expect(row).toBeVisible();
  await expect(row).toContainText("2 个文件");
  await row.getByRole("button", { name: "设为当前" }).click();
  await expect(page.getByText(new RegExp(`已启用 ${name}`))).toBeVisible();
  await expect(row).toContainText("当前使用");

  // 刷新后仍保持启用
  await page.reload();
  await expect(page.getByText(name).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "当前已是默认" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "恢复默认设置" })).toBeVisible();

  await page.getByRole("button", { name: "恢复默认设置" }).click();
  await expect(page.getByText("已恢复系统内置默认 Skill")).toBeVisible();
  await expect(page.getByRole("button", { name: "当前已是默认" })).toBeVisible();
});

test("业务员看不到技能规则管理", async ({ page }) => {
  await login(page, "demo");
  await expect(page.getByRole("link", { name: "技能规则管理" })).toHaveCount(0);

  await page.goto("/skills");
  await expect(page.getByText("没有访问权限")).toBeVisible();
});
