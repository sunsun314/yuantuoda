// DEMO_MOCK: 后续替换为 lib/actions/notice.ts 的 listNotices / getNotice。
// 53 条标讯 = 3 条核心（DEMO-001~003）+ 50 条背景，字段与 docs/demo-contracts.md 第 4/8 节一致。

import type {
  Classification,
  DemoFile,
  NoticeDetail,
  NoticeListItem,
  OpportunityStage,
  ParsedJson,
} from "./types";

const DAY_MS = 86_400_000;

const BASE = new Date();
BASE.setHours(9, 0, 0, 0);

function isoAt(offsetDays: number, hour = 17, minute = 0): string {
  const date = new Date(BASE.getTime() + offsetDays * DAY_MS);
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
}

export const PARSE_FIELD_LABELS: Array<{ key: string; label: string }> = [
  { key: "projectLocation", label: "项目地点" },
  { key: "product", label: "采购品类" },
  { key: "specification", label: "规格要求" },
  { key: "unit", label: "计量单位" },
  { key: "quantity", label: "数量" },
  { key: "batch", label: "供货批次" },
  { key: "delivery", label: "交付时间" },
  { key: "acceptance", label: "验收方式" },
  { key: "payment", label: "付款方式" },
];

export function fieldLabel(key: string): string {
  return PARSE_FIELD_LABELS.find((field) => field.key === key)?.label ?? key;
}

export const CLASSIFICATION_LABELS: Record<Classification, string> = {
  SIMPLE: "简单",
  COMPLEX: "复杂",
  UNKNOWN: "未识别",
};

// ---------------------------------------------------------------------------
// 核心标讯
// ---------------------------------------------------------------------------

const CORE_001_FILES: DemoFile[] = [
  { name: "DEMO-001.pdf", type: "TENDER", path: "/files/demo/DEMO-001.pdf", size: 248_000 },
];

const CORE_001_PARSED: ParsedJson = {
  classification: "SIMPLE",
  classificationReason: "标准劳保用品，规格清单完整，可按目录价直接询价",
  confidence: 0.92,
  fields: {
    projectLocation: "广东省广州市",
    product: "劳保用品",
    specification: "详见采购清单",
    unit: "批",
    quantity: "1",
    batch: "一次性供货",
    delivery: "合同签订后 15 日内",
    acceptance: "按国家标准验收",
    payment: "验收合格后 30 日内付款",
  },
  missing: [],
  fieldSources: {
    projectLocation: "项目地点：广州市番禺区",
    product: "采购内容：劳保用品一批（详见采购清单）",
    specification: "规格型号：详见采购清单",
    unit: "计量单位：批",
    quantity: "数量：1 批",
    batch: "供货方式：一次性供货",
    delivery: "交货期：合同签订后 15 日内",
    acceptance: "验收标准：按国家标准验收",
    payment: "付款方式：验收合格后 30 日内付款",
  },
};

const CORE_001: NoticeDetail = {
  id: "1",
  externalId: "DEMO-001",
  source: "ccgp",
  sourceLabel: "中国政府采购网",
  projectCode: "DEMO-001",
  title: "某单位劳保用品采购",
  purchaser: "广州市番禺区某应急管理局",
  agency: "广东中正招标代理有限公司",
  region: "广东省广州市",
  regionCode: "440100",
  category: "劳保用品",
  budgetAmount: 150_000,
  publishAt: isoAt(-3, 9, 30),
  signupDeadline: isoAt(4, 17),
  bidDeadline: isoAt(7, 17),
  stage: "SOURCING",
  opportunityId: "1",
  procurementMethod: "公开招标",
  description:
    "采购劳保手套、安全帽、反光背心、防护口罩等一批，用于一线作业人员年度劳保更换。",
  files: CORE_001_FILES,
  parsedJson: CORE_001_PARSED,
  parsedAt: isoAt(-3, 10, 12),
  parseModel: "bid-parse-v0.2（预置结果）",
  rawText: `某单位劳保用品采购项目 招标公告

项目编号：DEMO-001
采购人：广州市番禺区某应急管理局
采购方式：公开招标
预算金额：150,000.00 元

一、采购内容
劳保用品一批，详见采购清单。
计量单位：批；数量：1 批。
供货方式：一次性供货。
交货期：合同签订后 15 日内。
验收标准：按国家标准验收。
付款方式：验收合格后 30 日内付款。

二、供应商资格要求
1. 具有独立承担民事责任的能力；
2. 具有劳保用品生产或销售相关资质；
3. 近三年内无重大违法记录。

三、投标与开标
投标截止时间及开标时间以采购平台公告为准。`,
};

