/**
 * Demo 种子数据。
 *
 * 用法：npm run demo:seed
 * 幂等：所有写入走 upsert / 存在性判断，重复执行条数不变；
 * 会把 3 条核心标讯恢复到初始状态（阶段 NEW、未立项、未选报价），但不会删除已有日志。
 *
 * 规模：用户 2 / 标讯 53（3 核心 + 50 背景）/ 供应商 10 / 报价 3（全部挂 DEMO-001）。
 */
import { cp } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

import { prisma } from "../lib/db";
import { resolveStoragePath, storageUrl } from "../lib/storage";
import { addDays, addHours } from "../lib/convert";
import { parseJson, parseJsonArray } from "../lib/json";
import { regionName } from "../lib/dictionaries";
import { DEFAULT_SKILL_PACKAGE_KEY_PREFIX, SKILL_TYPES } from "../lib/skills";
import type {
  DemoFile,
  ParsedNotice,
  RequirementLine,
  SupplierCategory,
  SupplierPhoto,
  SupplierQualification,
} from "../lib/types";

const DAY = 86_400_000;
const SOURCE_URL_PREFIX: Record<string, string> = {
  ccgp: "https://www.ccgp.gov.cn/cggg/",
  ggzy: "https://www.ggzy.gov.cn/information/",
  gd_zfcg: "https://gdgpo.czt.gd.gov.cn/",
  demo: "https://demo.example.com/notice/",
};

const BG_SOURCES = ["ccgp", "ggzy", "gd_zfcg"] as const;

function sourceUrlFor(source: string, externalId: string): string {
  const prefix = SOURCE_URL_PREFIX[source] ?? SOURCE_URL_PREFIX.demo;
  return `${prefix}${externalId}`;
}
const DEMO_PASSWORD = "demo123";
const DEMO_SEED_ACTION = "demo.seed";

/** 演示材料统一从 public/demo 复制到共享存储，之后所有访问走 /files。 */
function demoAsset(relativePath: string): string {
  return storageUrl(`demo/${relativePath}`);
}

