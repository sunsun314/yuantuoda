/**
 * Demo 用到的地区 / 品类字典。
 * 前端筛选下拉、列表展示都可直接复用，避免各自硬编码。
 */
import {
  REGION_TREE,
  type RegionCityOption,
  type RegionProvinceOption,
} from "./region-data";

export type { RegionCityOption, RegionProvinceOption };
export { REGION_TREE };

export interface DictOption {
  code: string;
  name: string;
  short?: string;
}

/** 省级选项（34 个省级行政区）。 */
export const PROVINCE_OPTIONS: DictOption[] = REGION_TREE.map((item) => ({
  code: item.code,
  name: item.name,
  short: item.short,
}));

/** 全部省 / 市选项的扁平列表，兼容原有地区下拉、导入和展示。 */
export const REGION_OPTIONS: DictOption[] = REGION_TREE.flatMap((province) => [
  { code: province.code, name: province.name, short: province.short },
  ...province.cities.map((city) => ({
    code: city.code,
    name: `${province.name}${city.name}`,
    short: city.short,
  })),
]);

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
  { code: "crccep", name: "铁建云链", short: "铁建云链" },
  { code: "crecgec", name: "鲁班网", short: "鲁班网" },
  { code: "daqihui", name: "大企汇", short: "大企汇" },
  { code: "manual", name: "手工录入", short: "手工" },
  { code: "demo", name: "演示数据", short: "演示" },
];

/** 真实爬虫来源（爬虫管理按来源分页展示）。 */
export const CRAWLER_SOURCE_OPTIONS: DictOption[] = NOTICE_SOURCE_OPTIONS.filter(
  (item) => ["crecgec", "crccep", "daqihui"].includes(item.code),
);

/** 爬虫来源说明，用于管理卡片。 */
export const CRAWLER_SOURCE_DESCRIPTIONS: Record<string, string> = {
  crecgec: "鲁班网，登录时自动识别图片验证码，支持下载招标附件。",
  crccep: "铁建云链登录后采集，身份固定为客户及供应商，需在爬虫管理中维护账号密码。",
  daqihui: "大企汇近三天询价商机，按目标公司 companyId 采集，支持附件下载。",
};

/** 爬虫默认平台地址。 */
export const CRAWLER_DEFAULT_BASE_URLS: Record<string, string> = {
  crecgec: "https://eproport.crecgec.com/",
  crccep: "https://bid.crccep.cn/",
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
const provinceByPrefix = new Map(
  REGION_TREE.map((item) => [item.code.slice(0, 2), item]),
);
const provinceByCode = new Map(REGION_TREE.map((item) => [item.code, item]));

/** 根据 6 位地区码（省 / 市 / 区县）解析对应字典项。 */
function resolveRegionOption(
  code: string | null | undefined,
): DictOption | null {
  if (!code) return null;
  const normalized = code.trim();
  if (!normalized) return null;
  const exact = regionByCode.get(normalized);
  if (exact) return exact;
  if (normalized.length >= 4) {
    const city = regionByCode.get(`${normalized.slice(0, 4)}00`);
    if (city) return city;
  }
  const province = provinceByPrefix.get(normalized.slice(0, 2));
  return province
    ? { code: province.code, name: province.name, short: province.short }
    : null;
}

export function regionName(code: string | null | undefined): string | null {
  return resolveRegionOption(code)?.name ?? null;
}

export function regionShortName(code: string | null | undefined): string | null {
  const option = resolveRegionOption(code);
  if (!option) return null;
  return option.short ?? option.name ?? null;
}

export function provinceCodeOfRegion(code: string | null | undefined): string {
  const normalized = (code ?? "").trim();
  if (!normalized) return "";
  return provinceByPrefix.get(normalized.slice(0, 2))?.code ?? "";
}

export function provinceOptionOfRegion(
  code: string | null | undefined,
): RegionProvinceOption | null {
  const normalized = (code ?? "").trim();
  if (!normalized) return null;
  return provinceByPrefix.get(normalized.slice(0, 2)) ?? null;
}

export function citiesOfProvince(
  provinceCode: string | null | undefined,
): RegionCityOption[] {
  const normalized = (provinceCode ?? "").trim();
  if (!normalized) return [];
  return (
    provinceByCode.get(normalized)?.cities ??
    provinceByPrefix.get(normalized.slice(0, 2))?.cities ??
    []
  );
}

export function categoryName(code: string | null | undefined): string | null {
  if (!code) return null;
  return CATEGORY_OPTIONS.find((item) => item.code === code)?.name ?? null;
}