const CORE_002_PARSED: ParsedJson = {
  classification: "COMPLEX",
  classificationReason: "附图纸的非标件，材质与表面处理未在公告中明确，需人工复核",
  confidence: 0.63,
  fields: {
    projectLocation: "广东省佛山市",
    product: "非标件加工",
    specification: "按图纸加工（3 种规格）",
    unit: "套",
    quantity: "1200",
    batch: "分两批供货",
    delivery: "合同签订后 30 日内",
  },
  missing: ["材质要求", "表面处理", "验收方式"],
  fieldSources: {
    projectLocation: "项目地点：佛山市顺德区",
    product: "采购内容：非标件加工（附图纸）",
    specification: "加工要求：按图纸加工，共 3 种规格",
    unit: "计量单位：套",
    quantity: "数量：1200 套",
    batch: "供货安排：分两批供货",
    delivery: "交货期：合同签订后 30 日内",
  },
};

const CORE_002: NoticeDetail = {
  id: "2",
  externalId: "DEMO-002",
  source: "gd_zfcg",
  sourceLabel: "广东省政府采购网",
  projectCode: "DEMO-002",
  title: "某厂非标件加工（附图纸）",
  purchaser: "佛山市某机械制造有限公司",
  agency: "佛山华信工程咨询有限公司",
  region: "广东省佛山市",
  regionCode: "440600",
  category: "非标件加工",
  budgetAmount: 860_000,
  publishAt: isoAt(-2, 10),
  signupDeadline: isoAt(9, 17),
  bidDeadline: isoAt(14, 17),
  stage: "NEW",
  opportunityId: "2",
  procurementMethod: "邀请招标",
  description:
    "按甲方图纸加工三种规格非标件，含材料、加工、表面处理与运输，分两批交付。",
  files: [{ name: "DEMO-002.pdf", type: "TENDER", path: "/files/demo/DEMO-002.pdf", size: 512_000 }],
  parsedJson: CORE_002_PARSED,
  parsedAt: isoAt(-2, 10, 26),
  parseModel: "bid-parse-v0.2（预置结果）",
  rawText: `某厂非标件加工采购 招标公告

项目编号：DEMO-002
采购人：佛山市某机械制造有限公司
采购方式：邀请招标
预算金额：860,000.00 元

一、采购内容
非标件加工，附图纸（3 种规格）。
计量单位：套；数量：1200 套。
供货安排：分两批供货。
交货期：合同签订后 30 日内。

二、图纸与技术要求
详见附件图纸。材质要求、表面处理方式以图纸标注为准；图纸未标注部分需在答疑阶段确认。

三、供应商资格要求
1. 具备机械加工相关经营范围；
2. 具备同类非标件加工经验；
3. 近三年内无重大质量事故。

四、投标与开标
投标截止时间及开标时间以采购平台公告为准。`,
};

const CORE_003_PARSED: ParsedJson = {
  classification: "UNKNOWN",
  classificationReason: "办公设备品类不在现有供应商覆盖范围，未生成有效匹配",
  confidence: 0.38,
  fields: {
    projectLocation: "广东省深圳市",
    product: "办公设备",
    unit: "批",
    quantity: "1",
  },
  missing: ["品类归属", "预算明细", "交付时间", "验收方式"],
  fieldSources: {
    projectLocation: "项目地点：深圳市南山区",
    product: "采购内容：办公设备一批",
    unit: "计量单位：批",
    quantity: "数量：1 批",
  },
};

