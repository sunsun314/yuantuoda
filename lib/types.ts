/**
 * Demo 数据层公共类型（前后端共用）。
 * 约定：
 * - 主键在 DTO 里统一转成十进制字符串，方便直接用于 URL / JSON；
 * - 金额统一 number（元），只用于展示，计算在服务端；
 * - 时间统一 ISO 字符串（UTC），展示时前端转 Asia/Shanghai。
 */

export type ActionResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: string;
      code?: string;
      /** 提交审批时，还没上传图片的供应商。 */
      missingSuppliers?: Array<{ id: string; name: string }>;
    };

export interface ListResult<T> {
  items: T[];
  total: number;
}

/** 商机阶段（与 docs/demo-contracts.md 第 6 节一致） */
export type Stage =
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

/** 标讯是否已立项（存于 parsedJson.notice.status，不新增列） */
export type NoticeStatus =
  | "NEW"
  | "PROJECT_PENDING"
  | "PROJECT_CREATED"
  | "PROJECT_REJECTED"
  | "IGNORED";

/** 用户角色 */
export type Role = "BIDDER" | "SOURCING" | "BID_LEAD" | "MANAGER" | "ADMIN";

/** 报价状态 */
export type QuoteStatus = "DRAFT" | "RECEIVED" | "NORMALIZED" | "INVALID";

/** 标讯分类结果 */
export type Classification = "SIMPLE" | "COMPLEX" | "UNKNOWN";

export type BizType =
  | "OPPORTUNITY"
  | "SUPPLIER"
  | "QUOTE"
  | "USER"
  | "SKILL"
  | "CATEGORY"
  | "SYSTEM";

// ------------------------------------------------------------
// 标讯解析结果（opportunity.parsed_json）
// ------------------------------------------------------------

export interface ParsedFields {
  /** 投标/报价截止时间，ISO 8601 字符串 */
  bidDeadline?: string | null;
  /** 项目名称 */
  projectName?: string | null;
  projectLocation?: string | null;
  product?: string | null;
  specification?: string | null;
  unit?: string | null;
  quantity?: number | null;
  batch?: string | null;
  delivery?: string | null;
  payment?: string | null;
  /** 付款周期，例如“验收后 30 日”“月结 60 天” */
  paymentCycle?: string | null;
  /** 供货周期，例如“每周三发车”“供货周期 15 天” */
  shippingCycle?: string | null;
  /** 项目联系人 */
  contactName?: string | null;
  /** 项目联系电话 */
  contactPhone?: string | null;
  /** 原文是否提及保证金（投标 / 履约 / 响应等） */
  depositMentioned?: boolean | null;
  /** 保证金金额（元）；无法确定时为 null */
  depositAmount?: number | null;
  /** 是否要求缴纳保证金；明确无需为 false，未提及为 null */
  depositRequired?: boolean | null;
  /** 原文是否提及 CA / 数字证书 / 电子签章 */
  caMentioned?: boolean | null;
  /** 是否要求 CA；明确无需为 false，未提及为 null */
  caRequired?: boolean | null;
  /** 宽限期（含顺延支付期、延期付款宽限期等叫法），例如“交货宽限 7 天” */
  gracePeriod?: string | null;
  /** 原文是否提及竣工验收 */
  completionAcceptanceMentioned?: boolean | null;
  /** 付款周期中折算出的最长天数（1个月按30天、1年按360天） */
  paymentCycleMaxDays?: number | null;
  /** 付款周期是否达到18个月（540天） */
  paymentCycleExceedsLimit?: boolean | null;
  /** 付款条件中是否提及竣工验收/完工 */
  paymentCompletionAcceptanceMentioned?: boolean | null;
  /** 特殊情况，仅人工填写 */
  specialNotes?: string | null;
}

/** 需求行：存于 parsedJson.requirements，由 updateRequirements 维护 */
export interface RequirementLine {
  lineNo: number;
  name: string;
  spec: string;
  unit: string;
  qty: number;
  unitPrice?: number | null;
  amount?: number | null;
  leadDays?: number | null;
  remark?: string | null;
}

/** updateRequirements 入参：允许只传部分字段，服务端补齐并重算金额 */
export interface RequirementDraft {
  lineNo?: number;
  name?: string;
  spec?: string;
  unit?: string;
  qty?: number;
  unitPrice?: number | null;
  amount?: number | null;
  leadDays?: number | null;
  remark?: string | null;
}

/** 标讯侧演示状态，存于 parsedJson.notice */
export interface ParsedNoticeMeta {
  status?: NoticeStatus;
  caseNo?: string | null;
  previousProjectCode?: string | null;
  convertedAt?: string | null;
  convertedBy?: string | null;
  rejectedReason?: string | null;
  /** 最近一次重复标讯附件核对时间（用于核对冷却） */
  lastFileCheckedAt?: string | null;
  /** 爬虫检测到重复标讯但源站补充了附件时记录时间 */
  fileSupplementedAt?: string | null;
  /** 后续补充的文件名列表 */
  fileSupplementNames?: string[];
  /** 过期未完成标讯自动清理附件的时间 */
  filesCleanedAt?: string | null;
}

export interface ScreeningContextCache {
  version: string;
  textHash: string;
  sourceLength: number;
  mode: "DIRECT" | "COMPRESSED";
  keyClauses: string | null;
  summary: string | null;
  paymentClause: string | null;
  model: string | null;
  generatedAt: string;
}

export interface ParsedNotice {
  classification: Classification;
  classificationReason?: string;
  confidence?: number;
  /** AI 筛选结论；缺省时视为未识别 */
  aiScreening?: "PASSED" | "FAILED" | "UNKNOWN";
  /** AI 筛选理由 */
  screeningReason?: string;
  /** 筛选使用的模型或 rule:fallback */
  screeningModel?: string;
  /** 筛选时间 ISO */
  screenedAt?: string;
  /** 筛选来源：AI / RULE */
  screeningSource?: "AI" | "RULE";
  /** 分类使用的模型或 rule:fallback */
  classificationModel?: string;
  /** 分类时间 ISO */
  classifiedAt?: string;
  /** 分类来源：AI / RULE */
  classificationSource?: "AI" | "RULE";
  model?: string;
  parsedAt?: string;
  fields: ParsedFields;
  missing: string[];
  requirements?: RequirementLine[];
  notice?: ParsedNoticeMeta;
  /** 长文档筛选上下文缓存（关键条款摘录 + 分块摘要） */
  screeningContext?: ScreeningContextCache;
}

