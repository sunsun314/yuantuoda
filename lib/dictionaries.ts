/**
 * Demo 用到的地区 / 品类字典。
 * 前端筛选下拉、列表展示都可直接复用，避免各自硬编码。
 */

export interface DictOption {
  code: string;
  name: string;
  short?: string;
}

export const REGION_OPTIONS: DictOption[] = [
  { code: "440000", name: "广东省", short: "广东" },
  { code: "440100", name: "广东省广州市", short: "广州" },
  { code: "440300", name: "广东省深圳市", short: "深圳" },
  { code: "440600", name: "广东省佛山市", short: "佛山" },
  { code: "441900", name: "广东省东莞市", short: "东莞" },
  { code: "450000", name: "广西壮族自治区", short: "广西" },
  { code: "450100", name: "广西壮族自治区南宁市", short: "南宁" },
  { code: "430000", name: "湖南省", short: "湖南" },
  { code: "430100", name: "湖南省长沙市", short: "长沙" },
  { code: "210000", name: "辽宁省", short: "辽宁" },
  { code: "210100", name: "辽宁省沈阳市", short: "沈阳" },
  { code: "330000", name: "浙江省", short: "浙江" },
  { code: "330900", name: "浙江省舟山市", short: "舟山" },
  { code: "130000", name: "河北省", short: "河北" },
  { code: "130600", name: "河北省保定市", short: "保定" },
  { code: "350000", name: "福建省", short: "福建" },
  { code: "350200", name: "福建省厦门市", short: "厦门" },
  { code: "310000", name: "上海市", short: "上海" },
  { code: "320000", name: "江苏省", short: "江苏" },
  { code: "420000", name: "湖北省", short: "湖北" },
];

export const CATEGORY_OPTIONS: DictOption[] = [
  { code: "0101", name: "劳保用品", short: "劳保" },
  { code: "0201", name: "五金配件", short: "五金" },
  { code: "0301", name: "低压电气", short: "电气" },
  { code: "0401", name: "办公用品", short: "办公" },
  { code: "0501", name: "包装材料", short: "包装" },
];

/** 标讯来源：code 存库，name 用于列表与详情展示。 */
export const NOTICE_SOURCE_OPTIONS: DictOption[] = [
  { code: "ccgp", name: "中国政府采购网", short: "政府采购网" },
  { code: "ggzy", name: "全国公共资源交易平台", short: "公共资源交易" },
  { code: "gd_zfcg", name: "广东省政府采购网", short: "广东政采" },
  { code: "crccep", name: "中建云采", short: "中建云采" },
  { code: "crecgec", name: "中国中铁采购电子商务平台", short: "中铁鲁班" },
  { code: "daqihui", name: "大企汇", short: "大企汇" },
  { code: "demo", name: "演示数据", short: "演示" },
];

/** 真实爬虫来源（爬虫管理按来源分页展示）。 */
export const CRAWLER_SOURCE_OPTIONS: DictOption[] = NOTICE_SOURCE_OPTIONS.filter(
  (item) => ["crecgec", "crccep", "daqihui"].includes(item.code),
);

/** 爬虫来源说明，用于管理卡片。 */
export const CRAWLER_SOURCE_DESCRIPTIONS: Record<string, string> = {
  crecgec: "中国中铁电子采购平台，需要人工登录会话，支持下载招标附件。",
  crccep: "中建云采招标公告，公开接口无需登录，自动生成公告 PDF。",
  daqihui: "大企汇企业采购与招投标信息平台，采集方式待接入。",
};

/** 爬虫默认平台地址。 */
export const CRAWLER_DEFAULT_BASE_URLS: Record<string, string> = {
  crecgec: "https://eproport.crecgec.com/",
  crccep: "https://www.crccep.cn/",
  daqihui: "https://www.daqihui.com/go",
};

const noticeSourceByCode = new Map(
  NOTICE_SOURCE_OPTIONS.map((item) => [item.code, item]),
);

export function noticeSourceName(code: string | null | undefined): string {
  if (!code) return "未知来源";
  return noticeSourceByCode.get(code)?.name ?? code;
}

const regionByCode = new Map(REGION_OPTIONS.map((item) => [item.code, item]));

/** 6 位码精确查，查不到按前 2 位省码回退。 */
export function regionName(code: string | null | undefined): string | null {
  if (!code) return null;
  const exact = regionByCode.get(code);
  if (exact) return exact.name;
  const province = REGION_OPTIONS.find(
    (item) => item.code.endsWith("0000") && item.code.slice(0, 2) === code.slice(0, 2),
  );
  return province?.name ?? null;
}

export function regionShortName(code: string | null | undefined): string | null {
  const name = regionName(code);
  if (!name) return null;
  return REGION_OPTIONS.find((item) => item.name === name)?.short ?? name;
}

export function categoryName(code: string | null | undefined): string | null {
  if (!code) return null;
  return CATEGORY_OPTIONS.find((item) => item.code === code)?.name ?? null;
}

// ------------------------------------------------------------
// 公司资质类型
// ------------------------------------------------------------

export const COMPANY_QUALIFICATION_TYPES: DictOption[] = [
  { code: "BUSINESS_LICENSE", name: "营业执照", short: "营业执照" },
  { code: "ISO9001", name: "质量管理体系认证（ISO9001）", short: "ISO9001" },
  { code: "ISO14001", name: "环境管理体系认证（ISO14001）", short: "ISO14001" },
  { code: "ISO45001", name: "职业健康安全体系认证（ISO45001）", short: "ISO45001" },
  { code: "SAFETY_PRODUCTION", name: "安全生产许可证", short: "安全生产" },
  { code: "CONSTRUCTION", name: "建筑业企业资质", short: "建筑业资质" },
  { code: "OTHER", name: "其他资质", short: "其他" },
];

const companyQualificationTypeByCode = new Map(
  COMPANY_QUALIFICATION_TYPES.map((item) => [item.code, item]),
);

export function companyQualificationTypeName(
  code: string | null | undefined,
): string {
  if (!code) return "未分类";
  return companyQualificationTypeByCode.get(code)?.name ?? code;
}

export function isCompanyQualificationType(value: unknown): value is string {
  return (
    typeof value === "string" && companyQualificationTypeByCode.has(value)
  );
}