const CORE_003: NoticeDetail = {
  id: "3",
  externalId: "DEMO-003",
  source: "ggzy",
  sourceLabel: "全国公共资源交易平台",
  projectCode: "DEMO-003",
  title: "某单位办公设备采购",
  purchaser: "深圳市南山区某街道办事处",
  agency: "深圳交易咨询集团有限公司",
  region: "广东省深圳市",
  regionCode: "440300",
  category: "办公设备",
  budgetAmount: 420_000,
  publishAt: isoAt(-1, 14),
  signupDeadline: isoAt(16, 17),
  bidDeadline: isoAt(21, 17),
  stage: "NEW",
  opportunityId: "3",
  procurementMethod: "公开招标",
  description: "采购台式计算机、打印复印一体机、会议显示设备等办公设备一批。",
  files: [{ name: "DEMO-003.pdf", type: "TENDER", path: "/files/demo/DEMO-003.pdf", size: 186_000 }],
  parsedJson: CORE_003_PARSED,
  parsedAt: isoAt(-1, 14, 20),
  parseModel: "bid-parse-v0.2（预置结果）",
  rawText: `某单位办公设备采购项目 招标公告

项目编号：DEMO-003
采购人：深圳市南山区某街道办事处
采购方式：公开招标
预算金额：420,000.00 元

一、采购内容
办公设备一批，含台式计算机、打印复印一体机、会议显示设备等。
计量单位：批；数量：1 批。

二、供应商资格要求
1. 具有独立承担民事责任的能力；
2. 具有办公设备销售或集成相关资质；
3. 近三年内无重大违法记录。

三、投标与开标
投标截止时间及开标时间以采购平台公告为准。`,
};

// ---------------------------------------------------------------------------
// 50 条背景标讯（确定性生成，刷新不变）
// ---------------------------------------------------------------------------

const REGIONS = [
  { region: "广东省广州市", regionCode: "440100", short: "广州市" },
  { region: "广东省深圳市", regionCode: "440300", short: "深圳市" },
  { region: "广东省佛山市", regionCode: "440600", short: "佛山市" },
  { region: "广东省东莞市", regionCode: "441900", short: "东莞市" },
  { region: "广东省珠海市", regionCode: "440400", short: "珠海市" },
  { region: "广东省中山市", regionCode: "442000", short: "中山市" },
  { region: "浙江省杭州市", regionCode: "330100", short: "杭州市" },
  { region: "江苏省苏州市", regionCode: "320500", short: "苏州市" },
  { region: "上海市", regionCode: "310000", short: "上海市" },
  { region: "福建省厦门市", regionCode: "350200", short: "厦门市" },
];

const ORG_TYPES = [
  "某街道办事处",
  "某中学",
  "某人民医院",
  "某国有企业",
  "某物业管理有限公司",
  "某职业技术学院",
  "某水务集团",
  "某交通运输局",
  "某社会福利中心",
  "某文化馆",
];

const PRODUCTS = [
  "劳保用品",
  "办公用品",
  "五金工具",
  "电气设备",
  "包装材料",
  "清洁用品",
  "安防器材",
  "医用耗材",
  "实验耗材",
  "劳保服装",
  "消防器材",
  "仓储货架",
  "电线电缆",
  "紧固件",
  "塑料制品",
  "印刷品",
  "厨房设备",
  "园林工具",
  "汽车配件",
  "仪器仪表",
];

const AGENCIES = [
  "广东中正招标代理有限公司",
  "华南招标咨询有限公司",
  "国信采购代理有限公司",
  "南方工程咨询有限公司",
  "诚信招标代理有限公司",
];