/** opportunity.files / bid_files 元素 */
export interface DemoFile {
  name: string;
  type: "TENDER" | "QUOTE" | "TEMPLATE" | "OTHER";
  path: string;
  size: number;
}

/** supplier.categories 元素 */
export interface SupplierCategory {
  code: string;
  name: string;
}

/** 品类字典项（category_dict） */
export interface CategoryOption {
  code: string;
  name: string;
}

/** supplier.photos 元素：实体证明照片 */
export interface SupplierPhoto {
  name: string;
  path: string;
  size: number;
}

/** supplier.qualifications 元素 */
export interface SupplierQualification {
  type: string;
  file_path?: string | null;
  number?: string | null;
  expires_at?: string | null;
  verified_at?: string | null;
}

// ------------------------------------------------------------
// 列表 / 详情 DTO
// ------------------------------------------------------------

export interface NoticeListItem {
  id: string;
  externalId: string | null;
  title: string;
  projectCode: string | null;
  /** 招标编号（从标题拆分或采集页提取，立项后仍保留） */
  tenderCode: string | null;
  /** 采集源 code：ccgp / ggzy / gd_zfcg ... */
  source: string;
  /** 采集源展示名：中国政府采购网 / 全国公共资源交易平台 ... */
  sourceLabel: string;
  purchaser: string | null;
  agency: string | null;
  regionCode: string | null;
  regionName: string | null;
  categoryCode: string | null;
  categoryName: string | null;
  budgetAmount: number | null;
  /** 公告/标讯发布时间（采集源实际发布时间，未必等于入库时间） */
  publishAt: string | null;
  bidDeadline: string | null;
  /** 距截止剩余天数，已截止为负数 */
  daysLeft: number | null;
  stage: Stage;
  stageLabel: string;
  noticeStatus: NoticeStatus;
  classification: Classification | null;
  confidence: number | null;
  aiScreening: "PASSED" | "FAILED" | "UNKNOWN";
  isCore: boolean;
  hasFiles: boolean;
  /** 作废时间和最近一次作废原因（仅 ABANDONED 有值） */
  voidedAt?: string | null;
  voidReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NoticeDetail extends NoticeListItem {
  sourceUrl: string | null;
  signupDeadline: string | null;
  openAt: string | null;
  depositRequired: boolean | null;
  caRequired: boolean | null;
  files: DemoFile[];
  /** 源站补充过附件时的时间；为空表示未补充 */
  fileSupplementedAt: string | null;
  /** 已补充附件文件名 */
  fileSupplementNames: string[];
  /** 过期未完成标讯附件清理时间 */
  filesCleanedAt: string | null;
  parsed: ParsedNotice | null;
  aiMissing: string[];
  requirements: RequirementLine[];
  rawText: string | null;
  parseModel: string | null;
  parsedAt: string | null;
  /** 立项后与标讯是同一条记录，这里回填同一个 id，前端可直接跳转 */
  opportunityId: string | null;
  caseNo: string | null;
  ownerId: string | null;
  ownerName: string | null;
  quoteCount: number;
  createdAt: string;
}

export interface SelectedQuoteBrief {
  id: string;
  supplierId: string;
  supplierName: string;
  finalCost: number;
  quotedTotal: number;
  items: QuoteItem[];
}

// ------------------------------------------------------------
// 最终确认卡 / 报价文件 DTO
// ------------------------------------------------------------

/** getCost / saveCost 返回：金额均为元，计算在服务端完成。 */
export interface CostSheet {
  opportunityId: string;
  supplierId: string | null;
  supplierName: string | null;
  quoteId: string | null;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  /** 货值 + 运费 + 税费 + 其他 */
  landedCost: number;
  /** 目标毛利率（利润点追加），非负且不设上限 */
  targetMargin: number;
  /** landedCost * (1 + targetMargin)，保留 2 位 */
  suggestedPrice: number;
  signedAt: string | null;
  signedBy: string | null;
  /** 是否已落库；false 表示由选中报价临时推算，提交核价前需先保存 */
  persisted: boolean;
  /** 待审批的最终核价单 ID；有值时最终确认卡只读 */
  pendingApprovalId: string | null;
}

/** getDocuments 返回：文件 + 当前选用公司 */
export interface DocumentState {
  files: DemoFile[];
  documentCompanyId: string | null;
}

export interface QuoteTemplateItem {
  id: string;
  name: string;
  description: string | null;
  fileName: string;
  filePath: string;
  fileUrl: string;
  fileSize: number;
  uploadedByName: string | null;
  createdAt: string;
  updatedAt: string;
}


export interface OpportunityDetail {
  id: string;
  title: string;
  /** 立项后为 BID-YYYYMMDD-0001，未立项为标讯业务编号 */
  projectCode: string | null;
  /** 招标编号（从标题拆分或采集页提取，立项后仍保留） */
  tenderCode: string | null;
  caseNo: string | null;
  externalId: string | null;
  source: string;
  sourceUrl: string | null;
  purchaser: string | null;
  agency: string | null;
  regionCode: string | null;
  regionName: string | null;
  categoryCode: string | null;
  categoryName: string | null;
  budgetAmount: number | null;
  bidDeadline: string | null;
  daysLeft: number | null;
  publishAt: string | null;
  stage: Stage;
  stageLabel: string;
  noticeStatus: NoticeStatus;
  classification: Classification | null;
  confidence: number | null;
  files: DemoFile[];
  parsed: ParsedNotice | null;
  requirements: RequirementLine[];
  ownerId: string | null;
  ownerName: string | null;
  nextDueAt: string | null;
  selectedQuoteId: string | null;
  selectedQuote: SelectedQuoteBrief | null;
  /** 询价时冻结的物料组；空数组表示这次询价仍按整单 */
  inquiryGroups: Array<{
    groupId: string;
    groupName: string;
    supplierIds: string[];
  }>;
  /** 每个物料组选定的报价；未定完时可能少于组数 */
  groupSelections: Array<{
    groupId: string;
    groupName: string;
    quoteId: string;
    supplierId: string;
    supplierName: string;
    amount: number;
  }>;
  materialTable: MaterialTable | null;
  /** 招标文件报价表列名（按招标表头顺序） */
  quoteColumns: string[];
  bidPrice: number | null;
  /** 报价总数 / 有效报价数（RECEIVED + NORMALIZED） */
  quoteCount: number;
  validQuoteCount: number;
  remark: string | null;
  createdAt: string;
  updatedAt: string;
}

// ------------------------------------------------------------
// 日志 DTO
// ------------------------------------------------------------

export interface LogItem {
  id: string;
  userId: string | null;
  userName: string | null;
  action: string;
  bizType: BizType | string;
  bizId: string | null;
  summary: string | null;
  /** 已 parse 的快照，便于前端直接渲染 */
  before: unknown;
  after: unknown;
  /** 原始 JSON 字符串，便于排查 */
  beforeJson: string | null;
  afterJson: string | null;
  createdAt: string;
}

// ------------------------------------------------------------
// 供应商匹配 DTO（matchSuppliers 返回元素）
// ------------------------------------------------------------

export interface SupplierMatch {
  supplierId: string;
  supplierCode: string | null;
  name: string;
  /** 品类名称列表，已从 supplier.categories 解析 */
  categories: string[];
  /** 覆盖地区码列表，已从 supplier.regions 解析 */
  regions: string[];
  /** 脱敏手机号 / 座机：020****0001 */
  contactPhoneMasked: string | null;
  rating: number | null;
  quoteCount: number;
  dealCount: number;
  /** 0-100，规则算出，越大越匹配 */
  matchScore: number;
  /** 中文匹配理由，如「品类匹配：劳保用品」「覆盖广州」 */
  reasons: string[];
  /** 中文缺失项，如「不覆盖深圳」「资质已过期」 */
  missing: string[];
  blacklisted: boolean;
  credentialExpired: boolean;
}

// ------------------------------------------------------------
// 供应商管理 DTO（/suppliers 列表 + 新增/编辑弹窗）
// ------------------------------------------------------------

/** 供应商类型 */
export type SupplierType = "MANUFACTURER" | "TRADER" | "AGENT" | "OTHER";

/** 供应商状态 */
export type SupplierStatus = "ACTIVE" | "INACTIVE" | "BLACKLISTED";

/** listSuppliers 返回元素 */
export interface SupplierListItem {
  id: string;
  supplierCode: string | null;
  name: string;
  shortName: string | null;
  supplierType: SupplierType;
  regionCode: string | null;
  regionName: string | null;
  province: string | null;
  city: string | null;
  primaryCategory: string | null;
  mainProducts: string | null;
  supplyCategorySummary: string | null;
  contactName: string | null;
  contactPhone: string | null;
  /** 自由文本：微信号、微信昵称、绑定手机等 */
  wechat: string | null;
  /** 实体证明照片，最多 10 张 */
  photos: SupplierPhoto[];
  /** supplier.categories 解析结果 */
  categories: SupplierCategory[];
  /** supplier.regions 解析结果（地区码） */
  regions: string[];
  quoteCount: number;
  dealCount: number;
  rating: number | null;
  blacklisted: boolean;
  status: SupplierStatus;
  remark: string | null;
  /** 有资质记录且任一条 expires_at 已过期 */
  credentialExpired: boolean;
}

/** getSupplier 返回：列表字段 + 详情字段 */
export interface SupplierDetail extends SupplierListItem {
  creditCode: string | null;
  address: string | null;
  paymentTerms: string | null;
  capacity: number | null;
  moq: number | null;
  qualifications: SupplierQualification[];
  createdAt: string;
}

// ------------------------------------------------------------
// 报价 DTO（listQuotes 返回元素）
// ------------------------------------------------------------

/** 报价行项目：对前端输出的驼峰形状 */
export interface QuoteItem {
  lineNo: number;
  name: string;
  spec: string;
  unit: string;
  qty: number;
  unitPrice: number;
  /** 含税出厂价 */
  taxFactoryPrice?: number | null;
  /** 含税运杂费 */
  taxFreightFee?: number | null;
  /** 含税到站价 */
  taxArrivalPrice?: number | null;
  /** 是否含税 */
  taxIncluded?: boolean | null;
  /** 招标报价表的基准价 */
  basePrice: number | null;
  /** 招标报价表的综合费 */
  comprehensiveFee: number | null;
  /** 税率百分比，例如 13 表示 13% */
  taxRate: number | null;
  amount: number;
  remark: string;
  brand: string;
  /** 供应商承诺的明确交货日期，ISO 日期字符串，例如 2026-12-15 */
  deliveryDate: string;
  /** 物料组 id；整单报价为空 */
  groupId?: string | null;
  groupName?: string | null;
  /** 物料表行下标 */
  rowIndex?: number | null;
}

export interface QuoteRecommendationItem extends QuoteSummary {
  score: number;
  reasons: string[];
  recommended: boolean;
}

export type QuoteAdviceSource = "AI" | "RULE";

export interface QuoteAdviceItem {
  quoteId: string;
  /** AI 对该报价的判断：优势、适用场景 */
  reason: string;
  /** 风险或需要确认的点 */
  risk: string | null;
}

export interface QuoteAdvice {
  opportunityId: string;
  recommendedQuoteId: string | null;
  summary: string;
  items: QuoteAdviceItem[];
  source: QuoteAdviceSource;
  model: string | null;
  generatedAt: string;
}

export interface GenerateQuoteAdviceInput {
  opportunityId: IdInput;
  actorId?: IdInput;
}

export interface QuoteSummary {
  id: string;
  supplierId: string;
  supplierName: string;
  /** 含税含运落地成本，比价只看这个 */
  finalCost: number;
  /** 供应商报价总额：分项合计或人工调整后的总额 */
  quotedTotal: number;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  taxIncluded?: boolean | null;
  status: QuoteStatus;
  isSelected: boolean;
  items: QuoteItem[];
}

/** upsertQuote 的报价行入参：兼容驼峰与种子数据的下划线命名 */
export interface QuoteItemInput {
  lineNo?: number;
  line_no?: number;
  name: string;
  spec?: string | null;
  unit?: string | null;
  qty?: number;
  unitPrice?: number;
  unit_price?: number;
  /** 含税出厂价 */
  taxFactoryPrice?: number | null;
  tax_factory_price?: number | null;
  /** 含税运杂费 */
  taxFreightFee?: number | null;
  tax_freight_fee?: number | null;
  /** 含税到站价 */
  taxArrivalPrice?: number | null;
  tax_arrival_price?: number | null;
  /** 是否含税 */
  taxIncluded?: boolean | null;
  tax_included?: boolean | null;
  basePrice?: number | null;
  base_price?: number | null;
  comprehensiveFee?: number | null;
  comprehensive_fee?: number | null;
  /** 税率百分比，例如 13 表示 13% */
  taxRate?: number | null;
  tax_rate?: number | null;
  amount?: number;
  leadDays?: number;
  lead_days?: number;
  remark?: string | null;
  brand?: string | null;
  deliveryDate?: string | null;
  delivery_date?: string | null;
  packageNo?: string | null;
  package_no?: string | null;
  groupId?: string | null;
  group_id?: string | null;
  groupName?: string | null;
  group_name?: string | null;
  rowIndex?: number | null;
  row_index?: number | null;
}

// ------------------------------------------------------------
// 询价沟通清单（AI 生成）
// ------------------------------------------------------------

export type InquiryChecklistPriority = "HIGH" | "MEDIUM" | "LOW";
export type InquiryChecklistSource = "AI" | "RULE";

export interface InquiryChecklistItem {
  id: string;
  /** 确认维度：规格型号 / 数量单位 / 交付 / 验收 / 价格税费 / 包装运输 / 质保售后 / 资质文件 */
  category: string;
  title: string;
  /** 为什么需要确认、未确认的风险 */
  detail: string;
  /** 可直接复制发给供应商的询问话术 */
  question: string;
  priority: InquiryChecklistPriority;
}

export interface InquiryChecklistGroup {
  id: string;
  /** 商品或大类名称；同一商品聚合为一组 */
  title: string;
  /** 需要确认的点，每项一行，页面复制时自动编号 */
  points: string[];
}

export interface InquiryChecklist {
  opportunityId: string;
  summary: string | null;
  /** 新格式：按商品/大类聚合的确认点 */
  groups?: InquiryChecklistGroup[];
  /** 兼容旧格式 */
  items: InquiryChecklistItem[];
  source: InquiryChecklistSource;
  model: string | null;
  generatedAt: string;
}

export interface GenerateInquiryChecklistInput {
  opportunityId: IdInput;
  actorId?: IdInput;
}

// ------------------------------------------------------------
// Action 入参
// ------------------------------------------------------------

export type IdInput = string | number | bigint;

export type NoticeListScope = "ACTIVE" | "VOIDED" | "ALL";

export type DeadlineSort = "deadline_asc" | "deadline_desc";

export interface ListNoticesParams {
  keyword?: string | null;
  /** 标讯状态范围：ACTIVE 正常标讯（默认）/ VOIDED 已作废 / ALL 全部 */
  scope?: NoticeListScope | null;
  /** 2 位省前缀或 6 位地区码（440000 / 44） */
  region?: string | null;
  /** 数据来源 code：ccgp / ggzy / gd_zfcg / crccep / crecgec / daqihui / demo */
  source?: string | null;
  stage?: Stage | "ALL" | null;
  /** AI 分类：SIMPLE / COMPLEX / UNKNOWN */
  classification?: Classification | "ALL" | null;
  /** AI 筛选结果：PASSED / FAILED / UNKNOWN / ALL */
  screening?: "PASSED" | "FAILED" | "UNKNOWN" | "ALL" | null;
  /** 仅看尚未立项、无负责人且仍可报名的标讯 */
  unassignedOnly?: boolean | null;
  /** 截止状态：ACTIVE（默认，未截止）/ EXPIRED / ALL */
  deadline?: NoticeDeadlineFilter | null;
  /** 仅查询已过期标讯（不包含未过期、无截止时间等数据） */
  expiredOnly?: boolean | null;
  /** 截止日期起始（YYYY-MM-DD，按 Asia/Shanghai 自然日，含当天） */
  deadlineFrom?: string | null;
  /** 截止日期结束（YYYY-MM-DD，按 Asia/Shanghai 自然日，含当天） */
  deadlineTo?: string | null;
  /** 发布日期起始（YYYY-MM-DD，按 Asia/Shanghai 自然日，含当天） */
  publishFrom?: string | null;
  /** 发布日期结束（YYYY-MM-DD，按 Asia/Shanghai 自然日，含当天） */
  publishTo?: string | null;
  /** 截止时间排序：未传时沿用默认探测时间倒序 */
  sort?: DeadlineSort | null;
  page?: number | null;
  pageSize?: number | null;
}

export type NoticeDeadlineFilter = "ACTIVE" | "EXPIRED" | "ALL";

/** 标讯详情人工编辑入参：只传需要修改的字段 */
/** AI执行列表项：从入围到文件就绪，且投标截止未过 */
export interface ActiveBidListItem {
  id: string;
  title: string;
  projectCode: string | null;
  tenderCode: string | null;
  externalId: string | null;
  purchaser: string | null;
  stage: Stage;
  stageLabel: string;
  /** 公告/标讯发布时间 */
  publishAt: string | null;
  bidDeadline: string;
  daysLeft: number;
  ownerName: string | null;
  quoteCount: number;
  validQuoteCount: number;
  selectedSupplierName: string | null;
  bidPrice: number | null;
  updatedAt: string;
}

export type BidHistoryStatus =
  | "SUBMITTED"
  | "WON"
  | "LOST"
  | "EXPIRED"
  | "ABANDONED"
  | "FAILED";

export type BidReviewOutcome = "SUCCESS" | "FAILED" | "EXCEPTION";

export interface BidReviewSummary {
  outcome: BidReviewOutcome;
  summary: string | null;
  reviewedByName: string | null;
  updatedAt: string;
}

export interface BidReviewAdviceReport {
  id: string;
  periodStart: string;
  periodEnd: string;
  successCount: number;
  failedCount: number;
  exceptionCount: number;
  feedbackCount: number;
  content: string;
  source: "AI" | "RULE";
  model: string | null;
  generatedByName: string | null;
  createdAt: string;
}

export interface BidHistoryItem {
  id: string;
  title: string;
  projectCode: string | null;
  tenderCode: string | null;
  externalId: string | null;
  purchaser: string | null;
  regionCode: string | null;
  regionName: string | null;
  stage: Stage;
  stageLabel: string;
  historyStatus: BidHistoryStatus;
  bidDeadline: string;
  ownerName: string | null;
  reviewerName: string | null;
  selectedSupplierName: string | null;
  bidPrice: number | null;
  review: BidReviewSummary | null;
  updatedAt: string;
}

export type BidHistoryFilter =
  | "ALL"
  | "SUBMITTED"
  | "WON"
  | "LOST"
  /** 兼容旧筛选参数：按成交反馈是否填写 */
  | "REVIEWED"
  | "UNREVIEWED";

export interface ListBidHistoryParams {
  keyword?: string | null;
  status?: BidHistoryFilter | null;
  /** 执行人：商机负责人 */
  executorId?: string | number | null;
  /** 审核人：立项或核价审批的决定人 */
  reviewerId?: string | number | null;
  /** 投标时间范围：today 表示今日完成投标 */
  bidDate?: "today" | null;
  page?: number | null;
  pageSize?: number | null;
}

export interface HistoryPersonOption {
  id: string;
  name: string;
  roleLabel: string;
}

export type CrawlRunStatus =
  | "RUNNING"
  | "SUCCESS"
  | "PARTIAL"
  | "FAILED"
  | "STOPPED"
  | "NEED_MANUAL_LOGIN";

export interface CrawlRunItem {
  noticeId: string | null;
  externalId: string | null;
  title: string;
  sourceUrl?: string | null;
  /** false 表示扫描到但未入库（如报名弹窗超时跳过）；旧数据缺省视为已入库 */
  stored?: boolean;
  /** 未入库原因 */
  reason?: string | null;
}

export interface CrawlRunListItem {
  id: string;
  source: string;
  sourceLabel: string;
  startedAt: string;
  finishedAt: string | null;
  durationSeconds: number | null;
  status: CrawlRunStatus;
  scannedCount: number;
  newCount: number;
  errorMessage: string | null;
  items: CrawlRunItem[];
  createdAt: string;
}

export type CrawlerLoginMode = "PUBLIC" | "PASSWORD" | "SESSION";

export interface CrawlerConfig {
  source: string;
  baseUrl: string;
  loginMode: CrawlerLoginMode;
  account: string | null;
  password: string | null;
  enabled: boolean;
  scheduleEnabled: boolean;
  intervalMinutes: number;
  dailyStart: string | null;
  dailyEnd: string | null;
  maxItemsPerRun: number;
  note: string | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  updatedAt: string;
}

export interface SaveCrawlerConfigInput {
  source: string;
  baseUrl?: string | null;
  loginMode: CrawlerLoginMode;
  account?: string | null;
  password?: string | null;
  enabled: boolean;
  scheduleEnabled: boolean;
  intervalMinutes: number;
  dailyStart?: string | null;
  dailyEnd?: string | null;
  maxItemsPerRun: number;
  note?: string | null;
  actorId?: IdInput;
}

export interface OrgDailyStatPoint {
  /** YYYY-MM-DD（上海时区） */
  date: string;
  bids: number;
  quotes: number;
  followed: number;
}

export interface OrgDailyStats {
  days: number;
  points: OrgDailyStatPoint[];
  totals: { bids: number; quotes: number; followed: number };
  today: OrgDailyStatPoint;
  /** 每日爬虫新增，按来源拆分；counts 与 points 一一对应 */
  crawlSources: Array<{
    source: string;
    label: string;
    counts: number[];
  }>;
}

export interface PersonalDailyPoint {
  date: string;
  followed: number;
  bids: number;
  quotes: number;
}

export interface PersonalUserStat {
  userId: string;
  name: string;
  role: string;
  points: PersonalDailyPoint[];
  totals: { followed: number; bids: number; quotes: number };
}

export interface PersonalDailyStats {
  days: number;
  userCount: number;
  totals: { followed: number; bids: number; quotes: number };
  perCapita: { followed: number; bids: number; quotes: number };
  users: PersonalUserStat[];
}

/** 案件维度：单个案件的阶段耗时（单位：小时，null 表示尚未到达 / 无样本） */
export interface CaseStageDuration {
  /** 立项审核：PROJECT_CREATE 审批等待 */
  projectReview: number | null;
  /** 核价审核：FINAL_PRICE 审批等待 */
  priceReview: number | null;
  /** 审核合计：立项审核 + 核价审核 */
  review: number | null;
  /** 待询价：立项通过 → 进入询价中 */
  waiting: number | null;
  /** 询价：进入询价中 → 收到报价 */
  inquiry: number | null;
  /** 报价定商：收到报价 → 选定供应商 */
  quote: number | null;
  /** 核实定价：选定供应商 → 已定价（含核价审批） */
  verifyPrice: number | null;
  /** 文件准备：已定价 → 文件就绪 */
  docPrep: number | null;
  /** 投标递交：文件就绪 → 已投标 */
  bid: number | null;
  /** 总周期：立项提交 → 已投标 */
  total: number | null;
}

export interface CaseStageRow {
  opportunityId: string;
  title: string;
  ownerName: string | null;
  stage: string;
  stageLabel: string;
  /** 是否已投标 / 已进入终态 */
  completed: boolean;
  /** 当前阶段已停留小时数；已结束时为 null */
  currentStageHours: number | null;
  /** 当前阶段进入时间（ISO） */
  currentStageSince: string | null;
  projectSubmittedAt: string | null;
  submittedAt: string | null;
  durations: CaseStageDuration;
}

export interface CaseStageAverage {
  key: string;
  label: string;
  hours: number | null;
  sampleCount: number;
}

export interface CaseDimensionStats {
  caseCount: number;
  completedCount: number;
  /** 四个重点指标的平均值（小时） */
  averages: {
    inquiry: number | null;
    quote: number | null;
    review: number | null;
    bid: number | null;
    total: number | null;
  };
  /** 各阶段平均耗时，用于瓶颈分析 */
  stageAverages: CaseStageAverage[];
  /** 当前停留最久的进行中案件 */
  stuckCases: Array<{
    opportunityId: string;
    title: string;
    stageLabel: string;
    hours: number;
  }>;
  cases: CaseStageRow[];
}

export interface BigScreenStageCount {
  stage: Stage;
  label: string;
  count: number;
  /** 占全部在途项目的百分比 */
  percent: number;
}

export interface BigScreenBidItem {
  id: string;
  title: string;
  projectCode: string | null;
  purchaser: string | null;
  regionName: string | null;
  stage: Stage;
  stageLabel: string;
  /** ISO 字符串；无截止时间时为空字符串 */
  bidDeadline: string;
  /** 剩余自然日；无截止时间时为 null，负数表示已逾期 */
  daysLeft: number | null;
  overdue: boolean;
  ownerName: string | null;
  quoteCount: number;
  validQuoteCount: number;
}

export interface BigScreenStats {
  total: number;
  activeCount: number;
  submittedCount: number;
  overdueCount: number;
  dueSoonCount: number;
  validQuoteTotal: number;
  stages: BigScreenStageCount[];
  bids: BigScreenBidItem[];
  generatedAt: string;
}

export interface TriggerCrawlerRunInput {
  actorId?: IdInput;
  source: string;
}

export interface TriggerCrawlerRunResult {
  source: string;
  /** 本次采集日志文件（相对项目根目录） */
  logFile: string;
  startedAt: string;
}

export interface ListCrawlRunsParams {
  actorId: IdInput;
  source?: string | null;
  status?: CrawlRunStatus | "ALL" | null;
  page?: number | null;
  pageSize?: number | null;
}

export interface UserListItem {
  id: string;
  username: string;
  displayName: string;
  role: string;
  status: number;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ListUsersParams {
  actorId: IdInput;
  keyword?: string | null;
  role?: string | null;
  status?: "ALL" | "ACTIVE" | "DISABLED" | null;
  page?: number | null;
  pageSize?: number | null;
}

export interface CreateUserInput {
  actorId: IdInput;
  username: string;
  displayName: string;
  role: string;
  password: string;
  status?: number;
}

export interface UpdateUserInput {
  actorId: IdInput;
  id: IdInput;
  username?: string;
  displayName?: string;
  role?: string;
  status?: number;
}

export interface ResetPasswordInput {
  actorId: IdInput;
  id: IdInput;
  password: string;
}

export interface DeleteUserInput {
  actorId: IdInput;
  id: IdInput;
}

export interface ListActiveBidsParams {
  keyword?: string | null;
  stage?: Stage | "ALL" | null;
  /** 当前跟进人：用户 ID 或 UNASSIGNED（未分配） */
  ownerId?: string | number | "UNASSIGNED" | null;
  /** 截止日期起始（YYYY-MM-DD，按 Asia/Shanghai 自然日，含当天） */
  deadlineFrom?: string | null;
  /** 截止日期结束（YYYY-MM-DD，按 Asia/Shanghai 自然日，含当天） */
  deadlineTo?: string | null;
  /** 发布日期起始（YYYY-MM-DD，按 Asia/Shanghai 自然日，含当天） */
  publishFrom?: string | null;
  /** 发布日期结束（YYYY-MM-DD，按 Asia/Shanghai 自然日，含当天） */
  publishTo?: string | null;
  /** 截止时间排序：默认升序 */
  sort?: DeadlineSort | null;
  page?: number | null;
  pageSize?: number | null;
}

export interface CreateManualNoticeInput {
  title: string;
  tenderCode?: string | null;
  purchaser?: string | null;
  agency?: string | null;
  regionCode?: string | null;
  categoryCode?: string | null;
  budgetAmount?: number | null;
  publishAt?: string | null;
  signupDeadline?: string | null;
  bidDeadline?: string | null;
  openAt?: string | null;
  sourceUrl?: string | null;
  depositRequired?: boolean | null;
  caRequired?: boolean | null;
  classification?: Classification;
  classificationReason?: string | null;
  fields?: Record<string, string>;
  requirements?: RequirementDraft[];
  rawText?: string | null;
  files?: Array<{
    name: string;
    path: string;
    size?: number;
    type?: DemoFile["type"];
  }>;
  actorId?: IdInput;
}

export interface UpdateNoticeInput {
  id: IdInput;
  title?: string;
  projectCode?: string | null;
  tenderCode?: string | null;
  purchaser?: string | null;
  agency?: string | null;
  regionCode?: string | null;
  budgetAmount?: number | null;
  publishAt?: string | null;
  signupDeadline?: string | null;
  bidDeadline?: string | null;
  openAt?: string | null;
  sourceUrl?: string | null;
  depositRequired?: boolean | null;
  caRequired?: boolean | null;
  categoryCode?: string | null;
  classification?: Classification;
  /** AI 筛选结果：可在标讯编辑弹窗中人工调整 */
  aiScreening?: "PASSED" | "FAILED" | "UNKNOWN";
  classificationReason?: string | null;
  fields?: Partial<ParsedFields>;
  missing?: string[];
  requirements?: RequirementDraft[];
  actorId?: IdInput;
}

/** writeLog 入参：所有写操作都要落一条 operation_log */
export interface LogEntryInput {
  userId?: IdInput | null;
  userName?: string | null;
  action: string;
  bizType: BizType;
  bizId?: IdInput | null;
  summary?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
}

export interface Actor {
  id: string | null;
  name: string;
}

/** createCaseFromNotice 返回 */
export interface CreateCaseResult {
  /** PENDING：已提交投标负责人审批；APPROVED：已存在项目 */
  status: "PENDING" | "APPROVED";
  approvalId?: string;
  opportunityId?: string;
  caseNo?: string;
  created?: boolean;
}

export type ApprovalType = "PROJECT_CREATE" | "FINAL_PRICE";
export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface ApprovalRawQuoteItem {
  lineNo: number;
  name: string;
  spec: string;
  unit: string;
  qty: number;
  unitPrice: number;
  taxFactoryPrice?: number | null;
  taxFreightFee?: number | null;
  taxArrivalPrice?: number | null;
  taxIncluded?: boolean | null;
  taxRate: number | null;
  amount: number;
  remark: string;
  brand?: string;
  deliveryDate?: string;
  groupName?: string | null;
}

/** 核价/审批「报价信息」中的一条供应商报价 */
export interface ApprovalRawQuote {
  id: string;
  supplierId: string;
  supplierName: string;
  quotedTotal: number;
  finalCost: number;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  taxIncluded: boolean | null;
  status: string;
  /** 是否被当前供应商组合/整单选中 */
  isSelected: boolean;
  /** 分组询价时，该报价被选中的物料组名称 */
  selectedGroups: string[];
  /** 是否已随核价单提交审核；仅选中且提交审核的记录整行标绿 */
  submittedForReview: boolean;
  items: ApprovalRawQuoteItem[];
}

export interface ApprovalRawInfo {
  tender: {
    title: string;
    purchaser: string | null;
    tenderCode: string | null;
    projectCode: string | null;
    regionName: string | null;
    categoryName: string | null;
    publishAt: string | null;
    bidDeadline: string | null;
    fields: Record<string, string>;
    productColumns: string[];
    productRows: string[][];
    files: Array<{ name: string; path: string; size: number }>;
  };
  quote: {
    supplierName: string | null;
    groups: Array<{ groupName: string; supplierName: string; amount: number }>;
    items: ApprovalRawQuoteItem[];
  } | null;
  /** 该标讯询价阶段录入的全部公司报价（按公司排布） */
  quotes: ApprovalRawQuote[];
  price: {
    goodsCost: number;
    freightCost: number;
    taxCost: number;
    otherCost: number;
    landedCost: number;
    targetMargin: number;
    suggestedPrice: number;
  } | null;
}

export interface ApprovalListItem {
  id: string;
  opportunityId: string;
  type: ApprovalType;
  status: ApprovalStatus;
  title: string;
  purchaser: string | null;
  requestedByName: string | null;
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  /** 最终确认卡关联的目标毛利率推荐理由 */
  marginAdviceReason?: string | null;
  rawInfo?: ApprovalRawInfo | null;
  payload: unknown;
}

export interface ListApprovalsParams {
  actorId: IdInput;
  type?: ApprovalType | "ALL" | null;
  status?: ApprovalStatus | "ALL" | null;
  page?: number | null;
  pageSize?: number | null;
}

export interface ListLogsParams {
  bizType?: BizType | string | null;
  bizId?: IdInput | null;
  userId?: IdInput | null;
  action?: string | null;
  keyword?: string | null;
  page?: number | null;
  pageSize?: number | null;
}

// ------------------------------------------------------------
// 供应商管理 Action 入参 / 出参
// ------------------------------------------------------------

export interface ListSuppliersParams {
  /** 匹配 name / shortName / supplierCode / contactName */
  keyword?: string | null;
  status?: SupplierStatus | "ALL" | null;
  page?: number | null;
  pageSize?: number | null;
}

/** createSupplier / updateSupplier 入参主体 */
export interface SupplierInput {
  name: string;
  shortName?: string | null;
  supplierType: SupplierType;
  creditCode?: string | null;
  regionCode?: string | null;
  province?: string | null;
  city?: string | null;
  primaryCategory?: string | null;
  mainProducts?: string | null;
  supplyCategorySummary?: string | null;
  address?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  wechat?: string | null;
  photos?: SupplierPhoto[];
  categories: SupplierCategory[];
  regions: string[];
  capacity?: number | null;
  moq?: number | null;
  paymentTerms?: string | null;
  quoteCount?: number | null;
  dealCount?: number | null;
  rating?: number | null;
  remark?: string | null;
}

/** updateSupplier({ id, ...input }) */
export interface SupplierInputWithId extends SupplierInput {
  id: IdInput;
  actorId?: IdInput;
}

export interface SetSupplierBlacklistInput {
  id: IdInput;
  blacklisted: boolean;
  /** 非空时追加到 remark（保留历史） */
  reason?: string | null;
  actorId?: IdInput;
}

export interface DeleteSupplierInput {
  id: IdInput;
  actorId?: IdInput;
}

export interface SupplierImportResult {
  created: number;
  updated: number;
  skipped: number;
  errors: string[];
}

/** listSuppliers 返回 */
export type ListSuppliersResult = ListResult<SupplierListItem>;

/** createSupplier 返回（编号可用 getSupplier 回查） */
export interface CreateSupplierResult {
  id: string;
}

/** updateSupplier 返回 */
export interface UpdateSupplierResult {
  id: string;
}

/** setSupplierBlacklist 返回 */
export interface SetSupplierBlacklistResult {
  id: string;
  blacklisted: boolean;
  status: SupplierStatus;
}

/** deleteSupplier 返回 */
export interface DeleteSupplierResult {
  id: string;
}

// ------------------------------------------------------------
// 匹配 / 询价 / 报价 Action 入参与出参
// ------------------------------------------------------------

export interface MatchSuppliersInput {
  opportunityId: IdInput;
  actorId?: IdInput;
}

export interface RecommendSuppliersWithAiInput {
  opportunityId: IdInput;
  actorId?: IdInput;
}

export interface CreateInquiryInput {
  opportunityId: IdInput;
  supplierIds: IdInput[];
  /** 按物料组勾选；有值时只为每家供应商预填其被选中的组 */
  groups?: Array<{ groupId: string; supplierIds: IdInput[] }>;
  reason?: string | null;
  actorId?: IdInput;
}

export interface ListQuotesInput {
  opportunityId: IdInput;
}

export interface UpsertQuoteInput {
  opportunityId: IdInput;
  supplierId: IdInput;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  leadDays?: number | null;
  validUntil?: string | Date | null;
  paymentTerms?: string | null;
  items?: QuoteItemInput[] | null;
  /** 分项合计或人工调整后的报价总额；不传时按分项/finalCost 推导 */
  quotedTotal?: number | null;
  status?: QuoteStatus | null;
  /** 询价轮次，默认 1 */
  round?: number | null;
  /** 无明细时的含税到站总价 */
  taxArrivalPrice?: number | null;
  /** 是否含税 */
  taxIncluded?: boolean | null;
  actorId?: IdInput;
}

export interface SelectQuoteInput {
  opportunityId: IdInput;
  quoteId: IdInput;
  reason?: string | null;
  actorId?: IdInput;
}

/** 撤回最终核价审批结果，允许投标负责人在完成投递前重新修改并审批 */
export interface ReopenFinalPriceApprovalInput {
  opportunityId: IdInput;
  reason: string;
  actorId?: IdInput;
}

export interface ReopenFinalPriceApprovalResult {
  opportunityId: string;
  stage: "VERIFIED";
}

/** 核价审批阶段：投标负责人录入新报价并重新组合/采用报价 */
export interface LeadApprovalQuoteAdjustInput {
  opportunityId: IdInput;
  actorId?: IdInput;
  /** 可选：新增一条报价（不会覆盖询价阶段已有报价） */
  newQuote?: {
    supplierId: IdInput;
    items: QuoteItemInput[];
    quotedTotal?: number | null;
    taxIncluded?: boolean | null;
  } | null;
  /** 分组询价：每个物料组选择 quoteId；新报价使用 "__NEW__" */
  picks?: Array<{ groupId: string; quoteId: string }>;
  /** 非分组询价：整单采用某个 quoteId 或 "__NEW__" */
  selectedQuoteId?: string | null;
}

export interface LeadApprovalQuoteAdjustResult {
  opportunityId: string;
  stage: Stage;
  newQuoteId: string | null;
  cost: {
    goodsCost: number;
    freightCost: number;
    taxCost: number;
    otherCost: number;
    landedCost: number;
    targetMargin: number;
    suggestedPrice: number;
  };
}

export interface TransitionInput {
  opportunityId: IdInput;
  to: Stage;
  reason?: string | null;
  actorId?: IdInput;
}

/** 恢复已作废标讯：仅投标负责人/管理员可操作。 */
export interface RestoreVoidedNoticeInput {
  noticeId: IdInput;
  actorId?: IdInput;
}

export interface RestoreVoidedNoticeResult {
  /** 恢复后的标讯阶段（优先还原作废前阶段，缺失时回落到 NEW） */
  stage: Stage;
}

export interface AdvanceToSourcingInput {
  opportunityId: IdInput;
  actorId?: IdInput;
}

// ------------------------------------------------------------
// 最终确认卡 / 报价文件 Action 入参与出参
// ------------------------------------------------------------

export interface GetCostInput {
  opportunityId: IdInput;
  actorId?: IdInput;
}

export interface SaveCostInput {
  opportunityId: IdInput;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  /** 非负，不设上限（按成本追加利润点） */
  targetMargin: number;
  actorId?: IdInput;
}

export interface SignCostInput {
  opportunityId: IdInput;
  actorId?: IdInput;
}

export interface SignCostResult {
  stage: Stage;
  /** 签署时间 ISO 字符串 */
  signedAt: string;
}

export interface GenerateDocumentInput {
  opportunityId: IdInput;
  /** 生成报价文件时使用的投标公司 */
  companyId: IdInput;
  /** 可选：使用固定报价模板生成；不传时按招标 Word 原件生成 */
  templateId?: IdInput | null;
  actorId?: IdInput;
}

export interface GenerateDocumentResult {
  fileUrl: string;
  fileName: string;
  generatedAt: string;
}

export interface GetDocumentsInput {
  opportunityId: IdInput;
}

/** getDocuments 出参 */
export type GetDocumentsResult = DocumentState;

export interface CreateInquiryResult {
  inquiryCount: number;
  stage: Stage;
}

export interface SelectQuoteResult {
  stage: Stage;
  selectedQuoteId: string;
}

export interface UpsertQuoteResult {
  quoteId: string;
}

export interface TransitionResult {
  stage: Stage;
}

// ------------------------------------------------------------
// 公司主体（管理智能仓）
// ------------------------------------------------------------

export interface NoticeClassificationResult {
  noticeId: string;
  classification: Classification;
  reason: string;
  confidence: number;
  source: "AI" | "RULE";
  model: string;
  classifiedAt: string;
}

export interface NoticeScreeningResult {
  noticeId: string;
  status: "PASSED" | "FAILED" | "UNKNOWN";
  reason: string;
  confidence: number;
  source: "AI" | "RULE";
  model: string;
  screenedAt: string;
}

export type CompanyStatus = "ACTIVE" | "INACTIVE";

export interface CompanyItem {
  id: string;
  name: string;
  shortName: string | null;
  creditCode: string | null;
  legalPerson: string | null;
  address: string | null;
  contactName: string | null;
  contactPhone: string | null;
  status: CompanyStatus;
  remark: string | null;
  /** 公司公章存储键 */
  sealPath: string | null;
  /** 公司公章访问地址 */
  sealUrl: string | null;
  sealName: string | null;
  sealSize: number | null;
  /** 营业执照图片 */
  businessLicensePath: string | null;
  businessLicenseUrl: string | null;
  businessLicenseName: string | null;
  businessLicenseSize: number | null;
  /** 公司银行账户图片 */
  bankAccountPath: string | null;
  bankAccountUrl: string | null;
  bankAccountName: string | null;
  bankAccountSize: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ListCompaniesParams {
  actorId: IdInput;
  keyword?: string | null;
  status?: "ALL" | CompanyStatus | null;
  page?: number | null;
  pageSize?: number | null;
}

export interface CreateCompanyInput {
  actorId: IdInput;
  name: string;
  shortName?: string | null;
  creditCode?: string | null;
  legalPerson?: string | null;
  address?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  status?: CompanyStatus | null;
  remark?: string | null;
  /** 公章存储键 */
  sealPath?: string | null;
  sealName?: string | null;
  sealSize?: number | null;
  /** 营业执照图片 */
  businessLicensePath?: string | null;
  businessLicenseName?: string | null;
  businessLicenseSize?: number | null;
  /** 公司银行账户图片 */
  bankAccountPath?: string | null;
  bankAccountName?: string | null;
  bankAccountSize?: number | null;
}

export interface UpdateCompanyInput extends CreateCompanyInput {
  id: IdInput;
}

export interface DeleteCompanyInput {
  actorId: IdInput;
  id: IdInput;
}

/** 业务员生成报价文件时的公司选项（只读） */
export interface CompanyOption {
  id: string;
  name: string;
  shortName: string | null;
  creditCode: string | null;
  legalPerson: string | null;
  address: string | null;
  contactName: string | null;
  contactPhone: string | null;
  sealUrl: string | null;
}

export interface ListCompanyOptionsParams {
  actorId?: IdInput;
}

// ------------------------------------------------------------
// 招标附件表格（物料 / 报价表）
// ------------------------------------------------------------

/** 产品明细行分组（立项前拆单用） */
export interface MaterialGroup {
  id: string;
  name: string;
  rowIndexes: number[];
}

export type MaterialGroupsSource = "AI" | "RULE" | "USER";

export interface MaterialTableItem {
  /** 分组 */
  groupId: string;
  groupName: string;
  /** 序号 */
  lineNo: string;
  /** 标的名称 */
  name: string;
  /** 产品细节：规格型号 / 材质 / 技术标准等 */
  detail: string;
  /** 单位 */
  unit: string;
  /** 数量 */
  qty: string;
  /** 验收方式 */
  acceptanceMethod: string;
  /** 备注 */
  remark: string;
}

export interface MaterialTable {
  id: string;
  /** 标准化后的产品明细（标准存储字段） */
  items?: MaterialTableItem[];
  columns: string[];
  rows: string[][];
  summaryRow: string[] | null;
  sourceFile: string;
  tableIndex: number;
  page: number | null;
  score: number;
  extractedAt: string;
  /** @deprecated 历史表级验收方式，仅用于读取时下沉到每一行；新数据不再保留该字段 */
  acceptanceMethod?: string | null;
  /** 行分组：AI 预分组 + 人工调整后保存 */
  groups?: MaterialGroup[];
  groupsSource?: MaterialGroupsSource | null;
  groupsSavedAt?: string | null;
  groupsModel?: string | null;
}

export type MaterialSourceType = "doc" | "docx" | "pdf" | "xls" | "xlsx" | "zip" | "mixed";

export interface MaterialExtractionFile {
  name: string;
  type: string;
  pages: number;
  tables: number;
  textLength: number;
  textPreview?: string;
  warnings: string[];
  error?: string | null;
}

export interface MaterialExtraction {
  sourceType: MaterialSourceType;
  files: MaterialExtractionFile[];
  tables: MaterialTable[];
  selectedTableId: string | null;
  warnings: string[];
  extractedAt: string;
  reconciledAt?: string | null;
  reconcileModel?: string | null;
  reconcileConfidence?: number | null;
  conflicts?: string[];
}
