// DEMO_MOCK: 前端临时数据契约。后端 lib/actions 就绪后整体替换，页面只依赖这里的类型形状。
// 字段与 docs/demo-contracts.md 第 4 节对齐；金额单位：元。

export type OpportunityStage =
  | "NEW"
  | "SHORTLISTED"
  | "SOURCING"
  | "QUOTED"
  | "SUPPLIER_SELECTED"
  | "VERIFIED"
  | "PRICED"
  | "DOC_READY"
  | "SUBMITTED"
  | "WON"
  | "LOST"
  | "ABANDONED"
  | "FAILED";

export type QuoteStatus = "DRAFT" | "RECEIVED" | "NORMALIZED" | "INVALID" | "SELECTED";

export type Classification = "SIMPLE" | "COMPLEX" | "UNKNOWN";

export type DemoFileType = "TENDER" | "QUOTE" | "BID_DOC" | "TEMPLATE" | "OTHER";

export interface DemoFile {
  name: string;
  type: DemoFileType;
  path: string;
  size: number;
}

export interface ParsedJson {
  classification: Classification;
  classificationReason: string;
  /** 0–1 */
  confidence: number;
  aiScreening?: "PASSED" | "FAILED";
  fields: Record<string, string>;
  missing: string[];
  /** DEMO_MOCK 附加：字段对应的公告原文摘录，用于左右对照 */
  fieldSources?: Record<string, string>;
}

export interface NoticeListItem {
  /** 商机主键（数字字符串），立项后进入 /opportunities/[id] */
  id: string;
  /** 业务编号 DEMO-001，路由 /notices/[externalId] */
  externalId: string;
  /** 采集源 code 与展示名 */
  source: string;
  sourceLabel: string;
  projectCode: string;
  title: string;
  purchaser: string;
  agency: string;
  region: string;
  regionCode: string;
  category: string;
  categoryCode?: string;
  budgetAmount: number | null;
  publishAt: string;
  signupDeadline: string;
  bidDeadline: string;
  stage: OpportunityStage;
  opportunityId: string;
  noticeStatus?: "NEW" | "PROJECT_PENDING" | "PROJECT_CREATED" | "PROJECT_REJECTED" | "IGNORED";
  /** AI 解析出的分类：SIMPLE / COMPLEX / UNKNOWN */
  classification?: Classification | null;
  /** AI 解析置信度 0–1 */
  confidence?: number | null;
  /** AI 筛选结论 */
  aiScreening?: "PASSED" | "FAILED";
  /** 是否附带招标文件 */
  hasFiles?: boolean;
}

export interface NoticeDetail extends NoticeListItem {
  sourceUrl?: string | null;
  description: string;
  openAt?: string;
  depositRequired?: boolean | null;
  caRequired?: boolean | null;
  requirements?: RequirementLine[];
  procurementMethod: string;
  files: DemoFile[];
  parsedJson: ParsedJson;
  parsedAt: string;
  parseModel: string;
  rawText: string;
}

export interface RequirementLine {
  lineNo: number;
  name: string;
  spec: string;
  unit: string;
  quantity: number;
  remark?: string;
}

export interface OpportunityOwner {
  id: string;
  name: string;
  role: string;
}

export interface OpportunityDetail {
  id: string;
  externalId: string;
  projectCode: string;
  title: string;
  purchaser: string;
  agency: string;
  region: string;
  regionCode: string;
  category: string;
  categoryCode?: string;
  procurementMethod: string;
  budgetAmount: number | null;
  publishAt: string;
  bidDeadline: string;
  stage: OpportunityStage;
  owner: OpportunityOwner;
  nextDueAt: string | null;
  description: string;
  requirements: RequirementLine[];
  parsedFields: Record<string, string>;
  files: DemoFile[];
}

export interface OperationLogItem {
  id: string;
  createdAt: string;
  userName: string;
  action: string;
  actionLabel: string;
  bizType: string;
  bizId: string;
  summary: string;
  beforeJson?: Record<string, unknown>;
  afterJson?: Record<string, unknown>;
}
