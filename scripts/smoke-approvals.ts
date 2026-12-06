/**
 * 审批链路冒烟：立项审批 + 最终核价审批。
 * 用法：DATABASE_URL=mysql://user:pass@127.0.0.1:3306/bidops_smoke npx tsx scripts/smoke-approvals.ts
 */
import { prisma } from "../lib/db";
import { createCaseFromNotice } from "../lib/actions/notice";
import { approveApproval } from "../lib/actions/approval";
import { advanceToSourcing, getOpportunity } from "../lib/actions/opportunity";
import { listQuotes, selectQuote } from "../lib/actions/quote";
import { saveCost, submitCostForApproval } from "../lib/actions/cost";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[smoke-approvals] ${message}`);
}

async function main(): Promise<void> {
  const notice = await prisma.opportunity.findFirstOrThrow({
    where: { externalId: "DEMO-001" },
  });
  const bidlead = await prisma.user.findFirstOrThrow({
    where: { username: "bidlead" },
  });

  const submitted = await createCaseFromNotice({ noticeId: notice.id });
  assert(submitted.ok && submitted.data.status === "PENDING", "立项应进入待审批");
  const approvalId = submitted.ok ? submitted.data.approvalId : undefined;
  assert(Boolean(approvalId), "缺少立项审批 ID");

  const approved = await approveApproval({
    approvalId,
    actorId: bidlead.id,
  });
  assert(approved.ok, "立项审批应通过");

  const afterProject = await getOpportunity({ id: notice.id });
  assert(afterProject.ok && afterProject.data.stage === "SHORTLISTED", "审批后应为入围");

  await advanceToSourcing({ opportunityId: notice.id });
  const quotes = await listQuotes({ opportunityId: notice.id });
  assert(quotes.ok && quotes.data.length >= 3, "应有至少 3 条报价");
  const target = quotes.ok ? quotes.data[0] : null;
  assert(Boolean(target), "缺少报价");
  const selected = await selectQuote({
    opportunityId: notice.id,
    quoteId: target!.id,
  });
  assert(selected.ok, "选定报价应成功");

  const saved = await saveCost({
    opportunityId: notice.id,
    goodsCost: 98000,
    freightCost: 4000,
    taxCost: 16000,
    otherCost: 0,
    targetMargin: 0.12,
  });
  assert(saved.ok, "保存成本卡应成功");

  const costSubmitted = await submitCostForApproval({
    opportunityId: notice.id,
  });
  assert(costSubmitted.ok, "提交核价应成功");
  assert(costSubmitted.ok && costSubmitted.data.stage === "VERIFIED", "提交后应为已核实");

  const priceApproved = await approveApproval({
    approvalId: costSubmitted.ok ? costSubmitted.data.approvalId : "",
    actorId: bidlead.id,
  });
  assert(priceApproved.ok, "核价审批应通过");

  const afterPrice = await getOpportunity({ id: notice.id });
  assert(afterPrice.ok && afterPrice.data.stage === "PRICED", "核价后应为已定价");
  assert(afterPrice.ok && Boolean(afterPrice.data.bidPrice), "应写入投标价");

  console.log("[smoke-approvals] 全部通过", {
    project: approved.ok ? approved.data.stage : null,
    price: priceApproved.ok ? priceApproved.data.stage : null,
    bidPrice: afterPrice.ok ? afterPrice.data.bidPrice : null,
  });

  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