async function ensureDemoAssets(): Promise<void> {
  const source = path.join(process.cwd(), "public", "demo");
  const target = resolveStoragePath("demo");
  await cp(source, target, { recursive: true, force: true });
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function file(
  name: string,
  type: DemoFile["type"],
  path: string,
  size: number,
): DemoFile {
  return { name, type, path, size };
}

// ------------------------------------------------------------
// 1. 用户
// ------------------------------------------------------------

const USERS = [
  {
    username: "demo",
    displayName: "林演示",
    role: "BIDDER",
  },
  {
    username: "manager",
    displayName: "周负责人",
    role: "MANAGER",
  },
  {
    username: "bidlead",
    displayName: "王专家",
    role: "BID_LEAD",
  },
];

// ------------------------------------------------------------
// 2. 标讯（3 条核心）
// ------------------------------------------------------------

interface SeedNotice {
  externalId: string;
  /** 采集源 code：ccgp / ggzy / gd_zfcg */
  source: string;
  title: string;
  projectCode: string | null;
  purchaser: string;
  agency: string;
  regionCode: string;
  categoryCode: string;
  budgetAmount: number;
  /** 截止时间 = 现在 + N 天，避免演示当天已截止 */
  deadlineDays: number;
  caRequired: boolean;
  depositRequired: boolean;
  files: DemoFile[];
  rawText: string | null;
  parsed: ParsedNotice;
}

const CORE_NOTICES: SeedNotice[] = [
  {
    externalId: "DEMO-001",
    source: "ccgp",
    title: "某单位劳保用品采购项目",
    projectCode: "DEMO-001",
    purchaser: "某市城市管理服务中心",
    agency: "广东某招标代理有限公司",
    regionCode: "440100",
    categoryCode: "0101",
    budgetAmount: 128000,
    deadlineDays: 7,
    caRequired: true,
    depositRequired: false,
    files: [file("DEMO-001.pdf", "TENDER", demoAsset("DEMO-001.pdf"), 128000)],
    rawText: [
      "第一章 招标公告",
      "项目名称：某单位劳保用品采购项目",
      "预算金额：人民币 128,000 元",
      "采购内容：防护手套、安全帽、工作服、防护鞋、防尘口罩，详见采购清单。",
      "交货要求：合同签订后 15 日内一次性供货至采购人指定地点。",
      "验收方式：按国家标准验收，验收合格后 30 日内付款。",
      "投标截止时间：详见公告页面。",
    ].join("\n"),
    parsed: {
      classification: "SIMPLE",
      classificationReason: "标准劳保用品，规格清晰，可直接对应报价清单",
      confidence: 0.92,
      model: "demo-preset-v1",
      fields: {
        projectLocation: "广东省广州市",
        product: "劳保用品",
        specification: "详见采购清单",
        unit: "批",
        quantity: 1,
        batch: "一次性供货",
        delivery: "合同签订后 15 日内",
        acceptance: "按国家标准验收",
        payment: "验收后 30 日付款",
      },
      missing: [],
      requirements: [
        { lineNo: 1, name: "防护手套", spec: "12 双/包，棉线浸胶", unit: "包", qty: 200 },
        { lineNo: 2, name: "安全帽", spec: "ABS 材质，带反光条", unit: "顶", qty: 300 },
        { lineNo: 3, name: "工作服", spec: "涤棉混纺，长袖", unit: "套", qty: 400 },
        { lineNo: 4, name: "防护鞋", spec: "防砸防刺穿，牛皮面", unit: "双", qty: 300 },
        { lineNo: 5, name: "防尘口罩", spec: "KN95，50 只/盒", unit: "盒", qty: 500 },
      ],
      notice: { status: "NEW" },
    },
  },
  {
    externalId: "DEMO-002",
    source: "gd_zfcg",
    title: "某厂非标件加工采购（附图纸）",
    projectCode: "DEMO-002",
    purchaser: "某机械制造企业生产保障部",
    agency: "某省招标中心",
    regionCode: "440600",
    categoryCode: "0201",
    budgetAmount: 460000,
    deadlineDays: 14,
    caRequired: false,
    depositRequired: false,
    files: [file("DEMO-002.pdf", "TENDER", demoAsset("DEMO-002.pdf"), 96000)],
    rawText: [
      "第一章 采购公告",
      "项目名称：某厂非标件加工采购",
      "预算金额：人民币 460,000 元",
      "采购内容：传动轴、法兰盘、支架焊接件，按随附图纸加工。",
      "备注：图纸共 3 份，材质与热处理要求未在公告中明确。",
      "交付要求：分两批交付，具体数量以采购人通知为准。",
      "验收方式：按图纸及检验记录验收。",
    ].join("\n"),
    parsed: {
      classification: "COMPLEX",
      classificationReason: "非标件加工，需按图纸报价，材质/数量/交期均需澄清",
      confidence: 0.71,
      model: "demo-preset-v1",
      fields: {
        projectLocation: "广东省佛山市",
        product: "非标机械件加工",
        specification: "按图纸 A-102 / A-103 / A-104 加工",
        unit: "批",
        quantity: null,
        batch: "分两批交付",
        delivery: null,
        acceptance: "按图纸及检验记录验收",
        payment: "预付 30%，验收后 60 日付清",
      },
      missing: ["材质要求", "数量", "交期"],
      requirements: [
        {
          lineNo: 1,
          name: "传动轴",
          spec: "45# 钢，按图纸 A-102 加工",
          unit: "件",
          qty: 40,
          remark: "热处理要求未注明",
        },
        {
          lineNo: 2,
          name: "法兰盘",
          spec: "按图纸 A-103 加工",
          unit: "件",
          qty: 60,
          remark: "数量待确认",
        },
        {
          lineNo: 3,
          name: "支架焊接件",
          spec: "按图纸 A-104，喷漆处理",
          unit: "套",
          qty: 20,
          remark: "交期待确认",
        },
      ],
      notice: { status: "NEW" },
    },
  },
  {
    externalId: "DEMO-003",
    source: "ggzy",
    title: "某单位办公设备采购项目",
    projectCode: "DEMO-003",
    purchaser: "某区教育局",
    agency: "某市公共资源交易中心",
    regionCode: "440300",
    categoryCode: "0401",
    budgetAmount: 860000,
    deadlineDays: 21,
    caRequired: true,
    depositRequired: true,
    files: [file("DEMO-003.pdf", "TENDER", demoAsset("DEMO-003.pdf"), 64000)],
    rawText: [
      "第一章 招标公告",
      "项目名称：某单位办公设备采购项目",
      "预算金额：人民币 860,000 元",
      "采购内容：台式计算机、激光打印机、投影仪等 6 项。",
      "投标人资格：具备办公设备销售及售后服务能力。",
      "备注：本项目要求提供原厂授权。",
    ].join("\n"),
    parsed: {
      classification: "UNKNOWN",
      classificationReason: "品类为办公设备，与公司主营劳保/五金不匹配",
      confidence: 0.44,
      model: "demo-preset-v1",
      fields: {
        projectLocation: "广东省深圳市",
        product: "办公设备",
        specification: "台式计算机、打印机等 6 项，详见清单",
        unit: "批",
        quantity: 1,
        batch: "一次性供货",
        delivery: "合同签订后 20 日内",
        acceptance: "按合同约定验收",
        payment: "验收后 45 日付款",
      },
      missing: ["技术参数", "品牌要求"],
      requirements: [
        { lineNo: 1, name: "台式计算机", spec: "i5 / 16G / 512G 固态", unit: "台", qty: 30 },
        { lineNo: 2, name: "激光打印机", spec: "A4 双面自动", unit: "台", qty: 5 },
        { lineNo: 3, name: "投影仪", spec: "1080P，含幕布", unit: "台", qty: 2 },
      ],
      notice: { status: "NEW" },
    },
  },
];

// ------------------------------------------------------------
// 3. 标讯（50 条背景）
// ------------------------------------------------------------

const BG_PRODUCTS: Array<{ name: string; categoryCode: string; spec: string }> = [
  { name: "劳保用品", categoryCode: "0101", spec: "防护手套、安全帽等，详见清单" },
  { name: "五金配件", categoryCode: "0201", spec: "螺栓、螺母、垫片，按国标供货" },
  { name: "低压电气元件", categoryCode: "0301", spec: "断路器、接触器，主流品牌" },
  { name: "办公桌椅", categoryCode: "0401", spec: "钢木结构，含安装" },
  { name: "包装纸箱", categoryCode: "0501", spec: "三层瓦楞，按尺寸定制" },
  { name: "安全帽与防护鞋", categoryCode: "0101", spec: "ABS 安全帽、防砸防护鞋" },
  { name: "不锈钢管件", categoryCode: "0201", spec: "304 材质，DN15-DN100" },
  { name: "配电箱", categoryCode: "0301", spec: "明装/暗装，含元器件" },
  { name: "打印耗材", categoryCode: "0401", spec: "硒鼓、墨盒，原装或兼容" },
  { name: "缠绕膜", categoryCode: "0501", spec: "PE 拉伸膜，50cm 宽" },
];

const BG_PURCHASERS = [
  "某市城市管理服务中心",
  "某区教育局",
  "某职业技术学院",
  "某县水利局",
  "某集团后勤保障部",
  "某市交通运输局",
  "某区环境卫生管理处",
  "某研究院",
  "某公司生产保障部",
  "某市第一人民医院",
];

const BG_REGIONS = [
  "440100",
  "440300",
  "440600",
  "441900",
  "450100",
  "430100",
  "350200",
  "310100",
  "320100",
  "420100",
];

const BG_AGENCIES = [
  "广东某招标代理有限公司",
  "某省招标中心",
  "某市公共资源交易中心",
  "南方某工程咨询有限公司",
];

const BG_COUNT = 50;

/** 背景标讯：确定性生成，保证每次 seed 内容一致。 */
function buildBackgroundNotices(): SeedNotice[] {
  const notices: SeedNotice[] = [];
  for (let i = 1; i <= BG_COUNT; i += 1) {
    const product = BG_PRODUCTS[(i - 1) % BG_PRODUCTS.length];
    const purchaser = BG_PURCHASERS[(i - 1) % BG_PURCHASERS.length];
    const regionCode = BG_REGIONS[((i - 1) * 3) % BG_REGIONS.length];
    const agency = BG_AGENCIES[(i - 1) % BG_AGENCIES.length];
    const batch = Math.floor((i - 1) / BG_PRODUCTS.length) + 1;
    const budget = Math.round((30000 + ((i * 61337) % 2_970_000)) / 100) * 100;
    const matched = i % 10 < 7;
    const externalId = `BG-${String(i).padStart(3, "0")}`;
    notices.push({
      externalId,
      source: BG_SOURCES[(i - 1) % BG_SOURCES.length],
      title: `${purchaser}${product.name}采购项目（第 ${batch} 批）`,
      projectCode: externalId,
      purchaser,
      agency,
      regionCode,
      categoryCode: product.categoryCode,
      budgetAmount: budget,
      deadlineDays: 3 + ((i * 7) % 28),
      caRequired: i % 3 === 0,
      depositRequired: budget >= 500000,
      files: [],
      rawText: null,
      parsed: {
        classification: matched ? "SIMPLE" : "UNKNOWN",
        classificationReason: matched
          ? "标准品类，与主营范围一致"
          : "品类与主营范围匹配度低，需人工确认",
        confidence: matched ? 0.86 : 0.52,
        model: "demo-preset-v1",
        fields: {
          projectLocation: regionName(regionCode) ?? "广东省",
          product: product.name,
          specification: product.spec,
          unit: "批",
          quantity: 1,
          batch: `第 ${batch} 批`,
          delivery: "合同签订后 20 日内",
          acceptance: "按国家标准验收",
          payment: "验收后 30 日付款",
        },
        missing: matched ? [] : ["技术参数", "品牌要求"],
        notice: { status: "NEW" },
      },
    });
  }
  return notices;
}

// ------------------------------------------------------------
// 4. 供应商
// ------------------------------------------------------------

interface SeedSupplier {
  supplierCode: string;
  name: string;
  shortName: string;
  supplierType: "MANUFACTURER" | "TRADER" | "AGENT" | "OTHER";
  creditCode: string;
  regionCode: string;
  address: string;
  contactName: string;
  contactPhone: string;
  categories: SupplierCategory[];
  regions: string[];
  capacity: number;
  moq: number;
  paymentTerms: string;
  qualifications: SupplierQualification[];
  photos?: SupplierPhoto[];
  quoteCount: number;
  dealCount: number;
  rating: number;
  blacklisted: boolean;
  status: "ACTIVE" | "INACTIVE" | "BLACKLISTED";
  remark: string | null;
}

const LABOR: SupplierCategory = { code: "0101", name: "劳保用品" };
const HARDWARE: SupplierCategory = { code: "0201", name: "五金配件" };
const ELECTRIC: SupplierCategory = { code: "0301", name: "低压电气" };
const OFFICE: SupplierCategory = { code: "0401", name: "办公用品" };
const PACKAGING: SupplierCategory = { code: "0501", name: "包装材料" };

const SUPPLIERS: SeedSupplier[] = [
  {
    supplierCode: "SUP-001",
    name: "华东劳保用品有限公司",
    shortName: "华东劳保",
    supplierType: "MANUFACTURER",
    creditCode: "91440101DEMO0001X",
    regionCode: "440100",
    address: "广东省广州市增城区某工业园 3 栋",
    contactName: "陈经理",
    contactPhone: "020-8000-0001",
    categories: [LABOR],
    regions: ["440100", "440300", "440600"],
    capacity: 500000,
    moq: 1000,
    paymentTerms: "验收后 30 日付款",
    qualifications: [
      {
        type: "BUSINESS_LICENSE",
        file_path: demoAsset("cred/sup-001.jpg"),
        number: "91440101DEMO0001X",
        expires_at: "2029-12-31",
        verified_at: "2026-06-01",
      },
      {
        type: "PRODUCT_CERT",
        file_path: demoAsset("cred/sup-001-cert.jpg"),
        number: "LA-2025-0001",
        expires_at: "2028-06-30",
        verified_at: "2026-06-01",
      },
    ],
    photos: [
      { name: "厂房外观 1", path: demoAsset("cred/factory-1.svg"), size: 0 },
      { name: "厂房外观 2", path: demoAsset("cred/factory-2.svg"), size: 0 },
      { name: "门店门头", path: demoAsset("cred/storefront.svg"), size: 0 },
      { name: "营业执照", path: demoAsset("cred/license.svg"), size: 0 },
    ],
    quoteCount: 1,
    dealCount: 12,
    rating: 4.6,
    blacklisted: false,
    status: "ACTIVE",
    remark: "劳保品类主力供应商，资质齐全",
  },
  {
    supplierCode: "SUP-002",
    name: "恒安物资有限公司",
    shortName: "恒安物资",
    supplierType: "TRADER",
    creditCode: "91440101DEMO0002X",
    regionCode: "440100",
    address: "广东省广州市白云区某物流园 B2",
    contactName: "李经理",
    contactPhone: "020-8000-0002",
    categories: [LABOR, HARDWARE],
    regions: ["440100", "440300"],
    capacity: 320000,
    moq: 500,
    paymentTerms: "验收后 30 日付款",
    qualifications: [
      {
        type: "BUSINESS_LICENSE",
        file_path: demoAsset("cred/sup-002.jpg"),
        number: "91440101DEMO0002X",
        expires_at: "2030-03-31",
        verified_at: "2026-05-20",
      },
    ],
    quoteCount: 1,
    dealCount: 9,
    rating: 4.3,
    blacklisted: false,
    status: "ACTIVE",
    remark: "交期稳定，常用物料现货充足",
  },
  {
    supplierCode: "SUP-003",
    name: "南方供应链管理有限公司",
    shortName: "南方供应链",
    supplierType: "AGENT",
    creditCode: "91450101DEMO0003X",
    regionCode: "450100",
    address: "广西壮族自治区南宁市某产业园 7 号楼",
    contactName: "黄经理",
    contactPhone: "0771-8000-0003",
    categories: [LABOR],
    regions: ["450100", "440100"],
    capacity: 260000,
    moq: 1000,
    paymentTerms: "验收后 45 日付款",
    qualifications: [
      {
        type: "BUSINESS_LICENSE",
        file_path: demoAsset("cred/sup-003.jpg"),
        number: "91450101DEMO0003X",
        expires_at: "2028-09-30",
        verified_at: "2026-04-18",
      },
    ],
    quoteCount: 1,
    dealCount: 5,
    rating: 3.6,
    blacklisted: false,
    status: "ACTIVE",
    remark: "价格有优势，交期偏长",
  },
  {
    supplierCode: "SUP-004",
    name: "广联五金机电有限公司",
    shortName: "广联五金",
    supplierType: "TRADER",
    creditCode: "91440601DEMO0004X",
    regionCode: "440600",
    address: "广东省佛山市南海区某五金城 A 区",
    contactName: "梁经理",
    contactPhone: "0757-8000-0004",
    categories: [HARDWARE],
    regions: ["440600", "440100"],
    capacity: 400000,
    moq: 200,
    paymentTerms: "月结 30 日",
    qualifications: [
      {
        type: "BUSINESS_LICENSE",
        file_path: demoAsset("cred/sup-004.jpg"),
        number: "91440601DEMO0004X",
        expires_at: "2029-05-31",
        verified_at: "2026-03-11",
      },
    ],
    quoteCount: 0,
    dealCount: 7,
    rating: 4.1,
    blacklisted: false,
    status: "ACTIVE",
    remark: null,
  },
  {
    supplierCode: "SUP-005",
    name: "粤东电气设备有限公司",
    shortName: "粤东电气",
    supplierType: "MANUFACTURER",
    creditCode: "91441901DEMO0005X",
    regionCode: "441900",
    address: "广东省东莞市松山湖某科技园 12 栋",
    contactName: "吴经理",
    contactPhone: "0769-8000-0005",
    categories: [ELECTRIC],
    regions: ["441900", "440300"],
    capacity: 180000,
    moq: 50,
    paymentTerms: "预付 30%，验收后付清",
    qualifications: [
      {
        type: "BUSINESS_LICENSE",
        file_path: demoAsset("cred/sup-005.jpg"),
        number: "91441901DEMO0005X",
        expires_at: "2030-01-31",
        verified_at: "2026-02-09",
      },
      {
        type: "CCC_CERT",
        file_path: demoAsset("cred/sup-005-ccc.jpg"),
        number: "CCC-DEMO-0005",
        expires_at: "2027-12-31",
        verified_at: "2026-02-09",
      },
    ],
    quoteCount: 0,
    dealCount: 4,
    rating: 4.2,
    blacklisted: false,
    status: "ACTIVE",
    remark: null,
  },
  {
    supplierCode: "SUP-006",
    name: "启明办公用品有限公司",
    shortName: "启明办公",
    supplierType: "TRADER",
    creditCode: "91440301DEMO0006X",
    regionCode: "440300",
    address: "广东省深圳市龙岗区某商务中心 5 楼",
    contactName: "何经理",
    contactPhone: "0755-8000-0006",
    categories: [OFFICE],
    regions: ["440300", "440100"],
    capacity: 120000,
    moq: 20,
    paymentTerms: "月结 30 日",
    qualifications: [
      {
        type: "BUSINESS_LICENSE",
        file_path: demoAsset("cred/sup-006.jpg"),
        number: "91440301DEMO0006X",
        expires_at: "2028-11-30",
        verified_at: "2026-01-22",
      },
    ],
    quoteCount: 0,
    dealCount: 6,
    rating: 4,
    blacklisted: false,
    status: "ACTIVE",
    remark: null,
  },
  {
    supplierCode: "SUP-007",
    name: "恒达包装材料有限公司",
    shortName: "恒达包装",
    supplierType: "MANUFACTURER",
    creditCode: "91440601DEMO0007X",
    regionCode: "440600",
    address: "广东省佛山市顺德区某包装产业园 2 号",
    contactName: "罗经理",
    contactPhone: "0757-8000-0007",
    categories: [PACKAGING],
    regions: ["440600"],
    capacity: 900000,
    moq: 5000,
    paymentTerms: "验收后 30 日付款",
    qualifications: [
      {
        type: "BUSINESS_LICENSE",
        file_path: demoAsset("cred/sup-007.jpg"),
        number: "91440601DEMO0007X",
        expires_at: "2029-08-31",
        verified_at: "2025-12-15",
      },
    ],
    quoteCount: 0,
    dealCount: 11,
    rating: 4.4,
    blacklisted: false,
    status: "ACTIVE",
    remark: "纸箱定制能力强",
  },
  {
    supplierCode: "SUP-008",
    name: "中鑫工业材料有限公司",
    shortName: "中鑫工业",
    supplierType: "TRADER",
    creditCode: "91430101DEMO0008X",
    regionCode: "430100",
    address: "湖南省长沙市雨花区某机电市场 C 区",
    contactName: "谭经理",
    contactPhone: "0731-8000-0008",
    categories: [HARDWARE, ELECTRIC],
    regions: ["430100", "440100"],
    capacity: 350000,
    moq: 100,
    paymentTerms: "月结 45 日",
    qualifications: [
      {
        type: "BUSINESS_LICENSE",
        file_path: demoAsset("cred/sup-008.jpg"),
        number: "91430101DEMO0008X",
        expires_at: "2028-04-30",
        verified_at: "2025-11-30",
      },
    ],
    quoteCount: 0,
    dealCount: 3,
    rating: 3.9,
    blacklisted: false,
    status: "ACTIVE",
    remark: null,
  },
  {
    supplierCode: "SUP-009",
    name: "粤安劳保用品厂",
    shortName: "粤安劳保",
    supplierType: "MANUFACTURER",
    creditCode: "91440101DEMO0009X",
    regionCode: "440100",
    address: "广东省广州市番禺区某村工业区 6 号",
    contactName: "邓经理",
    contactPhone: "020-8000-0009",
    categories: [LABOR],
    regions: ["440100"],
    capacity: 150000,
    moq: 500,
    paymentTerms: "验收后 30 日付款",
    qualifications: [
      {
        type: "BUSINESS_LICENSE",
        file_path: demoAsset("cred/sup-009.jpg"),
        number: "91440101DEMO0009X",
        expires_at: "2025-06-30",
        verified_at: "2024-07-01",
      },
      {
        type: "PRODUCT_CERT",
        file_path: demoAsset("cred/sup-009-cert.jpg"),
        number: "LA-2023-0009",
        expires_at: "2025-06-30",
        verified_at: "2024-07-01",
      },
    ],
    quoteCount: 0,
    dealCount: 1,
    rating: 3.2,
    blacklisted: false,
    status: "ACTIVE",
    remark: "营业执照/产品认证已过期，需重新提交资质",
  },
  {
    supplierCode: "SUP-010",
    name: "华信五金贸易有限公司",
    shortName: "华信五金",
    supplierType: "TRADER",
    creditCode: "91440101DEMO0010X",
    regionCode: "440100",
    address: "广东省广州市天河区某商贸大厦 18 楼",
    contactName: "曾经理",
    contactPhone: "020-8000-0010",
    categories: [HARDWARE],
    regions: ["440100"],
    capacity: 80000,
    moq: 300,
    paymentTerms: "预付全款",
    qualifications: [
      {
        type: "BUSINESS_LICENSE",
        file_path: demoAsset("cred/sup-010.jpg"),
        number: "91440101DEMO0010X",
        expires_at: "2027-10-31",
        verified_at: "2024-02-20",
      },
    ],
    quoteCount: 0,
    dealCount: 0,
    rating: 2.1,
    blacklisted: true,
    status: "BLACKLISTED",
    remark: "存在履约违约记录，已列入黑名单",
  },
];

// ------------------------------------------------------------
// 5. 报价（全部挂 DEMO-001）
// ------------------------------------------------------------

interface SeedQuote {
  quoteNo: string;
  supplierCode: string;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  finalCost: number;
  leadDays: number;
  items: Array<{
    line_no: number;
    name: string;
    spec: string;
    unit: string;
    qty: number;
    unit_price: number;
    amount: number;
    lead_days: number;
  }>;
  selectionReason: string;
}

const QUOTES: SeedQuote[] = [
  {
    quoteNo: "QUOTE-001",
    supplierCode: "SUP-001",
    goodsCost: 98000,
    freightCost: 4000,
    taxCost: 16000,
    otherCost: 0,
    finalCost: 118000,
    leadDays: 7,
    items: [
      { line_no: 1, name: "防护手套", spec: "12 双/包，棉线浸胶", unit: "包", qty: 200, unit_price: 18.5, amount: 3700, lead_days: 7 },
      { line_no: 2, name: "安全帽", spec: "ABS 材质，带反光条", unit: "顶", qty: 300, unit_price: 32, amount: 9600, lead_days: 7 },
      { line_no: 3, name: "工作服", spec: "涤棉混纺，长袖", unit: "套", qty: 400, unit_price: 128, amount: 51200, lead_days: 7 },
      { line_no: 4, name: "防护鞋", spec: "防砸防刺穿，牛皮面", unit: "双", qty: 300, unit_price: 95, amount: 28500, lead_days: 7 },
      { line_no: 5, name: "防尘口罩", spec: "KN95，50 只/盒", unit: "盒", qty: 500, unit_price: 10, amount: 5000, lead_days: 7 },
    ],
    selectionReason: "资质齐全，综合价格最低",
  },
  {
    quoteNo: "QUOTE-002",
    supplierCode: "SUP-002",
    goodsCost: 101000,
    freightCost: 3500,
    taxCost: 17000,
    otherCost: 0,
    finalCost: 121500,
    leadDays: 5,
    items: [
      { line_no: 1, name: "防护手套", spec: "12 双/包，棉线浸胶", unit: "包", qty: 200, unit_price: 19, amount: 3800, lead_days: 5 },
      { line_no: 2, name: "安全帽", spec: "ABS 材质，带反光条", unit: "顶", qty: 300, unit_price: 33, amount: 9900, lead_days: 5 },
      { line_no: 3, name: "工作服", spec: "涤棉混纺，长袖", unit: "套", qty: 400, unit_price: 130, amount: 52000, lead_days: 5 },
      { line_no: 4, name: "防护鞋", spec: "防砸防刺穿，牛皮面", unit: "双", qty: 300, unit_price: 98, amount: 29400, lead_days: 5 },
      { line_no: 5, name: "防尘口罩", spec: "KN95，50 只/盒", unit: "盒", qty: 500, unit_price: 11.8, amount: 5900, lead_days: 5 },
    ],
    selectionReason: "交期最快，价格略高",
  },
  {
    quoteNo: "QUOTE-003",
    supplierCode: "SUP-003",
    goodsCost: 95500,
    freightCost: 4500,
    taxCost: 15000,
    otherCost: 0,
    finalCost: 115000,
    leadDays: 15,
    items: [
      { line_no: 1, name: "防护手套", spec: "12 双/包，棉线浸胶", unit: "包", qty: 200, unit_price: 18, amount: 3600, lead_days: 15 },
      { line_no: 2, name: "安全帽", spec: "ABS 材质，带反光条", unit: "顶", qty: 300, unit_price: 31.5, amount: 9450, lead_days: 15 },
      { line_no: 3, name: "工作服", spec: "涤棉混纺，长袖", unit: "套", qty: 400, unit_price: 124, amount: 49600, lead_days: 15 },
      { line_no: 4, name: "防护鞋", spec: "防砸防刺穿，牛皮面", unit: "双", qty: 300, unit_price: 92.5, amount: 27750, lead_days: 15 },
      { line_no: 5, name: "防尘口罩", spec: "KN95，50 只/盒", unit: "盒", qty: 500, unit_price: 10.2, amount: 5100, lead_days: 15 },
    ],
    selectionReason: "总价最低，但交期不满足要求",
  },
];

// ------------------------------------------------------------
// Skill 包：每类一个系统内置默认版本
// ------------------------------------------------------------

async function seedSkills(): Promise<void> {
  const now = new Date();
  for (const meta of SKILL_TYPES) {
    const packageKey = `${DEFAULT_SKILL_PACKAGE_KEY_PREFIX}${meta.type}`;
    const existing = await prisma.skillPackage.findUnique({
      where: { packageKey },
    });
    const activeCount = await prisma.skillPackage.count({
      where: { type: meta.type, isActive: true },
    });
    const base = {
      name: `系统内置 · ${meta.shortLabel}`,
      version: meta.defaultVersion,
      description: meta.defaultDescription,
      isBuiltin: true,
    };

    if (existing) {
      await prisma.skillPackage.update({
        where: { id: existing.id },
        data: {
          ...base,
          ...(activeCount === 0
            ? { isActive: true, activatedAt: now }
            : {}),
        },
      });
    } else {
      await prisma.skillPackage.create({
        data: {
          packageKey,
          type: meta.type,
          ...base,
          fileName: "内置默认",
          isActive: activeCount === 0,
          activatedAt: activeCount === 0 ? now : null,
        },
      });
    }
  }
}

// ------------------------------------------------------------
// seed 主流程
// ------------------------------------------------------------

async function seedUsers(): Promise<void> {
  const passwordHash = sha256(DEMO_PASSWORD);
  for (const user of USERS) {
    await prisma.user.upsert({
      where: { username: user.username },
      update: {
        passwordHash,
        displayName: user.displayName,
        role: user.role,
        status: 1,
        updatedAt: new Date(),
      },
      create: {
        username: user.username,
        passwordHash,
        displayName: user.displayName,
        role: user.role,
        status: 1,
      },
    });
  }
}

async function seedOpportunity(notice: SeedNotice, index: number): Promise<void> {
  const now = Date.now();
  const publishAt = new Date(now - (2 + (index % 12)) * DAY);
  const bidDeadline = new Date(now + notice.deadlineDays * DAY);
  const signupDeadline = addDays(bidDeadline, -3);
  const openAt = addHours(bidDeadline, 1);
  const parsedAt = new Date(now - 60 * 60 * 1000);
  const parsed: ParsedNotice = {
    ...notice.parsed,
    parsedAt: parsedAt.toISOString(),
  };
  const missing = parsed.missing ?? [];

  const base = {
    title: notice.title,
    projectCode: notice.projectCode,
    source: notice.source,
    sourceUrl: sourceUrlFor(notice.source, notice.externalId),
    purchaser: notice.purchaser,
    agency: notice.agency,
    regionCode: notice.regionCode,
    budgetAmount: notice.budgetAmount,
    publishAt,
    signupDeadline,
    bidDeadline,
    openAt,
    depositRequired: notice.depositRequired,
    caRequired: notice.caRequired,
    categoryCode: notice.categoryCode,
    isCore: notice.externalId.startsWith("DEMO-"),
    stage: "NEW",
    files: JSON.stringify(notice.files),
    rawText: notice.rawText,
    parsedJson: JSON.stringify(parsed),
    parsedAt,
    parseModel: "demo-preset-v1",
    parseConfidence: parsed.confidence ?? 0.8,
    aiMissing: JSON.stringify(missing),
    updatedAt: new Date(),
  };

  await prisma.opportunity.upsert({
    where: {
      source_externalId: { source: notice.source, externalId: notice.externalId },
    },
    update: {
      ...base,
      // 种子执行 = 核心标讯回到初始状态（未立项、未选报价）
      ownerId: null,
      nextDueAt: null,
      selectedQuoteId: null,
      bidPrice: null,
      costJson: null,
      bidResult: null,
      bidAt: null,
      bidFiles: "[]",
    },
    create: {
      ...base,
      externalId: notice.externalId,
      bidFiles: "[]",
    },
  });
}

const CREDENTIAL_IMAGES: Record<string, string> = {
  BUSINESS_LICENSE: demoAsset("cred/license.svg"),
  TAX_CERT: demoAsset("cred/tax.svg"),
  STORE_PHOTO: demoAsset("cred/storefront.svg"),
  FACTORY_PHOTO: demoAsset("cred/factory-1.svg"),
  PRODUCT_CERT: demoAsset("cred/product-cert.svg"),
  OTHER: demoAsset("cred/other.svg"),
};

/** Demo 资质标准化：路径可预览，并保证四类材料齐全（厂区照至少 2 张）。 */
function demoCredentials(
  code: string,
  existing: SupplierQualification[],
): SupplierQualification[] {
  const normalized = existing.map((item) => ({
    ...item,
    file_path: CREDENTIAL_IMAGES[item.type] ?? demoAsset("cred/other.svg"),
  }));
  const has = (type: string) => normalized.some((item) => item.type === type);

  if (!has("BUSINESS_LICENSE")) {
    normalized.push({
      type: "BUSINESS_LICENSE",
      file_path: CREDENTIAL_IMAGES.BUSINESS_LICENSE,
      number: `${code}-LICENSE`,
      expires_at: "2030-12-31",
      verified_at: null,
    });
  }
  if (!has("TAX_CERT")) {
    normalized.push({
      type: "TAX_CERT",
      file_path: CREDENTIAL_IMAGES.TAX_CERT,
      number: `${code}-TAX`,
      expires_at: "2027-12-31",
      verified_at: null,
    });
  }
  if (!has("STORE_PHOTO")) {
    normalized.push({
      type: "STORE_PHOTO",
      file_path: CREDENTIAL_IMAGES.STORE_PHOTO,
      number: `${code}-STORE`,
      expires_at: null,
      verified_at: null,
    });
  }
  let factoryCount = normalized.filter((item) => item.type === "FACTORY_PHOTO").length;
  for (let index = factoryCount; index < 2; index += 1) {
    normalized.push({
      type: "FACTORY_PHOTO",
      file_path: demoAsset(`cred/factory-${index + 1}.svg`),
      number: `${code}-FACTORY-${index + 1}`,
      expires_at: null,
      verified_at: null,
    });
  }
  return normalized;
}

async function seedSuppliers(): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const supplier of SUPPLIERS) {
    const data = {
      name: supplier.name,
      shortName: supplier.shortName,
      supplierType: supplier.supplierType,
      creditCode: supplier.creditCode,
      regionCode: supplier.regionCode,
      address: supplier.address,
      contactName: supplier.contactName,
      contactPhone: supplier.contactPhone,
      wechat: `微信：wx-${supplier.supplierCode.toLowerCase()}；联系人 ${supplier.contactName}；手机 ${supplier.contactPhone}`,
      categories: JSON.stringify(supplier.categories),
      regions: JSON.stringify(supplier.regions),
      capacity: supplier.capacity,
      moq: supplier.moq,
      paymentTerms: supplier.paymentTerms,
      qualifications: JSON.stringify(demoCredentials(supplier.supplierCode, supplier.qualifications)),
      photos: JSON.stringify(supplier.photos ?? []),
      quoteCount: supplier.quoteCount,
      dealCount: supplier.dealCount,
      rating: supplier.rating,
      blacklisted: supplier.blacklisted,
      status: supplier.status,
      remark: supplier.remark,
      updatedAt: new Date(),
    };

    const row = await prisma.supplier.upsert({
      where: { supplierCode: supplier.supplierCode },
      update: data,
      create: { supplierCode: supplier.supplierCode, ...data },
    });
    ids.set(supplier.supplierCode, row.id);
  }
  return ids;
}

