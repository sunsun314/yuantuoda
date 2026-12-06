// DEMO_MOCK: 后续替换为 lib/actions/log.ts 的 listLogs。
// 操作日志只追加；before/after 仅保留发生变化的关键字段。

import type { OperationLogItem } from "./types";

const now = Date.now();

function hoursAgo(hours: number): string {
  return new Date(now - hours * 3_600_000).toISOString();
}

const LOGS: OperationLogItem[] = [
  {
    id: "log-1",
    createdAt: hoursAgo(2),
    userName: "张伟",
    action: "quote.update",
    actionLabel: "修改报价",
    bizType: "QUOTE",
    bizId: "1",
    summary: "把供应商「华东劳保」的报价从 123,000 元改为 118,000 元，运费与税费已含",
    beforeJson: { final_cost: 123000, freight_cost: 3000, tax_cost: 6500 },
    afterJson: { final_cost: 118000, freight_cost: 2500, tax_cost: 6200 },
  },
  {
    id: "log-2",
    createdAt: hoursAgo(5),
    userName: "张伟",
    action: "quote.create",
    actionLabel: "录入报价",
    bizType: "QUOTE",
    bizId: "3",
    summary: "录入「南方供应链」报价 115,000 元，交期 15 天",
    afterJson: { final_cost: 115000, lead_days: 15, status: "NORMALIZED" },
  },
  {
    id: "log-3",
    createdAt: hoursAgo(8),
    userName: "张伟",
    action: "opportunity.stage_change",
    actionLabel: "阶段流转",
    bizType: "OPPORTUNITY",
    bizId: "1",
    summary: "DEMO-001 阶段从「已入围」变更为「询价中」",
    beforeJson: { stage: "SHORTLISTED" },
    afterJson: { stage: "SOURCING" },
  },
  {
    id: "log-4",
    createdAt: hoursAgo(26),
    userName: "张伟",
    action: "opportunity.create",
    actionLabel: "立项",
    bizType: "OPPORTUNITY",
    bizId: "1",
    summary: "由标讯 DEMO-001 立项，负责人张伟",
    afterJson: { stage: "NEW", owner_id: 1 },
  },
  {
    id: "log-5",
    createdAt: hoursAgo(30),
    userName: "李静",
    action: "opportunity.parse",
    actionLabel: "标书解析",
    bizType: "OPPORTUNITY",
    bizId: "2",
    summary: "DEMO-002 解析完成，置信度 0.63，缺失 3 项",
    afterJson: { confidence: 0.63, missing: ["材质要求", "表面处理", "验收方式"] },
  },
  {
    id: "log-6",
    createdAt: hoursAgo(33),
    userName: "李静",
    action: "opportunity.ignore",
    actionLabel: "忽略标讯",
    bizType: "OPPORTUNITY",
    bizId: "12",
    summary: "忽略标讯 DEMO-012：AI 分类与主营业务不符",
    beforeJson: { noticeStatus: "NEW" },
    afterJson: { noticeStatus: "IGNORED" },
  },
  {
    id: "log-7",
    createdAt: hoursAgo(48),
    userName: "张伟",
    action: "supplier.qualification_warning",
    actionLabel: "资质预警",
    bizType: "SUPPLIER",
    bizId: "9",
    summary: "供应商「某资质过期厂」营业执照已过期，暂停参与新询价",
    afterJson: { status: "INACTIVE", qualification: "BUSINESS_LICENSE" },
  },
  {
    id: "log-8",
    createdAt: hoursAgo(52),
    userName: "张伟",
    action: "document.generate",
    actionLabel: "生成报价文件",
    bizType: "OPPORTUNITY",
    bizId: "9",
    summary: "DEMO-009 生成报价文件初稿，等待合规自检",
    afterJson: { stage: "DOC_READY", file: "/files/demo/templates/price-sheet.docx" },
  },
  {
    id: "log-9",
    createdAt: hoursAgo(72),
    userName: "李静",
    action: "opportunity.stage_change",
    actionLabel: "阶段流转",
    bizType: "OPPORTUNITY",
    bizId: "5",
    summary: "DEMO-005 阶段从「新建」变更为「询价中」",
    beforeJson: { stage: "NEW" },
    afterJson: { stage: "SOURCING" },
  },
  {
    id: "log-10",
    createdAt: hoursAgo(96),
    userName: "系统",
    action: "demo.seed",
    actionLabel: "初始化演示数据",
    bizType: "SYSTEM",
    bizId: "0",
    summary: "导入 53 条标讯、10 家供应商、3 条报价",
  },
];

export function listLogsMock(params: {
  bizType?: string;
  bizId?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
} = {}): { items: OperationLogItem[]; total: number } {
  let filtered = LOGS;

  if (params.bizType && params.bizType !== "ALL") {
    filtered = filtered.filter((log) => log.bizType === params.bizType);
  }

  if (params.bizId?.trim()) {
    filtered = filtered.filter((log) => log.bizId === params.bizId?.trim());
  }

  if (params.keyword?.trim()) {
    const keyword = params.keyword.trim().toLowerCase();
    filtered = filtered.filter((log) =>
      [log.summary, log.userName, log.actionLabel].join(" ").toLowerCase().includes(keyword),
    );
  }

  const total = filtered.length;
  const pageSize = Math.max(1, params.pageSize ?? 20);
  const page = Math.max(1, params.page ?? 1);
  const start = (page - 1) * pageSize;

  return { items: filtered.slice(start, start + pageSize), total };
}
