/**
 * D2 链路冒烟：立项 → 推进询价 → 供应商匹配 → 发送询价 → 报价列表 → 定商 → 日志。
 *
 * 用法：npx tsx scripts/smoke-d2.ts
 * 说明：会真实写库（阶段 / 日志 / 选商），跑完建议 npm run demo:reset 复位。
 * 脚本可重复执行：已立项则直接使用，已过 SOURCING 则幂等推进。
 */
import { prisma } from "../lib/db";
import { createCaseFromNotice } from "../lib/actions/notice";
import { approveApproval } from "../lib/actions/approval";
import { advanceToSourcing, getOpportunity } from "../lib/actions/opportunity";
import { matchSuppliers } from "../lib/actions/supplier";
import { createInquiry, listQuotes, selectQuote } from "../lib/actions/quote";
import { listLogs } from "../lib/actions/log";

function assertOrThrow(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[smoke-d2] 失败：${message}`);
}

async function main(): Promise<void> {
  const demo1 = await prisma.opportunity.findFirstOrThrow({
    where: { externalId: "DEMO-001" },
  });

  // 0. 只复位本链路的 DEMO-001（阶段 / 选商），保证脚本可重复执行
  await prisma.supplierQuote.updateMany({
    where: { opportunityId: demo1.id, isSelected: true },
    data: { isSelected: false, selectedAt: null, selectionReason: null },
  });
  await prisma.opportunity.update({
    where: { id: demo1.id },
    data: { stage: "NEW", selectedQuoteId: null, bidPrice: null, nextDueAt: null },
  });

  // 1. 提交立项（幂等）→ 投标负责人审批
  const created = await createCaseFromNotice({ noticeId: demo1.id });
  assertOrThrow(created.ok, "createCaseFromNotice 应返回 ok");
  if (created.ok && created.data.status === "PENDING") {
    const bidlead = await prisma.user.findFirstOrThrow({
      where: { username: "bidlead" },
    });
    const approved = await approveApproval({
      approvalId: created.data.approvalId,
      actorId: bidlead.id,
    });
    assertOrThrow(approved.ok, "投标负责人审批立项应成功");
    console.log(
      `[smoke-d2] 提交立项并审批通过 approvalId=${created.data.approvalId}`,
    );
  } else if (created.ok) {
    console.log(`[smoke-d2] 已立项 opportunityId=${created.data.opportunityId}`);
  }

  // 2. NEW → SHORTLISTED → SOURCING
  const sourcing = await advanceToSourcing({ opportunityId: demo1.id });
  assertOrThrow(sourcing.ok, "advanceToSourcing 应返回 ok");
  if (sourcing.ok) {
    assertOrThrow(
      sourcing.data.stage === "SOURCING",
      `推进后应到 SOURCING，实际 ${sourcing.data.stage}`,
    );
    console.log(`[smoke-d2] advanceToSourcing stage=${sourcing.data.stage}`);
  }

  // 3. 供应商匹配
  const matched = await matchSuppliers({ opportunityId: demo1.id });
  assertOrThrow(matched.ok, "matchSuppliers 应返回 ok");
  if (matched.ok) {
    const list = matched.data;
    assertOrThrow(list.length >= 5, `候选应 ≥ 5 家，实际 ${list.length}`);
    assertOrThrow(
      list.some((item) => item.supplierCode === "SUP-001"),
      "候选中应包含 SUP-001",
    );
    assertOrThrow(
      !list.some((item) => item.supplierCode === "SUP-010"),
      "黑名单 SUP-010 不应出现在候选中",
    );
    const expired = list.find((item) => item.supplierCode === "SUP-009");
    if (expired) {
      assertOrThrow(expired.credentialExpired, "SUP-009 应标记 credentialExpired");
    }
    const scores = list.map((item) => item.matchScore);
    assertOrThrow(
      scores.every((score, index) => index === 0 || scores[index - 1] >= score),
      "候选应按 matchScore 降序",
    );
    console.log(`[smoke-d2] matchSuppliers 候选=${list.length}`);
    for (const item of list.slice(0, 3)) {
      console.log(
        `  ${item.supplierCode} ${item.name} score=${item.matchScore} reasons=${item.reasons.join(" / ")} missing=${item.missing.join(" / ") || "-"}`,
      );
    }
  }

  // 4. 发送询价（SUP-001 / 002 / 003）
  const suppliers = await prisma.supplier.findMany({
    where: { supplierCode: { in: ["SUP-001", "SUP-002", "SUP-003"] } },
    orderBy: { supplierCode: "asc" },
    select: { id: true, supplierCode: true },
  });
  assertOrThrow(suppliers.length === 3, "SUP-001~003 应存在");

  const inquiry = await createInquiry({
    opportunityId: demo1.id,
    supplierIds: suppliers.map((item) => item.id),
  });
  assertOrThrow(inquiry.ok, "createInquiry 应返回 ok");
  if (inquiry.ok) {
    assertOrThrow(inquiry.data.inquiryCount === 3, "询价供应商应为 3 家");
    assertOrThrow(
      inquiry.data.stage === "SOURCING",
      `询价后阶段应为 SOURCING，实际 ${inquiry.data.stage}`,
    );
    console.log(
      `[smoke-d2] createInquiry inquiryCount=${inquiry.data.inquiryCount} stage=${inquiry.data.stage}`,
    );
  }

  // 5. 报价列表：按 finalCost 升序
  const quotes = await listQuotes({ opportunityId: demo1.id });
  assertOrThrow(quotes.ok, "listQuotes 应返回 ok");
  let quote1Id = "";
  if (quotes.ok) {
    const costs = quotes.data.map((item) => item.finalCost);
    assertOrThrow(quotes.data.length === 3, `报价应 3 条，实际 ${quotes.data.length}`);
    assertOrThrow(
      JSON.stringify(costs) === JSON.stringify([115000, 118000, 121500]),
      `报价应按 finalCost 升序 115000/118000/121500，实际 ${costs.join("/")}`,
    );
    const quote1 = quotes.data.find((item) => item.quoteNo === "QUOTE-001");
    assertOrThrow(Boolean(quote1), "报价列表应含 QUOTE-001");
    quote1Id = quote1?.id ?? "";
    assertOrThrow(quote1?.items.length === 5, "QUOTE-001 应有 5 行明细");
    console.log(
      `[smoke-d2] listQuotes ${quotes.data
        .map((item) => `${item.quoteNo}=${item.finalCost}`)
        .join(", ")}`,
    );
  }

  // 6. 定商：SOURCING → QUOTED → SUPPLIER_SELECTED
  const selected = await selectQuote({ opportunityId: demo1.id, quoteId: quote1Id });
  assertOrThrow(selected.ok, "selectQuote 应返回 ok");
  if (selected.ok) {
    assertOrThrow(
      selected.data.stage === "SUPPLIER_SELECTED",
      `定商后阶段应为 SUPPLIER_SELECTED，实际 ${selected.data.stage}`,
    );
    console.log(
      `[smoke-d2] selectQuote stage=${selected.data.stage} selectedQuoteId=${selected.data.selectedQuoteId}`,
    );
  }

  const detail = await getOpportunity({ id: demo1.id });
  assertOrThrow(detail.ok, "getOpportunity 应返回 ok");
  if (detail.ok) {
    assertOrThrow(detail.data.stage === "SUPPLIER_SELECTED", "商机阶段应为已定商");
    assertOrThrow(
      detail.data.selectedQuoteId === quote1Id,
      "selectedQuoteId 应回写 QUOTE-001",
    );
    assertOrThrow(detail.data.bidPrice === 118000, "bidPrice 应为 118000");
    assertOrThrow(detail.data.selectedQuote?.quoteNo === "QUOTE-001", "选定报价应为 QUOTE-001");
    console.log(
      `[smoke-d2] getOpportunity stage=${detail.data.stage} selected=${detail.data.selectedQuote?.quoteNo} bidPrice=${detail.data.bidPrice}`,
    );
  }

  // 7. 重复 / 切换选商：仍只允许一条 isSelected
  const reselect = await selectQuote({ opportunityId: demo1.id, quoteId: quote1Id });
  assertOrThrow(reselect.ok, "重复选同一报价应幂等成功");
  if (reselect.ok) {
    assertOrThrow(reselect.data.stage === "SUPPLIER_SELECTED", "重复选商阶段应保持已定商");
  }

  if (quotes.ok) {
    const quote2 = quotes.data.find((item) => item.quoteNo === "QUOTE-002");
    const quote3 = quotes.data.find((item) => item.quoteNo === "QUOTE-003");
    assertOrThrow(Boolean(quote2 && quote3), "应存在 QUOTE-002 / QUOTE-003");

    const switched = await selectQuote({
      opportunityId: demo1.id,
      quoteId: quote2!.id,
      reason: "交期更快，切换供应商",
    });
    assertOrThrow(switched.ok, "切换到 QUOTE-002 应成功");
    const afterSwitch = await getOpportunity({ id: demo1.id });
    if (afterSwitch.ok) {
      assertOrThrow(afterSwitch.data.bidPrice === 121500, "切换后 bidPrice 应为 121500");
    }

    const back = await selectQuote({ opportunityId: demo1.id, quoteId: quote1Id });
    assertOrThrow(back.ok, "切回 QUOTE-001 应成功");
    const afterBack = await getOpportunity({ id: demo1.id });
    if (afterBack.ok) {
      assertOrThrow(afterBack.data.bidPrice === 118000, "切回后 bidPrice 应为 118000");
    }

    const selectedCount = await prisma.supplierQuote.count({
      where: { opportunityId: demo1.id, isSelected: true },
    });
    assertOrThrow(selectedCount === 1, `isSelected 只能有 1 条，实际 ${selectedCount}`);
    console.log("[smoke-d2] 选商幂等 / 切换通过，isSelected=1");
  }

  // 8. 日志：询价、定商、阶段流转
  const logs = await listLogs({ bizType: "OPPORTUNITY", bizId: demo1.id });
  assertOrThrow(logs.ok, "listLogs(OPPORTUNITY) 应返回 ok");
  if (logs.ok) {
    const actions = logs.data.items.map((item) => item.action);
    assertOrThrow(actions.includes("quote.create_inquiry"), "缺少询价日志");
    assertOrThrow(actions.includes("opportunity.stage_change"), "缺少阶段流转日志");
  }
  const quoteLogs = await listLogs({ bizType: "QUOTE" });
  assertOrThrow(quoteLogs.ok, "listLogs(QUOTE) 应返回 ok");
  if (quoteLogs.ok) {
    const actions = quoteLogs.data.items.map((item) => item.action);
    assertOrThrow(actions.includes("quote.select"), "缺少定商日志");
    console.log(
      `[smoke-d2] listLogs 询价/阶段/定商记录齐全，最近 actions=${quoteLogs.data.items
        .slice(0, 3)
        .map((item) => item.action)
        .join(", ")}`,
    );
  }

  console.log("[smoke-d2] 全部通过");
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
