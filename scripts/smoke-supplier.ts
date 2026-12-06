/**
 * 供应商管理数据层冒烟：list / create / update / blacklist / delete / logs。
 *
 * 用法：npx tsx scripts/smoke-supplier.ts
 * 说明：
 * - 不 reset 数据库，只在种子数据（10 家供应商）之上操作；
 * - 新建的「测试供应商」在脚本结束时删除；若删除失败则停用，避免污染演示数据；
 * - 脚本可重复执行：开始时会清理上一轮残留的同名测试供应商。
 */
import { prisma } from "../lib/db";
import {
  createSupplier,
  deleteSupplier,
  getSupplier,
  listSuppliers,
  setSupplierBlacklist,
  updateSupplier,
} from "../lib/actions/supplier-admin";
import { listLogs } from "../lib/actions/log";
import type { ActionResult } from "../lib/types";

const TEST_NAME = "测试供应商";
const EXPECTED_SEED_COUNT = 10;

function assertOrThrow(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[smoke-supplier] 失败：${message}`);
}

function requireOk<T>(result: ActionResult<T>, label: string): T {
  if (!result.ok) {
    throw new Error(
      `[smoke-supplier] 失败：${label} → ${result.code ?? "ERROR"} ${result.error}`,
    );
  }
  return result.data;
}

/** 清理上一轮同名测试供应商：无报价则删除，有报价则停用。 */
async function cleanupTestSupplier(): Promise<void> {
  const rows = await prisma.supplier.findMany({ where: { name: TEST_NAME } });
  for (const row of rows) {
    const quotes = await prisma.supplierQuote.count({
      where: { supplierId: row.id },
    });
    if (quotes > 0) {
      await prisma.supplier.update({
        where: { id: row.id },
        data: { status: "INACTIVE", blacklisted: true, updatedAt: new Date() },
      });
      console.log(`[smoke-supplier] 清理：${row.supplierCode} 有报价，已停用`);
    } else {
      await prisma.supplier.delete({ where: { id: row.id } });
      console.log(`[smoke-supplier] 清理：删除残留 ${row.supplierCode}`);
    }
  }
}

async function main(): Promise<void> {
  await cleanupTestSupplier();

  // 1. 列表：种子 10 家，排序 quoteCount desc
  const list = requireOk(await listSuppliers({}), "listSuppliers");
  assertOrThrow(
    list.total === EXPECTED_SEED_COUNT,
    `供应商总数应为 ${EXPECTED_SEED_COUNT}，实际 ${list.total}（请先执行 npm run demo:seed）`,
  );
  assertOrThrow(
    list.items.length === EXPECTED_SEED_COUNT,
    `首页应返回 ${EXPECTED_SEED_COUNT} 家，实际 ${list.items.length}`,
  );
  const top = list.items[0];
  assertOrThrow(top.quoteCount >= list.items[1].quoteCount, "应按 quoteCount 降序");
  const sup009 = list.items.find((item) => item.supplierCode === "SUP-009");
  assertOrThrow(Boolean(sup009?.credentialExpired), "SUP-009 应标记 credentialExpired");
  const sup010 = list.items.find((item) => item.supplierCode === "SUP-010");
  assertOrThrow(Boolean(sup010?.blacklisted), "SUP-010 应为黑名单");
  assertOrThrow(sup010?.status === "BLACKLISTED", "SUP-010 状态应为 BLACKLISTED");
  console.log(
    `[smoke-supplier] listSuppliers total=${list.total}，首行 ${top.supplierCode} quoteCount=${top.quoteCount}`,
  );

  // 1.1 筛选：keyword / status
  const byKeyword = requireOk(
    await listSuppliers({ keyword: "SUP-001" }),
    "listSuppliers(keyword=SUP-001)",
  );
  assertOrThrow(
    byKeyword.items.length === 1 && byKeyword.items[0].supplierCode === "SUP-001",
    "keyword 应命中 SUP-001",
  );
  const blacklistedOnly = requireOk(
    await listSuppliers({ status: "BLACKLISTED" }),
    "listSuppliers(status=BLACKLISTED)",
  );
  assertOrThrow(
    blacklistedOnly.items.every((item) => item.status === "BLACKLISTED"),
    "status 过滤应只返回黑名单",
  );
  console.log(
    `[smoke-supplier] 筛选 keyword=SUP-001 → ${byKeyword.total} 家；BLACKLISTED → ${blacklistedOnly.total} 家`,
  );

  // 2. 新增：自动编号 SUP-011
  const created = requireOk(
    await createSupplier({
      name: TEST_NAME,
      shortName: "测试",
      supplierType: "TRADER",
      creditCode: "91440101TEST001X",
      regionCode: "440100",
      address: "广东省广州市测试路 1 号",
      contactName: "测试联系人",
      contactPhone: "020-8000-9999",
      categories: [{ code: "0101", name: "劳保用品" }],
      regions: ["440100", "440300"],
      capacity: 10000,
      moq: 100,
      paymentTerms: "验收后 30 日付款",
      quoteCount: 0,
      dealCount: 0,
      rating: 4.2,
      remark: "冒烟测试创建",
    }),
    "createSupplier",
  );
  const createdId = created.id;
  const afterCreate = requireOk(await getSupplier({ id: createdId }), "getSupplier(created)");
  assertOrThrow(afterCreate.supplierCode === "SUP-011", `自动编号应为 SUP-011，实际 ${afterCreate.supplierCode}`);
  assertOrThrow(afterCreate.status === "ACTIVE", "新建供应商状态应为 ACTIVE");
  assertOrThrow(!afterCreate.blacklisted, "新建供应商不应是黑名单");
  assertOrThrow(afterCreate.categories.length === 1, "categories 应解析出 1 项");
  assertOrThrow(afterCreate.regions.length === 2, "regions 应解析出 2 项");
  assertOrThrow(afterCreate.createdAt.length > 0, "createdAt 应存在");
  console.log(
    `[smoke-supplier] createSupplier id=${createdId} code=${afterCreate.supplierCode} name=${afterCreate.name}`,
  );

  // 3. 编辑：备注 / 报价次数 / 成交次数 / 评分
  requireOk(
    await updateSupplier({
      id: createdId,
      name: TEST_NAME,
      shortName: "测试",
      supplierType: "TRADER",
      creditCode: "91440101TEST001X",
      regionCode: "440100",
      address: "广东省广州市测试路 1 号",
      contactName: "测试联系人",
      contactPhone: "020-8000-9999",
      categories: [{ code: "0101", name: "劳保用品" }],
      regions: ["440100", "440300"],
      capacity: 12000,
      moq: 100,
      paymentTerms: "验收后 30 日付款",
      quoteCount: 3,
      dealCount: 2,
      rating: 4.5,
      remark: "冒烟测试更新备注",
    }),
    "updateSupplier",
  );
  const afterUpdate = requireOk(await getSupplier({ id: createdId }), "getSupplier(updated)");
  assertOrThrow(afterUpdate.remark === "冒烟测试更新备注", `备注应更新，实际 ${afterUpdate.remark}`);
  assertOrThrow(afterUpdate.quoteCount === 3, `quoteCount 应为 3，实际 ${afterUpdate.quoteCount}`);
  assertOrThrow(afterUpdate.dealCount === 2, `dealCount 应为 2，实际 ${afterUpdate.dealCount}`);
  assertOrThrow(afterUpdate.rating === 4.5, `rating 应为 4.5，实际 ${afterUpdate.rating}`);
  assertOrThrow(afterUpdate.supplierCode === "SUP-011", "编辑不应改变 supplierCode");
  console.log(
    `[smoke-supplier] updateSupplier quoteCount=${afterUpdate.quoteCount} dealCount=${afterUpdate.dealCount} rating=${afterUpdate.rating} code=${afterUpdate.supplierCode}`,
  );

  // 4. 拉黑 / 解除
  const blacklisted = requireOk(
    await setSupplierBlacklist({
      id: createdId,
      blacklisted: true,
      reason: "冒烟测试拉黑",
    }),
    "setSupplierBlacklist(true)",
  );
  assertOrThrow(blacklisted.status === "BLACKLISTED", "拉黑后 status 应为 BLACKLISTED");
  const afterBlacklist = requireOk(await getSupplier({ id: createdId }), "getSupplier(blacklisted)");
  assertOrThrow(afterBlacklist.blacklisted, "拉黑后 blacklisted 应为 true");
  assertOrThrow(
    Boolean(afterBlacklist.remark?.includes("冒烟测试拉黑")),
    "拉黑原因应写入 remark",
  );

  const unblacklisted = requireOk(
    await setSupplierBlacklist({
      id: createdId,
      blacklisted: false,
      reason: "冒烟测试解除",
    }),
    "setSupplierBlacklist(false)",
  );
  assertOrThrow(unblacklisted.status === "ACTIVE", "解除后 status 应为 ACTIVE");
  const afterUnblacklist = requireOk(await getSupplier({ id: createdId }), "getSupplier(unblacklisted)");
  assertOrThrow(!afterUnblacklist.blacklisted, "解除后 blacklisted 应为 false");
  assertOrThrow(
    Boolean(afterUnblacklist.remark?.includes("冒烟测试解除")),
    "解除原因应追加到 remark",
  );
  console.log(
    `[smoke-supplier] setSupplierBlacklist BLACKLISTED → ACTIVE，remark=${afterUnblacklist.remark}`,
  );

  // 5. 删除有报价的供应商：应被拒绝
  const sup001 = await prisma.supplier.findUnique({ where: { supplierCode: "SUP-001" } });
  assertOrThrow(Boolean(sup001), "SUP-001 应存在");
  const blocked = await deleteSupplier({ id: sup001!.id });
  assertOrThrow(!blocked.ok, "删除有报价的 SUP-001 应失败");
  if (!blocked.ok) {
    assertOrThrow(
      blocked.error.includes("已有报价记录"),
      `错误信息应提示已有报价，实际：${blocked.error}`,
    );
  }
  const sup001Still = await prisma.supplier.findUnique({ where: { id: sup001!.id } });
  assertOrThrow(Boolean(sup001Still), "SUP-001 不应被删除");
  console.log(`[smoke-supplier] deleteSupplier(SUP-001) 已拒绝：${blocked.ok ? "" : blocked.error}`);

  // 6. 删除新建的测试供应商
  requireOk(await deleteSupplier({ id: createdId }), "deleteSupplier(created)");
  const gone = await getSupplier({ id: createdId });
  assertOrThrow(!gone.ok && gone.code === "NOT_FOUND", "删除后应查不到测试供应商");
  console.log(`[smoke-supplier] deleteSupplier(${createdId}) 成功，getSupplier → NOT_FOUND`);

  // 7. 日志：create / update / blacklist / delete 齐全
  const logs = requireOk(
    await listLogs({ bizType: "SUPPLIER", pageSize: 100 }),
    "listLogs(SUPPLIER)",
  );
  const actions = new Set(logs.items.map((item) => item.action));
  for (const action of [
    "supplier.create",
    "supplier.update",
    "supplier.blacklist",
    "supplier.delete",
  ]) {
    assertOrThrow(actions.has(action), `缺少 ${action} 日志`);
  }
  const related = logs.items.filter((item) => item.bizId === createdId);
  assertOrThrow(
    related.some((item) => item.action === "supplier.delete"),
    "应存在测试供应商的 delete 日志",
  );
  console.log(
    `[smoke-supplier] listLogs(SUPPLIER) 共 ${logs.total} 条，actions=${Array.from(actions).join(",")}`,
  );

  // 8. 兜底清理：若测试供应商仍存在（删除失败等），停用而不是留在列表里
  const leftovers = await prisma.supplier.findMany({ where: { name: TEST_NAME } });
  for (const row of leftovers) {
    await prisma.supplier.update({
      where: { id: row.id },
      data: { status: "INACTIVE", blacklisted: true, updatedAt: new Date() },
    });
    console.log(`[smoke-supplier] 兜底：${row.supplierCode} 已停用`);
  }
  assertOrThrow(leftovers.length === 0, "测试供应商应已清理");

  console.log("[smoke-supplier] 全部通过");
}

main()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(1);
  });
