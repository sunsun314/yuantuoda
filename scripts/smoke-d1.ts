/**
 * D1 链路冒烟：标讯列表 → 标讯详情 → 立项 → 商机详情 → 需求行 → 日志。
 *
 * 用法：npx tsx scripts/smoke-d1.ts
 * 说明：会真实写库（立项 / 改需求行 / 写日志），跑完请执行 npm run demo:reset 复位。
 */
import { prisma } from "../lib/db";
import { getNotice, listNotices, createCaseFromNotice } from "../lib/actions/notice";
import { getOpportunity, updateRequirements } from "../lib/actions/opportunity";
import { listLogs } from "../lib/actions/log";
import { approveApproval } from "../lib/actions/approval";

function assertOrThrow(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[smoke-d1] 失败：${message}`);
}

async function main(): Promise<void> {
  // 1. 列表 + 筛选
  const list = await listNotices({ pageSize: 5 });
  assertOrThrow(list.ok, "listNotices 应返回 ok");
  if (list.ok) {
    assertOrThrow(list.data.total === 53, `total 应为 53，实际 ${list.data.total}`);
    assertOrThrow(list.data.items.length === 5, "pageSize 应为 5");
    console.log(
      `[smoke-d1] listNotices total=${list.data.total}，首条=${list.data.items[0]?.externalId} ${list.data.items[0]?.title}`,
    );
  }

  const filtered = await listNotices({
    keyword: "劳保",
    pageSize: 10,
  });
  assertOrThrow(filtered.ok, "筛选应返回 ok");
  if (filtered.ok) {
    console.log(
      `[smoke-d1] 关键词“劳保”命中 ${filtered.data.total} 条（含 DEMO-001：${filtered.data.items.some(
        (item) => item.externalId === "DEMO-001",
      )}）`,
    );
  }

  const demo1 = await prisma.opportunity.findFirstOrThrow({
    where: { externalId: "DEMO-001" },
  });

  // 2. 标讯详情
  const before = await getNotice({ id: demo1.id });
  assertOrThrow(before.ok, "getNotice 应返回 ok");
  if (before.ok) {
    assertOrThrow(before.data.noticeStatus === "NEW", "立项前 noticeStatus 应为 NEW");
    assertOrThrow(before.data.opportunityId === null, "立项前 opportunityId 应为 null");
    assertOrThrow(before.data.parsed?.classification === "SIMPLE", "分类应为 SIMPLE");
    assertOrThrow(before.data.requirements.length === 5, "需求行应为 5 行");
    console.log(
      `[smoke-d1] getNotice ${before.data.externalId} 分类=${before.data.parsed?.classification} 需求行=${before.data.requirements.length} 报价=${before.data.quoteCount}`,
    );
  }

  // 3. 提交立项 → 投标负责人审批
  const submitted = await createCaseFromNotice({ noticeId: demo1.id });
  assertOrThrow(submitted.ok, "createCaseFromNotice 应返回 ok");
  if (submitted.ok) {
    assertOrThrow(
      submitted.data.status === "PENDING",
      "提交立项后状态应为 PENDING",
    );
    assertOrThrow(Boolean(submitted.data.approvalId), "应返回审批 ID");
    console.log(`[smoke-d1] 已提交立项审批 approvalId=${submitted.data.approvalId}`);
  }

  const againPending = await createCaseFromNotice(demo1.id);
  if (againPending.ok) {
    assertOrThrow(
      againPending.data.status === "PENDING",
      "重复提交应幂等返回 PENDING",
    );
  }

  const bidlead = await prisma.user.findFirstOrThrow({
    where: { username: "bidlead" },
  });
  const approvalId = submitted.ok ? submitted.data.approvalId : undefined;
  assertOrThrow(Boolean(approvalId), "缺少审批 ID");
  const approved = await approveApproval({
    approvalId,
    actorId: bidlead.id,
  });
  assertOrThrow(approved.ok, "投标负责人审批应通过");

  const approvedRow = await prisma.opportunity.findUniqueOrThrow({
    where: { id: demo1.id },
  });
  const caseNo = approvedRow.projectCode ?? "";
  assertOrThrow(/^BID-\d{8}-\d{4}$/.test(caseNo), `caseNo 格式不正确：${caseNo}`);
  console.log(`[smoke-d1] 立项审批通过 caseNo=${caseNo}`);

  const again = await createCaseFromNotice(demo1.id);
  assertOrThrow(again.ok, "重复立项应幂等返回 ok");
  if (again.ok) {
    assertOrThrow(again.data.status === "APPROVED", "已立项应返回 APPROVED");
    assertOrThrow(again.data.caseNo === caseNo, "重复立项 caseNo 应一致");
    console.log("[smoke-d1] 重复立项幂等通过");
  }

  const after = await getNotice({ id: demo1.id });
  assertOrThrow(after.ok, "立项后 getNotice 应返回 ok");
  if (after.ok) {
    assertOrThrow(
      after.data.noticeStatus === "PROJECT_CREATED",
      "立项后 noticeStatus 应为 PROJECT_CREATED",
    );
    assertOrThrow(after.data.projectCode === caseNo, "projectCode 应回写 caseNo");
    assertOrThrow(after.data.opportunityId === demo1.id.toString(), "opportunityId 应回填");
    assertOrThrow(after.data.stage === "SHORTLISTED", "立项后阶段应为 SHORTLISTED");
    console.log(
      `[smoke-d1] 立项后 noticeStatus=${after.data.noticeStatus} stage=${after.data.stage} projectCode=${after.data.projectCode}`,
    );
  }

  // 4. 商机详情
  const opportunity = await getOpportunity({ id: demo1.id });
  assertOrThrow(opportunity.ok, "getOpportunity 应返回 ok");
  if (opportunity.ok) {
    assertOrThrow(opportunity.data.quoteCount === 3, "商机报价应为 3 条");
    assertOrThrow(opportunity.data.validQuoteCount === 3, "有效报价应为 3 条");
    assertOrThrow(opportunity.data.requirements.length === 5, "商机需求行应为 5 行");
    assertOrThrow(opportunity.data.stageLabel === "待询价", "阶段中文应为“待询价”");
    console.log(
      `[smoke-d1] getOpportunity stage=${opportunity.data.stage}(${opportunity.data.stageLabel}) 有效报价=${opportunity.data.validQuoteCount} 负责人=${opportunity.data.ownerName}`,
    );
  }

  // 5. 更新需求行（金额服务端重算）
  const updated = await updateRequirements({
    opportunityId: demo1.id,
    lines: [
      { name: "防护手套", spec: "12 双/包，棉线浸胶", unit: "包", qty: 200, unitPrice: 18.5 },
      { name: "安全帽", spec: "ABS 材质，带反光条", unit: "顶", qty: 300, unitPrice: 32 },
      { name: "工作服", spec: "涤棉混纺，长袖", unit: "套", qty: 400, unitPrice: 128 },
    ],
  });
  assertOrThrow(updated.ok, "updateRequirements 应返回 ok");
  const readBack = await getOpportunity({ id: demo1.id });
  if (readBack.ok) {
    assertOrThrow(readBack.data.requirements.length === 3, "需求行应更新为 3 行");
    assertOrThrow(
      readBack.data.requirements[0]?.amount === 3700,
      `金额应服务端重算：200 × 18.5 = 3700，实际 ${readBack.data.requirements[0]?.amount}`,
    );
    console.log(
      `[smoke-d1] updateRequirements 后行数=${readBack.data.requirements.length} 首行金额=${readBack.data.requirements[0]?.amount}`,
    );
  }

  // 非法入参
  const bad = await updateRequirements({
    opportunityId: demo1.id,
    lines: [{ spec: "", name: "" }],
  });
  assertOrThrow(!bad.ok, "空需求行应被拒绝");

  // 6. 日志
  const logs = await listLogs({ bizType: "OPPORTUNITY", bizId: demo1.id });
  assertOrThrow(logs.ok, "listLogs 应返回 ok");
  if (logs.ok) {
    const actions = logs.data.items.map((item) => item.action);
    assertOrThrow(actions.includes("notice.submit_project"), "缺少提交立项日志");
    assertOrThrow(
      actions.includes("approval.project_approved"),
      "缺少立项审批日志",
    );
    assertOrThrow(
      actions.includes("opportunity.update_requirements"),
      "缺少需求行日志",
    );
    console.log(
      `[smoke-d1] listLogs total=${logs.data.total}，actions=${actions.slice(0, 4).join(", ")}`,
    );
  }

  console.log("[smoke-d1] 全部通过");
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
