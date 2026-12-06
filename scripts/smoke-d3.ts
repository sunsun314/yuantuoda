/**
 * D3 链路冒烟：成本卡初始化 → 保存 → 提交核价 → 投标负责人审批 → 生成报价文件 → 合规自检 → DOC_READY。
 *
 * 用法：npx tsx scripts/smoke-d3.ts
 * 说明：会真实写库与共享存储 generated/，脚本开头把 DEMO-001 复位到「已定商」，
 * 跑完停在 DOC_READY，方便前端继续联调。
 */
import { stat } from "node:fs/promises";

import { prisma } from "../lib/db";
import { resolveStoragePath, storageFileExists, toStorageKey } from "../lib/storage";
import { getCost, saveCost, submitCostForApproval } from "../lib/actions/cost";
import { approveApproval } from "../lib/actions/approval";
import {
  generateBidDocument,
  generateDocument,
  getDocuments,
  runCompliance,
} from "../lib/actions/document";
import { transition } from "../lib/actions/opportunity";
import { listLogs } from "../lib/actions/log";
import { readCostJson } from "../lib/cost";
import { readFiles } from "../lib/mappers";

function assertOrThrow(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[smoke-d3] 失败：${message}`);
}

function near(actual: number, expected: number, tolerance = 0.005): boolean {
  return Math.abs(actual - expected) <= tolerance;
}

async function main(): Promise<void> {

  const opportunity = await prisma.opportunity.findFirstOrThrow({
    where: { externalId: "DEMO-001" },
  });
  const quote1 = await prisma.supplierQuote.findFirst({
    where: { opportunityId: opportunity.id, quoteNo: "QUOTE-001" },
  });
  assertOrThrow(Boolean(quote1), "QUOTE-001 不存在，请先执行 npx tsx scripts/seed.ts");

  // 0. 只复位本链路切片：已定商、成本卡未签、无报价文件
  await prisma.supplierQuote.updateMany({
    where: { opportunityId: opportunity.id },
    data: { isSelected: false, selectedAt: null },
  });
  await prisma.supplierQuote.update({
    where: { id: quote1!.id },
    data: { isSelected: true, selectedAt: new Date() },
  });
  await prisma.opportunity.update({
    where: { id: opportunity.id },
    data: {
      stage: "SUPPLIER_SELECTED",
      selectedQuoteId: quote1!.id,
      bidPrice: quote1!.finalCost,
      costJson: null,
      bidFiles: "[]",
      nextDueAt: null,
      updatedAt: new Date(),
    },
  });
  console.log(
    `[smoke-d3] 复位 DEMO-001 → SUPPLIER_SELECTED / 选中 QUOTE-001 / 清空成本卡与文件`,
  );

  // 1. getCost：未写成本卡时用选中报价初始化
  const initial = await getCost({ opportunityId: opportunity.id });
  assertOrThrow(initial.ok, `getCost 应成功：${initial.ok ? "" : initial.error}`);
  if (!initial.ok) return;
  const sheet0 = initial.data;
  assertOrThrow(near(sheet0.goodsCost, 98000), `货值应为 98000，实际 ${sheet0.goodsCost}`);
  assertOrThrow(near(sheet0.freightCost, 4000), `运费应为 4000，实际 ${sheet0.freightCost}`);
  assertOrThrow(near(sheet0.taxCost, 16000), `税费应为 16000，实际 ${sheet0.taxCost}`);
  assertOrThrow(near(sheet0.landedCost, 118000), `落地成本应为 118000，实际 ${sheet0.landedCost}`);
  assertOrThrow(near(sheet0.targetMargin, 0.12), `默认毛利率应为 0.12，实际 ${sheet0.targetMargin}`);
  assertOrThrow(
    near(sheet0.suggestedPrice, 134090.91),
    `建议报价应为 134090.91，实际 ${sheet0.suggestedPrice}`,
  );
  assertOrThrow(sheet0.quoteId === quote1!.id.toString(), "quoteId 应回填 QUOTE-001");
  assertOrThrow(sheet0.supplierName === "华东劳保用品有限公司", "供应商应为华东劳保");
  assertOrThrow(sheet0.signedAt === null, "初始成本卡不应已签署");
  console.log(
    `[smoke-d3] getCost landed=${sheet0.landedCost} margin=${sheet0.targetMargin} suggested=${sheet0.suggestedPrice} supplier=${sheet0.supplierName}`,
  );

  // 2. saveCost：运费 +500，落地成本与服务端建议报价重算
  const saved = await saveCost({
    opportunityId: opportunity.id,
    goodsCost: 98000,
    freightCost: 4500,
    taxCost: 16000,
    otherCost: 0,
    targetMargin: 0.12,
  });
  assertOrThrow(saved.ok, `saveCost 应成功：${saved.ok ? "" : saved.error}`);
  if (!saved.ok) return;
  const sheet1 = saved.data;
  assertOrThrow(near(sheet1.landedCost, 118500), `落地成本应为 118500，实际 ${sheet1.landedCost}`);
  assertOrThrow(
    near(sheet1.suggestedPrice, 134659.09),
    `建议报价应为 134659.09，实际 ${sheet1.suggestedPrice}`,
  );
  assertOrThrow(sheet1.signedAt === null, "改金额后不应带签署信息");
  const stored1 = readCostJson(
    (
      await prisma.opportunity.findUniqueOrThrow({ where: { id: opportunity.id } })
    ).costJson,
  );
  assertOrThrow(Boolean(stored1), "cost_json 应已写入");
  assertOrThrow(near(stored1!.landedCost, 118500), "cost_json.landedCost 应为 118500");
  console.log(
    `[smoke-d3] saveCost landed=${sheet1.landedCost} suggested=${sheet1.suggestedPrice} signedAt=null`,
  );

  // 3. 提交核价 → 投标负责人审批：SUPPLIER_SELECTED → VERIFIED → PRICED
  const costSubmitted = await submitCostForApproval({
    opportunityId: opportunity.id,
  });
  assertOrThrow(
    costSubmitted.ok,
    `提交核价应成功：${costSubmitted.ok ? "" : costSubmitted.error}`,
  );
  if (!costSubmitted.ok) return;
  assertOrThrow(
    costSubmitted.data.stage === "VERIFIED",
    `提交核价后应为 VERIFIED，实际 ${costSubmitted.data.stage}`,
  );

  const bidlead = await prisma.user.findFirstOrThrow({
    where: { username: "bidlead" },
  });
  const priceApproved = await approveApproval({
    approvalId: costSubmitted.data.approvalId,
    actorId: bidlead.id,
  });
  assertOrThrow(
    priceApproved.ok,
    `核价审批应通过：${priceApproved.ok ? "" : priceApproved.error}`,
  );
  if (!priceApproved.ok) return;
  assertOrThrow(
    priceApproved.data.stage === "PRICED",
    `核价通过后应为 PRICED，实际 ${priceApproved.data.stage}`,
  );
  const pricedRow = await prisma.opportunity.findUniqueOrThrow({
    where: { id: opportunity.id },
  });
  const signedAt = readCostJson(pricedRow.costJson)?.signedAt ?? null;
  assertOrThrow(Boolean(signedAt), "signedAt 不应为空");
  console.log(
    `[smoke-d3] 核价审批通过 stage=${priceApproved.data.stage} signedAt=${signedAt}`,
  );

  // 3.1 金额未变时重复保存应保留签署
  const resaved = await saveCost({
    opportunityId: opportunity.id,
    goodsCost: 98000,
    freightCost: 4500,
    taxCost: 16000,
    otherCost: 0,
    targetMargin: 0.12,
  });
  assertOrThrow(resaved.ok, "重复保存应成功");
  if (resaved.ok) {
    assertOrThrow(resaved.data.signedAt === signedAt, "金额未变时应保留原签署时间");
    console.log("[smoke-d3] 重复保存未改金额，签署保留");
  }

  // 4. generateDocument：文件落盘 + bidFiles 回写
  const generated = await generateDocument({ opportunityId: opportunity.id });
  assertOrThrow(generated.ok, `generateDocument 应成功：${generated.ok ? "" : generated.error}`);
  if (!generated.ok) return;
  const storageKey = toStorageKey(generated.data.fileUrl);
  assertOrThrow(Boolean(storageKey), `生成文件 URL 不合法：${generated.data.fileUrl}`);
  const filePath = resolveStoragePath(storageKey!);
  assertOrThrow(await storageFileExists(storageKey!), `生成文件不存在：${filePath}`);
  const fileSize = (await stat(filePath)).size;
  assertOrThrow(fileSize > 0, "生成文件不应为空");
  const afterGenerate = await prisma.opportunity.findUniqueOrThrow({
    where: { id: opportunity.id },
  });
  const bidFiles = readFiles(afterGenerate.bidFiles);
  assertOrThrow(bidFiles.length === 1, `bidFiles 应为 1 条，实际 ${bidFiles.length}`);
  assertOrThrow(bidFiles[0].path === generated.data.fileUrl, "bidFiles.path 应与返回一致");
  assertOrThrow(bidFiles[0].size === fileSize, "bidFiles.size 应为真实字节数");
  console.log(
    `[smoke-d3] generateDocument file=${generated.data.fileUrl} size=${fileSize} bidFiles=${bidFiles.length}`,
  );

  // 4.1 生成标书文件（合规自检第 7 项依赖它）
  const bidDoc = await generateBidDocument({ opportunityId: opportunity.id });
  assertOrThrow(
    bidDoc.ok,
    `generateBidDocument 应成功：${bidDoc.ok ? "" : bidDoc.error}`,
  );
  if (bidDoc.ok) {
    console.log(`[smoke-d3] generateBidDocument file=${bidDoc.data.fileUrl}`);
  }

  // 5. runCompliance：7 项全过
  const compliance = await runCompliance({ opportunityId: opportunity.id });
  assertOrThrow(compliance.ok, "runCompliance 应成功");
  if (compliance.ok) {
    assertOrThrow(compliance.data.items.length === 7, "自检应为 7 项");
    const failed = compliance.data.items.filter((item) => !item.pass);
    assertOrThrow(
      compliance.data.passed && failed.length === 0,
      `自检应全部通过，未通过：${failed.map((item) => item.label).join("、")}`,
    );
    console.log(
      `[smoke-d3] runCompliance passed=${compliance.data.passed} items=${compliance.data.items
        .map((item) => `${item.label}:${item.pass ? "✓" : "✗"}`)
        .join(" ")}`,
    );
  }

  const documents = await getDocuments({ opportunityId: opportunity.id });
  assertOrThrow(documents.ok, "getDocuments 应成功");
  if (documents.ok) {
    assertOrThrow(documents.data.files.length === 2, "getDocuments.files 应为 2");
    assertOrThrow(documents.data.passed, "getDocuments.passed 应为 true");
    console.log(
      `[smoke-d3] getDocuments files=${documents.data.files.length} passed=${documents.data.passed}`,
    );
  }

  // 6. PRICED → DOC_READY
  const docReady = await transition({ opportunityId: opportunity.id, to: "DOC_READY" });
  assertOrThrow(docReady.ok, `流转 DOC_READY 应成功：${docReady.ok ? "" : docReady.error}`);
  if (docReady.ok) {
    assertOrThrow(docReady.data.stage === "DOC_READY", `应为 DOC_READY，实际 ${docReady.data.stage}`);
    console.log(`[smoke-d3] transition stage=${docReady.data.stage}`);
  }

  // 7. 幂等：重复审批被拒绝 / 再次生成
  const approvedAgain = await approveApproval({
    approvalId: costSubmitted.data.approvalId,
    actorId: bidlead.id,
  });
  assertOrThrow(!approvedAgain.ok, "重复审批应被拒绝");
  const generatedAgain = await generateDocument({ opportunityId: opportunity.id });
  assertOrThrow(generatedAgain.ok, "重复生成应成功");
  if (generatedAgain.ok) {
    assertOrThrow(
      generatedAgain.data.fileUrl === generated.data.fileUrl,
      "重复生成应覆盖同一路径",
    );
  }
  const finalOpp = await prisma.opportunity.findUniqueOrThrow({
    where: { id: opportunity.id },
  });
  const finalFiles = readFiles(finalOpp.bidFiles);
  assertOrThrow(finalFiles.length === 2, `重复生成后 bidFiles 应仍为 2，实际 ${finalFiles.length}`);
  assertOrThrow(finalOpp.stage === "DOC_READY", `最终阶段应为 DOC_READY，实际 ${finalOpp.stage}`);
  assertOrThrow(Boolean(readCostJson(finalOpp.costJson)?.signedAt), "最终 costJson 应保持已签署");
  console.log("[smoke-d3] 重复审批拦截 / 重复生成幂等通过");

  // 8. 日志齐全
  const logs = await listLogs({ bizType: "OPPORTUNITY", bizId: opportunity.id });
  assertOrThrow(logs.ok, "listLogs 应成功");
  if (logs.ok) {
    const actions = logs.data.items.map((item) => item.action);
    for (const action of [
      "cost.save",
      "approval.price_approved",
      "document.generate",
      "opportunity.stage_change",
    ]) {
      assertOrThrow(actions.includes(action), `缺少日志 ${action}`);
    }
    const stageChanges = logs.data.items.filter(
      (item) => item.action === "opportunity.stage_change",
    ).length;
    assertOrThrow(stageChanges >= 3, `阶段日志应 ≥ 3 条（VERIFIED/PRICED/DOC_READY），实际 ${stageChanges}`);
    console.log(
      `[smoke-d3] 日志齐全：cost.save / approval.price_approved / document.generate / stage_change×${stageChanges}`,
    );
  }

  console.log("[smoke-d3] 全部通过，DEMO-001 当前阶段 DOC_READY");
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
