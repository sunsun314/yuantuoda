/**
 * 清理演示 / 测试业务数据（不可恢复）。
 *
 * 保留：
 * - 用户账号（登录依赖）；
 * - 内置 Skill 包；
 * - 爬虫配置；
 * - 真实爬虫入库、非 demo 的业务数据。
 *
 * 清理：
 * - parseModel = demo-preset-v1 的演示标讯（含级联报价、审批、AI 任务）；
 * - supplierCode 以 SUP- 开头的演示供应商；
 * - creditCode 含 DEMO 的演示公司；
 * - AI 调用记录与操作日志（当前均为测试/演示产生）。
 *
 * 用法：npm run data:clear-demo
 */
import { prisma } from "../lib/db";

async function main(): Promise<void> {
  const demoOpportunities = await prisma.opportunity.findMany({
    where: { parseModel: "demo-preset-v1" },
    select: { id: true },
  });
  const opportunityIds = demoOpportunities.map((item) => item.id);

  const demoSuppliers = await prisma.supplier.findMany({
    where: { supplierCode: { startsWith: "SUP-" } },
    select: { id: true },
  });
  const supplierIds = demoSuppliers.map((item) => item.id);

  const result = await prisma.$transaction(async (tx) => {
    const aiRuns = await tx.aiRun.deleteMany({});

    const quotes = supplierIds.length
      ? await tx.supplierQuote.deleteMany({
          where: { supplierId: { in: supplierIds } },
        })
      : { count: 0 };

    const opportunities = opportunityIds.length
      ? await tx.opportunity.deleteMany({
          where: { id: { in: opportunityIds } },
        })
      : { count: 0 };

    const suppliers = supplierIds.length
      ? await tx.supplier.deleteMany({ where: { id: { in: supplierIds } } })
      : { count: 0 };

    const companies = await tx.company.deleteMany({
      where: { creditCode: { contains: "DEMO" } },
    });

    const logs = await tx.operationLog.deleteMany({});

    return {
      opportunities: opportunities.count,
      quotes: quotes.count,
      suppliers: suppliers.count,
      companies: companies.count,
      aiRuns: aiRuns.count,
      logs: logs.count,
    };
  });

  console.log("[data:clear-demo] 清理完成");
  console.log(`  演示标讯 opportunity      = ${result.opportunities}`);
  console.log(`  演示报价 supplier_quote   = ${result.quotes}`);
  console.log(`  演示供应商 supplier       = ${result.suppliers}`);
  console.log(`  演示公司 company          = ${result.companies}`);
  console.log(`  AI 记录 ai_run            = ${result.aiRuns}`);
  console.log(`  操作日志 operation_log    = ${result.logs}`);
  console.log("[data:clear-demo] 用户、内置 Skill、爬虫配置已保留");

  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error("[data:clear-demo] 清理失败：", error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