async function seedQuotes(supplierIds: Map<string, number>): Promise<void> {
  const opportunity = await prisma.opportunity.findFirstOrThrow({
    where: { externalId: "DEMO-001" },
  });
  const demoUser = await prisma.user.findUniqueOrThrow({
    where: { username: "demo" },
  });
  const validUntil = addDays(new Date(), 30);

  for (const quote of QUOTES) {
    const supplierId = supplierIds.get(quote.supplierCode);
    if (!supplierId) {
      throw new Error(`报价 ${quote.quoteNo} 引用了不存在的供应商 ${quote.supplierCode}`);
    }
    const sum = quote.goodsCost + quote.freightCost + quote.taxCost + quote.otherCost;
    if (Math.abs(sum - quote.finalCost) > 0.001) {
      throw new Error(`报价 ${quote.quoteNo} 金额拆分不自洽：${sum} ≠ ${quote.finalCost}`);
    }

    const data = {
      quoteNo: quote.quoteNo,
      currency: "CNY",
      taxIncluded: true,
      freightIncluded: true,
      goodsCost: quote.goodsCost,
      freightCost: quote.freightCost,
      taxCost: quote.taxCost,
      otherCost: quote.otherCost,
      finalCost: quote.finalCost,
      items: JSON.stringify(quote.items),
      validUntil,
      leadDays: quote.leadDays,
      paymentTerms: "验收后 30 日付款",
      rawFilePath: demoAsset(`quotes/${quote.quoteNo}.pdf`),
      status: "NORMALIZED",
      isSelected: false,
      selectedAt: null,
      selectionReason: null,
      enteredBy: demoUser.id,
      updatedAt: new Date(),
    };

    await prisma.supplierQuote.upsert({
      where: {
        opportunityId_supplierId_round: {
          opportunityId: opportunity.id,
          supplierId,
          round: 1,
        },
      },
      update: data,
      create: {
        ...data,
        opportunityId: opportunity.id,
        supplierId,
        round: 1,
      },
    });
  }
}

