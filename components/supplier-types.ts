/**
 * 供应商管理的「页面侧类型镜像」（DEMO_MIRROR）。
 *
 * 字段与 `docs/demo-contracts.md` 第 4 节「供应商管理 DTO」逐项一致，
 * 与第 5 节 6 个 Action 的入参 / 出参一一对应。
 *
 * 为什么镜像一层：
 * - 页面与接线层不 import `lib/` 的任何类型，后端拆文件、改内部类型都不影响页面；
 * - 契约冻结的是「形状」，这里就是形状的唯一前端副本；
 * - 真实 Action 返回值在 `components/supplier-data.ts` 里归一化成本文件类型。
 *
 * 注意：本文件只放类型与展示标签，不放业务数据。
 */

export type SupplierType = "MANUFACTURER" | "TRADER" | "AGENT" | "OTHER";

export type SupplierStatus = "ACTIVE" | "INACTIVE" | "BLACKLISTED";

export interface SupplierCategory {
  code: string;
  name: string;
}

/** 实体证明照片 */
export interface SupplierPhoto {
  name: string;
  path: string;
  size: number;
}

export interface SupplierQualification {
  type: string;
  file_path?: string;
  number?: string;
  expires_at?: string;
  verified_at?: string | null;
}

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
  /** 自由文本：微信号 / 微信昵称 / 绑定手机 */
  wechat: string | null;
  /** 实体证明照片，最多 10 张 */
  photos: SupplierPhoto[];
  categories: SupplierCategory[];
  /** 覆盖地区展示名（由 6 位地区码转出） */
  regions: string[];
  quoteCount: number;
  dealCount: number;
  rating: number | null;
  blacklisted: boolean;
  status: SupplierStatus;
  remark: string | null;
  credentialExpired: boolean;
}

/** getSupplier：列表字段 + 详情字段 */
export interface SupplierDetail extends SupplierListItem {
  creditCode: string | null;
  address: string | null;
  paymentTerms: string | null;
  capacity: number | null;
  moq: number | null;
  qualifications: SupplierQualification[];
  createdAt: string;
}

/** createSupplier / updateSupplier 入参（update 额外带 id） */
export interface SupplierInput {
  name: string;
  shortName?: string;
  supplierType: SupplierType;
  creditCode?: string;
  regionCode?: string;
  province?: string;
  city?: string;
  primaryCategory?: string;
  mainProducts?: string;
  supplyCategorySummary?: string;
  address?: string;
  contactName?: string;
  contactPhone?: string;
  wechat?: string;
  photos?: SupplierPhoto[];
  categories: SupplierCategory[];
  regions: string[];
  capacity?: number;
  moq?: number;
  paymentTerms?: string;
  quoteCount?: number;
  dealCount?: number;
  rating?: number;
  remark?: string;
}

export interface SupplierListQuery {
  /** 名称 / 编码 / 联系人 */
  keyword?: string;
  /** ACTIVE / INACTIVE / BLACKLISTED，缺省为全部 */
  status?: SupplierStatus;
  page?: number;
  pageSize?: number;
}

export interface SupplierListResult {
  items: SupplierListItem[];
  total: number;
}

export interface SupplierListStats {
  total: number;
  active: number;
  blacklisted: number;
  inactive: number;
}

export interface SetSupplierBlacklistResult {
  id: string;
  blacklisted: boolean;
  status: SupplierStatus;
}

/** 与契约 ActionResult 同形状的本地镜像 */
export type SupplierActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string };

// ------------------------------------------------------------
// 展示标签
// ------------------------------------------------------------

export const SUPPLIER_TYPE_LABELS: Record<SupplierType, string> = {
  MANUFACTURER: "制造商",
  TRADER: "贸易商",
  AGENT: "代理",
  OTHER: "其他",
};

export const SUPPLIER_TYPE_OPTIONS: { value: SupplierType; label: string }[] = [
  { value: "MANUFACTURER", label: "制造商" },
  { value: "TRADER", label: "贸易商" },
  { value: "AGENT", label: "代理" },
  { value: "OTHER", label: "其他" },
];

export const SUPPLIER_STATUS_LABELS: Record<SupplierStatus, string> = {
  ACTIVE: "正常",
  INACTIVE: "停用",
  BLACKLISTED: "拉黑",
};

export function isSupplierType(value: unknown): value is SupplierType {
  return (
    value === "MANUFACTURER" || value === "TRADER" || value === "AGENT" || value === "OTHER"
  );
}

export function isSupplierStatus(value: unknown): value is SupplierStatus {
  return value === "ACTIVE" || value === "INACTIVE" || value === "BLACKLISTED";
}