function backgroundNotice(index: number): NoticeDetail {
  const id = String(index + 4);
  const externalId = `DEMO-${String(index + 4).padStart(3, "0")}`;
  const region = REGIONS[(index * 3 + 1) % REGIONS.length];
  const org = ORG_TYPES[(index * 7 + 3) % ORG_TYPES.length];
  const product = PRODUCTS[(index * 11 + 5) % PRODUCTS.length];
  const agency = AGENCIES[(index * 5 + 2) % AGENCIES.length];
  const purchaser = `${region.short}${org}`;
  const budgetAmount = (30_000 + ((index * 7919 + 1301) % 2971) * 1000) / 1;
  const publishAt = isoAt(-(1 + (index % 6)), 9 + (index % 6));
  const bidDeadline = isoAt(4 + (index % 27), 17);

  const matched = index % 10 < 7;
  const noticeStatus = index === 8 ? "IGNORED" : undefined;

  let stage: OpportunityStage = "NEW";
  if (matched) {
    if (index % 23 === 5) stage = "DOC_READY";
    else if (index % 17 === 2) stage = "QUOTED";
    else if (index % 11 === 1) stage = "SOURCING";
    else if (index % 13 === 4) stage = "SHORTLISTED";
  }
  const parsedJson: ParsedJson = {
    classification: matched ? "SIMPLE" : "UNKNOWN",
    classificationReason: matched
      ? "标准品类，公告信息完整，可进入询价"
      : "品类不在现有供应商覆盖范围，需人工确认是否参与",
    confidence: matched ? 0.81 + ((index % 9) / 100) : 0.31,
    fields: {
      projectLocation: region.region,
      product,
      specification: "详见采购清单",
      unit: "批",
      quantity: "1",
      delivery: "合同签订后 20 日内",
    },
    missing: matched ? [] : ["品类归属", "验收方式"],
    fieldSources: {
      projectLocation: `项目地点：${region.region}`,
      product: `采购内容：${product}一批`,
      quantity: "数量：1 批",
    },
  };

  return {
    id,
    externalId,
    source: "ccgp",
    sourceLabel: "中国政府采购网",
    projectCode: externalId,
    title: `${purchaser}${product}采购项目`,
    purchaser,
    agency,
    region: region.region,
    regionCode: region.regionCode,
    category: product,
    budgetAmount,
    publishAt,
    signupDeadline: isoAt(2 + (index % 12), 17),
    bidDeadline,
    stage,
    opportunityId: id,
    noticeStatus,
    procurementMethod: index % 4 === 0 ? "竞争性磋商" : "公开招标",
    description: `${purchaser}就${product}组织采购，要求按采购清单供货并提供售后服务。`,
    files: [],
    parsedJson,
    parsedAt: publishAt,
    parseModel: "bid-parse-v0.2（预置结果）",
    rawText: `${purchaser}${product}采购项目 招标公告

项目编号：${externalId}
采购人：${purchaser}
采购方式：${index % 4 === 0 ? "竞争性磋商" : "公开招标"}
预算金额：${budgetAmount.toLocaleString("zh-CN")}.00 元

一、采购内容
${product}一批，详见采购清单。
计量单位：批；数量：1 批。
交货期：合同签订后 20 日内。

二、供应商资格要求
1. 具有独立承担民事责任的能力；
2. 具有相关品类经营资质；
3. 近三年内无重大违法记录。

说明：该条为演示背景数据，未附带招标文件 PDF。`,
  };
}

const BACKGROUND_NOTICES: NoticeDetail[] = Array.from({ length: 50 }, (_, index) =>
  backgroundNotice(index),
);

const ALL_NOTICES: NoticeDetail[] = [CORE_001, CORE_002, CORE_003, ...BACKGROUND_NOTICES];

export const NOTICE_REGIONS: string[] = Array.from(new Set(REGIONS.map((item) => item.region)));

export interface ListNoticesParams {
  keyword?: string;
  region?: string;
  stage?: string;
  page?: number;
  pageSize?: number;
}

export function listNoticesMock(params: ListNoticesParams = {}): {
  items: NoticeListItem[];
  total: number;
} {
  const keyword = params.keyword?.trim().toLowerCase();

  let filtered = ALL_NOTICES;

  if (keyword) {
    filtered = filtered.filter((notice) =>
      [notice.title, notice.purchaser, notice.externalId, notice.category, notice.agency]
        .join(" ")
        .toLowerCase()
        .includes(keyword),
    );
  }

  if (params.region) {
    filtered = filtered.filter(
      (notice) => notice.region === params.region || notice.regionCode === params.region,
    );
  }

  if (params.stage && params.stage !== "ALL") {
    filtered = filtered.filter((notice) => notice.stage === params.stage);
  }

  const total = filtered.length;
  const pageSize = Math.max(1, params.pageSize ?? 20);
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, params.page ?? 1), lastPage);
  const start = (page - 1) * pageSize;

  return {
    items: filtered.slice(start, start + pageSize).map((notice) => {
      const { parsedJson: _parsedJson, files: _files, rawText: _rawText, ...listItem } = notice;
      return listItem;
    }),
    total,
  };
}

export function getNoticeMock(id: string): NoticeDetail | null {
  const target = decodeURIComponent(id).trim();
  if (!target) return null;
  return (
    ALL_NOTICES.find(
      (notice) =>
        notice.externalId.toUpperCase() === target.toUpperCase() || notice.id === target,
    ) ?? null
  );
}

export function getAllNoticesMock(): NoticeDetail[] {
  return ALL_NOTICES;
}