async function seedCompanyQualifications(): Promise<void> {
  const companies = [
    {
      creditCode: "91440101MA5DEMO001",
      name: "广东元拓达科技有限公司",
      shortName: "元拓达科技",
      legalPerson: "陈立",
      address: "广州市天河区科韵路 16 号",
      contactName: "陈立",
      contactPhone: "13800000001",
      status: "ACTIVE",
      remark: "主投标主体，覆盖劳保用品与五金配件",
      sealPath: "demo/cred/company-seal.svg",
      sealName: "company-seal.svg",
      sealSize: null,
    },
    {
      creditCode: "91440101MA5DEMO002",
      name: "广州元拓达供应链有限公司",
      shortName: "元拓达供应链",
      legalPerson: "周敏",
      address: "广州市黄埔区科学大道 88 号",
      contactName: "周敏",
      contactPhone: "13800000002",
      status: "ACTIVE",
      remark: "负责包装材料与办公用品的供货",
      sealPath: "demo/cred/company-seal.svg",
      sealName: "company-seal.svg",
      sealSize: null,
    },
    {
      creditCode: "91440300MA5DEMO003",
      name: "深圳元拓达工程服务有限公司",
      shortName: "元拓达工程",
      legalPerson: "黄强",
      address: "深圳市南山区科技园南区",
      contactName: "黄强",
      contactPhone: "13800000003",
      status: "ACTIVE",
      remark: "承接施工劳务与安装类项目",
      sealPath: "demo/cred/company-seal.svg",
      sealName: "company-seal.svg",
      sealSize: null,
    },
  ];

  const companyIds = new Map<string, number>();
  for (const company of companies) {
    const row = await prisma.company.upsert({
      where: { creditCode: company.creditCode },
      update: { ...company, updatedAt: new Date() },
      create: { ...company },
    });
    companyIds.set(company.creditCode, row.id);
  }

  const rows = [
    {
      company: "91440101MA5DEMO001",
      type: "BUSINESS_LICENSE",
      name: "营业执照（副本）",
      number: "91440101MA5DEMO001",
      issuer: "广州市市场监督管理局",
      issuedAt: new Date("2018-06-12T00:00:00Z"),
      expiresAt: null,
      status: "ACTIVE",
      remark: "统一社会信用代码证，长期有效",
    },
    {
      company: "91440101MA5DEMO001",
      type: "ISO9001",
      name: "质量管理体系认证证书（ISO9001）",
      number: "00124Q31245R0M",
      issuer: "中国质量认证中心",
      issuedAt: new Date("2024-03-01T00:00:00Z"),
      expiresAt: addDays(new Date(), 120),
      status: "ACTIVE",
      remark: "覆盖劳保用品、五金配件的销售与服务",
    },
    {
      company: "91440101MA5DEMO002",
      type: "ISO14001",
      name: "环境管理体系认证证书（ISO14001）",
      number: "00124E20871R0M",
      issuer: "中国质量认证中心",
      issuedAt: new Date("2023-11-20T00:00:00Z"),
      expiresAt: addDays(new Date(), 18),
      status: "ACTIVE",
      remark: "临近到期，需提前安排复评",
    },
    {
      company: "91440300MA5DEMO003",
      type: "SAFETY_PRODUCTION",
      name: "安全生产许可证",
      number: "（粤）JZ安许证字〔2022〕001234",
      issuer: "广东省住房和城乡建设厅",
      issuedAt: new Date("2022-05-10T00:00:00Z"),
      expiresAt: addDays(new Date(), -15),
      status: "ACTIVE",
      remark: "已过期，投标前必须换证",
    },
    {
      company: "91440300MA5DEMO003",
      type: "CONSTRUCTION",
      name: "建筑业企业资质证书（施工劳务）",
      number: "D344012345",
      issuer: "广州市住房和城乡建设局",
      issuedAt: new Date("2021-09-01T00:00:00Z"),
      expiresAt: addDays(new Date(), 400),
      status: "ACTIVE",
      remark: "施工劳务不分等级",
    },
  ];

  for (const row of rows) {
    const companyId = companyIds.get(row.company);
    if (!companyId) {
      throw new Error(`公司资质 ${row.name} 引用了不存在的公司 ${row.company}`);
    }
    const existing = await prisma.companyQualification.findFirst({
      where: { name: row.name },
    });
    const { company: _company, ...rest } = row;
    const data = { ...rest, companyId, updatedAt: new Date() };
    if (existing) {
      await prisma.companyQualification.update({ where: { id: existing.id }, data });
    } else {
      await prisma.companyQualification.create({ data });
    }
  }
}

