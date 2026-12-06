import { expect, test, type Page } from "@playwright/test";

/**
 * Demo 6 条链路，按顺序执行。
 * 运行前数据库需为干净种子：npm run demo:reset（先停 dev server）。
 * 服务需在 http://localhost:3100 运行。
 */

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
});

async function login(page: Page, username: string) {
  await page.goto("/login");
  await page.getByLabel("账号").fill(username);
  await page.getByLabel("密码").fill("demo123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.waitForURL("/");
}

async function expectNoHorizontalOverflow(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, "页面出现横向滚动").toBeLessThanOrEqual(clientWidth + 2);
}

test("Flow 1 标讯 → 立项", async ({ page }) => {
  await page.goto("/notices");
  await expect(page.getByText("某单位劳保用品采购项目")).toBeVisible();
  await expect(page.getByText("标讯来源").first()).toBeVisible();
  await expect(page.getByText("中国政府采购网").first()).toBeVisible();

  // AI 分类筛选：复杂项目应只保留复杂标讯
  await page.getByLabel("AI 分类").selectOption("COMPLEX");
  await page.getByRole("button", { name: "查询" }).click();
  await expect(page.getByText("某厂非标件加工采购（附图纸）")).toBeVisible();
  await expect(page.getByText("某单位劳保用品采购项目")).toHaveCount(0);

  await page.getByRole("button", { name: "重置" }).click();
  await expect(page.getByText("某单位劳保用品采购项目")).toBeVisible();

  await page.getByRole("link", { name: "某单位劳保用品采购项目" }).click();
  await expect(page.getByText("AI 解析结果")).toBeVisible();

  await page.getByRole("button", { name: "提交立项" }).click();
  await expect(page.getByText("审批中").first()).toBeVisible();

  // 投标负责人审批立项
  await login(page, "bidlead");
  await page.goto("/approvals");
  await expect(page.getByText("立项审批").first()).toBeVisible();
  await page.getByRole("button", { name: "通过" }).first().click();

  await page.goto("/opportunities/1");
  await expect(page.getByText("阶段进度")).toBeVisible();
  await expect(page.getByRole("link", { name: "供应商匹配" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "推荐与成本" })).toHaveCount(0);

  // 直接输入后续步骤 URL 也不能提前打开
  await page.goto("/opportunities/1/cost");
  await expect(page.getByText("「推荐与成本」暂未开放")).toBeVisible();

  // 审批通过后进入「进行中投标」
  await page.goto("/opportunities");
  await expect(page.getByText("某单位劳保用品采购项目").first()).toBeVisible();
});

test("Flow 2 匹配 → AI 沟通清单 → 发送询价", async ({ page }) => {
  await page.goto("/opportunities/1/match");
  await expect(page.getByRole("button", { name: /发送询价/ })).toBeVisible();

  // AI 梳理询价前需确认的细节与话术（模型不可用时自动规则兜底）
  await page.getByRole("button", { name: "AI 生成沟通清单" }).click();
  await expect(page.getByText("复制全部话术")).toBeVisible({ timeout: 50_000 });
  await expect(page.getByText("询问话术").first()).toBeVisible();
  const checklistCards = page.getByText("优先确认");
  expect(await checklistCards.count()).toBeGreaterThanOrEqual(1);

  const rows = page.locator("tbody tr");
  expect(await rows.count()).toBeGreaterThanOrEqual(5);

  await page.getByRole("button", { name: /发送询价/ }).click();
  await page.waitForURL(/\/opportunities\/1\/quotes$/);
  await expect(page.getByText("成本构成")).toBeVisible();
  // 仍在询价中：即使已有报价，也必须在询价页显式进入报价推荐
  await expect(page.getByRole("link", { name: "推荐与成本" })).toHaveCount(0);

  // 阶段进入 SOURCING 后，应出现在「进行中投标」
  await page.goto("/opportunities");
  await expect(page.getByText("某单位劳保用品采购项目").first()).toBeVisible();
});

