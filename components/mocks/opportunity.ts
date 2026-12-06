// DEMO_MOCK: 后续替换为 lib/actions/opportunity.ts 的 getOpportunity。
// 商机与标讯共用同一条 opportunity 记录（seed 契约：opportunity = 53）。

import { getNoticeMock } from "./notices";
import type { NoticeDetail, OpportunityDetail, RequirementLine } from "./types";

const OWNER_BY_EXTERNAL: Record<string, { id: string; name: string; role: string }> = {
  "DEMO-001": { id: "1", name: "张伟", role: "BIDDER" },
  "DEMO-002": { id: "2", name: "李静", role: "MANAGER" },
  "DEMO-003": { id: "1", name: "张伟", role: "BIDDER" },
};

const DEFAULT_OWNER = { id: "1", name: "张伟", role: "BIDDER" };

function requirementsFor(notice: NoticeDetail): RequirementLine[] {
  if (notice.externalId === "DEMO-001") {
    return [
      { lineNo: 1, name: "防护手套", spec: "12 双/包，耐磨涂层", unit: "包", quantity: 200 },
      { lineNo: 2, name: "安全帽", spec: "ABS 材质，带反光条", unit: "顶", quantity: 300 },
      { lineNo: 3, name: "反光背心", spec: "均码，高亮反光条", unit: "件", quantity: 400 },
      { lineNo: 4, name: "防护口罩", spec: "KN95，独立包装", unit: "只", quantity: 2000 },
      { lineNo: 5, name: "劳保鞋", spec: "防砸防刺穿，43 码为主", unit: "双", quantity: 150 },
    ];
  }

  if (notice.externalId === "DEMO-002") {
    return [
      { lineNo: 1, name: "非标件 A", spec: "按图纸 A-01 加工", unit: "套", quantity: 400 },
      { lineNo: 2, name: "非标件 B", spec: "按图纸 B-02 加工", unit: "套", quantity: 500 },
      { lineNo: 3, name: "非标件 C", spec: "按图纸 C-03 加工", unit: "套", quantity: 300 },
      { lineNo: 4, name: "表面处理", spec: "待确认（图纸未标注）", unit: "批", quantity: 1, remark: "缺失项" },
    ];
  }

  if (notice.externalId === "DEMO-003") {
    return [
      { lineNo: 1, name: "办公设备", spec: "台式机、一体机、显示设备等", unit: "批", quantity: 1 },
      { lineNo: 2, name: "安装调试", spec: "含上门安装与网络调试", unit: "项", quantity: 1 },
      { lineNo: 3, name: "运输配送", spec: "送至采购人指定地点", unit: "项", quantity: 1 },
    ];
  }

  return [
    { lineNo: 1, name: notice.category, spec: "详见采购清单", unit: "批", quantity: 1 },
    { lineNo: 2, name: "运输与配送", spec: "送至采购人指定地点", unit: "项", quantity: 1 },
    { lineNo: 3, name: "售后服务", spec: "质保 12 个月", unit: "项", quantity: 1 },
  ];
}

function nextDueFor(notice: NoticeDetail): string | null {
  if (notice.externalId === "DEMO-001") {
    const today = new Date();
    today.setHours(18, 0, 0, 0);
    return today.toISOString();
  }
  if (!notice.bidDeadline) return null;
  const date = new Date(notice.bidDeadline);
  date.setDate(date.getDate() - 2);
  return date.toISOString();
}

function toOpportunity(notice: NoticeDetail): OpportunityDetail {
  return {
    id: notice.id,
    externalId: notice.externalId,
    projectCode: notice.projectCode,
    title: notice.title,
    purchaser: notice.purchaser,
    agency: notice.agency,
    region: notice.region,
    regionCode: notice.regionCode,
    category: notice.category,
    procurementMethod: notice.procurementMethod,
    budgetAmount: notice.budgetAmount,
    publishAt: notice.publishAt,
    bidDeadline: notice.bidDeadline,
    stage: notice.stage,
    owner: OWNER_BY_EXTERNAL[notice.externalId] ?? DEFAULT_OWNER,
    nextDueAt: nextDueFor(notice),
    description: notice.description,
    requirements: requirementsFor(notice),
    parsedFields: notice.parsedJson.fields,
    files: notice.files,
  };
}

export function getOpportunityMock(id: string): OpportunityDetail | null {
  const notice = getNoticeMock(id);
  if (!notice) return null;
  return toOpportunity(notice);
}