async function seedLog(): Promise<void> {
  const existing = await prisma.operationLog.findFirst({
    where: { action: DEMO_SEED_ACTION },
  });
  if (existing) return;

  const demoUser = await prisma.user.findUnique({ where: { username: "demo" } });
  await prisma.operationLog.create({
    data: {
      userId: demoUser?.id ?? null,
      userName: demoUser?.displayName ?? "演示用户",
      action: DEMO_SEED_ACTION,
      bizType: "USER",
      bizId: null,
      summary: "初始化演示数据：53 条标讯 / 10 家供应商 / 3 条报价",
      beforeJson: null,
      afterJson: JSON.stringify({
        opportunities: 53,
        suppliers: 10,
        quotes: 3,
      }),
      createdAt: new Date(),
    },
  });
}

interface SeedStats {
  users: number;
  opportunities: number;
  coreNotices: number;
  backgroundNotices: number;
  suppliers: number;
  quotes: number;
  skills: number;
  qualifications: number;
  logs: number;
}

async function collectStats(): Promise<SeedStats> {
  const [
    users,
    opportunities,
    suppliers,
    quotes,
    skills,
    qualifications,
    logs,
    coreNotices,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.opportunity.count(),
    prisma.supplier.count(),
    prisma.supplierQuote.count(),
    prisma.skillPackage.count(),
    prisma.companyQualification.count(),
    prisma.operationLog.count(),
    prisma.opportunity.count({ where: { externalId: { startsWith: "DEMO-" } } }),
  ]);
  return {
    users,
    opportunities,
    coreNotices,
    backgroundNotices: opportunities - coreNotices,
    suppliers,
    quotes,
    skills,
    qualifications,
    logs,
  };
}