test("Flow 3 报价 → 定商", async ({ page }) => {
  await page.goto("/opportunities/1/quotes");
  await expect(page.getByText("成本构成")).toBeVisible();
  await expect(page.getByText("AI 询价沟通清单").first()).toBeVisible();

  // 录入一家新报价
  await page.getByRole("button", { name: "录入报价" }).click();
  await expect(page.getByText("保存报价")).toBeVisible();
  await page.getByLabel("供应商").selectOption("4");
  await page.getByLabel("货值（元）").fill("100000");
  await page.getByLabel("运费（元）").fill("2000");
  await page.getByLabel("税费（元）").fill("13000");
  await page.getByLabel("其他费用（元）").fill("0");
  await page.getByLabel("交期（天）").fill("10");
  await page.getByRole("button", { name: "保存报价" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(4);

  // 不再手动选定，点击后先把阶段推进到「已报价」，再进入报价推荐
  await page.getByRole("button", { name: "下一步：报价推荐" }).click();
  await page.waitForURL(/\/opportunities\/1\/cost$/);
  await expect(page.getByText("最终报价推荐")).toBeVisible();
  // 规则排序先出，AI 综合建议随后补齐（模型不可用时自动规则兜底）
  await expect(page.getByText(/AI 综合建议|规则兜底/).first()).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole("button", { name: "采用推荐报价" }).click();
  await expect(page.getByText("落地成本").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("已定商").first()).toBeVisible();
});

test("Flow 4 成本 → 核价审批 → 定价", async ({ page }) => {
  // 未定价前不能提前打开报价文件
  await page.goto("/opportunities/1/documents");
  await expect(page.getByText("「报价文件」暂未开放")).toBeVisible();

  // 核价申请由业务员提交，投标负责人只审批
  await login(page, "demo");
  await page.goto("/opportunities/1/cost");
  await expect(page.getByText("落地成本").first()).toBeVisible();
  await expect(page.getByText("建议报价").first()).toBeVisible();

  await page.getByRole("button", { name: "提交核价审批" }).click();
  await expect(page.getByText("等待投标负责人核价").first()).toBeVisible();

  await login(page, "bidlead");
  await page.goto("/approvals");
  await page.getByRole("button", { name: "最终核价" }).click();
  await page.getByRole("button", { name: "通过" }).first().click();

  await page.goto("/opportunities/1/cost");
  await expect(page.getByText("已定价").first()).toBeVisible();
  await expect(page.getByText("核价已通过").first()).toBeVisible();
  await expect(page.getByText("已投标价").first()).toBeVisible();
});

test("Flow 5 文件 → 自检 → 标记就绪", async ({ page }) => {
  await page.goto("/opportunities/1/documents");
  await expect(page.getByRole("button", { name: "生成报价文件" }).first()).toBeVisible();

  await page.getByRole("button", { name: "生成报价文件" }).first().click();
  await expect(page.locator('a[href*="/files/generated/"]').first()).toBeVisible({ timeout: 25_000 });

  // 生成标书文件后，7 项合规自检全部通过
  await page.getByRole("button", { name: "生成标书文件" }).click();
  await expect(page.locator('a[href*="-bid.html"]').first()).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText("7 项全部通过")).toBeVisible({ timeout: 25_000 });

  await page.getByRole("button", { name: "标记文件就绪" }).click();
  await expect(page.getByText("文件就绪").first()).toBeVisible({ timeout: 20_000 });

  await expectNoHorizontalOverflow(page);

  // 进行中的项目不应出现在历史投标
  await page.goto("/history");
  await expect(page.getByText("某单位劳保用品采购项目")).toHaveCount(0);

  // 完成投标后进入历史投标
  await page.goto("/opportunities/1/documents");
  await expect(page.getByRole("button", { name: "完成投标" })).toBeVisible();
  await page.getByRole("button", { name: "完成投标" }).click();
  await expect(page.getByText("已完成投标").first()).toBeVisible({ timeout: 20_000 });

  await page.goto("/history");
  await expect(page.getByText("某单位劳保用品采购项目").first()).toBeVisible();
  await expect(page.getByText("已投标").first()).toBeVisible();
});

test("Flow 6 操作日志可回查", async ({ page }) => {
  await page.goto("/logs?bizType=OPPORTUNITY&bizId=1");
  await expect(page.getByText(/共 \d+ 条/).first()).toBeVisible({ timeout: 20_000 });

  const bodyText = (await page.locator("tbody").first().textContent()) ?? "";
  for (const text of [
    "立项",
    "发送询价",
    "已报价",
    "已定商",
    "核价通过",
    "生成报价文件",
  ]) {
    expect(bodyText).toContain(text);
  }
});

test("关键页面无横向溢出、无未找到页", async ({ page }) => {
  for (const path of ["/notices", "/opportunities/1/quotes", "/opportunities/1/documents"]) {
    await page.goto(path);
    await expectNoHorizontalOverflow(page);
    await expect(page.getByText("未找到标讯")).toHaveCount(0);
    await expect(page.getByText("未找到商机")).toHaveCount(0);
  }
});
