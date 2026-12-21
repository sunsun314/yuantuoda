/**
 * DEMO_MIRROR: 前端本地镜像类型，逐字对齐 `docs/demo-contracts.md` 第 4 节
 * 「匹配与报价 DTO」与第 5 节 `ActionResult`。
 *
 * 为什么单独放一份：
 * - 后端 lib/actions/supplier.ts、quote.ts 与本轮前端并行开发，直接 import lib/types
 *   会在后端类型尚未落地时阻塞编译；
 * - 这里只做「形状镜像」，不引用 lib/ 下任何模块，后端就绪后本文件可整体删除，
 *   改为 import type { SupplierMatch, QuoteSummary } from "@/lib/types"。
 */

/** 与契约一致的统一返回结构 */
export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string };

/** matchSuppliers 返回元素 */
export interface SupplierMatch {
  supplierId: string;
  supplierCode: string | null;
  name: string;
  categories: string[];
  regions: string[];
  contactPhoneMasked: string | null;
  rating: number | null;
  /** 历史报价次数 */
  quoteCount: number;
  /** 历史成交次数 */
  dealCount: number;
  /** 0-100，规则算出 */
  matchScore: number;
  /** ["品类匹配：劳保", "覆盖广东"] */
  reasons: string[];
  /** ["无食品经营资质"] */
  missing: string[];
  blacklisted: boolean;
  credentialExpired: boolean;
}

export type QuoteStatus = "DRAFT" | "RECEIVED" | "NORMALIZED" | "INVALID";

export interface QuoteItem {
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
  basePrice: number | null;
  comprehensiveFee: number | null;
  taxRate: number | null;
  amount: number;
  remark: string;
  brand: string;
  deliveryDate: string;
  groupId?: string | null;
  groupName?: string | null;
  rowIndex?: number | null;
}

export interface QuoteItemInput {
  lineNo?: number;
  name: string;
  spec?: string;
  unit?: string;
  qty?: number;
  unitPrice?: number;
  taxFactoryPrice?: number | null;
  taxFreightFee?: number | null;
  taxArrivalPrice?: number | null;
  taxIncluded?: boolean | null;
  basePrice?: number | null;
  comprehensiveFee?: number | null;
  taxRate?: number | null;
  amount?: number;
  remark?: string;
  brand?: string;
  deliveryDate?: string;
  groupId?: string | null;
  groupName?: string | null;
  rowIndex?: number | null;
}

/** listQuotes 返回元素 */
export interface QuoteRecommendationItem extends QuoteSummary {
  score: number;
  reasons: string[];
  recommended: boolean;
}

export interface QuoteSummary {
  id: string;
  supplierId: string;
  supplierName: string;
  /** 比价只看这个 */
  finalCost: number;
  /** 分项合计或人工调整后的报价总额 */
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

/**
 * createInquiry 返回。
 * 契约第 5 节给了两种写法（`{ inquiryIds[] }` 与 `{ inquiryCount, stage }`），
 * 这里两者都保留为可选，页面按存在字段取值，后端最终定稿后无需改页面。
 */
export interface CreateInquiryResult {
  inquiryIds?: string[];
  inquiryCount?: number;
  stage?: string;
}

/** selectQuote 返回 */
export interface SelectQuoteResult {
  stage: string;
  selectedQuoteId: string | null;
}

/** 有效报价口径：已收到 / 已归一，与 lib/flow.ts 的 isEffectiveQuote 一致 */
export const EFFECTIVE_QUOTE_STATUS: QuoteStatus[] = ["RECEIVED", "NORMALIZED"];

export function isEffectiveQuote(status: QuoteStatus | string): boolean {
  return status === "RECEIVED" || status === "NORMALIZED";
}