function assertOrThrow(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[demo:seed] 自检失败：${message}`);
}

async function selfCheck(): Promise<SeedStats> {
  const stats = await collectStats();

  assertOrThrow(stats.users === 3, `用户应为 3，实际 ${stats.users}`);
  assertOrThrow(
    stats.opportunities === 53,
    `标讯/商机应为 53，实际 ${stats.opportunities}`,
  );
  assertOrThrow(stats.coreNotices === 3, `核心标讯应为 3，实际 ${stats.coreNotices}`);
  assertOrThrow(stats.suppliers === 10, `供应商应为 10，实际 ${stats.suppliers}`);
  assertOrThrow(stats.quotes === 3, `报价应为 3，实际 ${stats.quotes}`);
  assertOrThrow(
    stats.qualifications >= 5,
    `公司资质应不少于 5 条，实际 ${stats.qualifications}`,
  );
  assertOrThrow(
    stats.skills === SKILL_TYPES.length,
    `Skill 默认包应为 ${SKILL_TYPES.length}，实际 ${stats.skills}`,
  );
  for (const meta of SKILL_TYPES) {
    const active = await prisma.skillPackage.count({
      where: { type: meta.type, isActive: true },
    });
    assertOrThrow(active === 1, `${meta.label} 应有且仅有 1 个启用版本`);
  }

  const demo1 = await prisma.opportunity.findFirst({
    where: { externalId: "DEMO-001" },
    include: { quotes: true },
  });
  assertOrThrow(Boolean(demo1), "DEMO-001 不存在");
  assertOrThrow(demo1!.quotes.length === 3, `DEMO-001 报价应为 3，实际 ${demo1!.quotes.length}`);
  assertOrThrow(
    demo1!.quotes.every((quote) => quote.status === "NORMALIZED" && !quote.isSelected),
    "DEMO-001 报价状态应为 NORMALIZED 且均未选中",
  );

  const parsed = parseJson<ParsedNotice | null>(demo1!.parsedJson, null);
  assertOrThrow(Boolean(parsed?.classification), "DEMO-001 缺少 classification");
  assertOrThrow(Array.isArray(parsed?.missing), "DEMO-001 缺少 missing");
  assertOrThrow(Boolean(parsed?.fields?.product), "DEMO-001 缺少 fields.product");

  // 所有标讯的 JSON 字段必须可解析，截止时间必须在未来
  const all = await prisma.opportunity.findMany({
    select: {
      externalId: true,
      bidDeadline: true,
      files: true,
      parsedJson: true,
      aiMissing: true,
    },
  });
  const now = Date.now();
  for (const row of all) {
    parseJsonArray(row.files);
    parseJsonArray(row.aiMissing);
    const node = parseJson<ParsedNotice | null>(row.parsedJson, null);
    assertOrThrow(Boolean(node), `${row.externalId} parsed_json 无法解析`);
    assertOrThrow(
      Boolean(row.bidDeadline && row.bidDeadline.getTime() > now),
      `${row.externalId} 截止时间应晚于当前时间`,
    );
  }

  const expired = await prisma.supplier.findUnique({
    where: { supplierCode: "SUP-009" },
  });
  assertOrThrow(Boolean(expired), "SUP-009 不存在");
  const expiredQuals = parseJsonArray<SupplierQualification>(
    expired!.qualifications,
  );
  assertOrThrow(
    expiredQuals.some(
      (item) => Boolean(item.expires_at) && new Date(item.expires_at!).getTime() < now,
    ),
    "SUP-009 应存在已过期资质",
  );

  const blacklisted = await prisma.supplier.findUnique({
    where: { supplierCode: "SUP-010" },
  });
  assertOrThrow(Boolean(blacklisted?.blacklisted), "SUP-010 应为黑名单");

  return stats;
}

function printStats(stats: SeedStats): void {
  console.log("[demo:seed] 数据概览");
  console.log(`  用户 sys_user            = ${stats.users}`);
  console.log(
    `  标讯/商机 opportunity    = ${stats.opportunities}（核心 ${stats.coreNotices} + 背景 ${stats.backgroundNotices}）`,
  );
  console.log(`  供应商 supplier          = ${stats.suppliers}`);
  console.log(`  报价 supplier_quote      = ${stats.quotes}`);
  console.log(`  Skill 默认包 skill_package = ${stats.skills}`);
  console.log(`  公司资质 company_qualification = ${stats.qualifications}`);
  console.log(`  操作日志 operation_log   = ${stats.logs}`);
  console.log("[demo:seed] 关键记录");
  console.log("  DEMO-001 劳保用品，MATCHED / NEW，报价 3 条，未选商");
  console.log("  DEMO-002 非标件加工，MATCHED / NEW，缺失项 3 项");
  console.log("  DEMO-003 办公设备，UNMATCHED / NEW，用于过滤演示");
  console.log("  SUP-009 资质过期，SUP-010 黑名单");
  console.log("[demo:seed] 自检通过");
}

/** 供 scripts/reset.ts 复用；幂等。 */
export async function seed(): Promise<SeedStats> {
  await ensureDemoAssets();

  await seedUsers();
  await seedSkills();

  const core = [...CORE_NOTICES];
  const background = buildBackgroundNotices();
  for (let i = 0; i < core.length; i += 1) {
    await seedOpportunity(core[i], i);
  }
  for (let i = 0; i < background.length; i += 1) {
    await seedOpportunity(background[i], core.length + i);
  }

  const supplierIds = await seedSuppliers();
  await seedQuotes(supplierIds);
  await seedCompanyQualifications();
  await seedLog();

  const stats = await selfCheck();
  printStats(stats);
  return stats;
}

const lifecycleEvent = process.env.npm_lifecycle_event;
const argv1 = process.argv[1] ?? "";
const invokedDirectly =
  /(^|[\\/])seed\.(ts|mts|cts|js|mjs)$/.test(argv1) ||
  lifecycleEvent === "demo:seed";

if (invokedDirectly) {
  seed()
    .then(async () => {
      await prisma.$disconnect();
      process.exit(0);
    })
    .catch(async (error) => {
      console.error("[demo:seed] 失败：", error);
      await prisma.$disconnect().catch(() => undefined);
      process.exit(1);
    });
}
