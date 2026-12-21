"use client";

/**
 * 匹配 / 询价 / 报价的「接线层」。
 *
 * 页面只依赖本文件导出的四个函数，签名与 `docs/demo-contracts.md` 第 5 节一致：
 *   matchSuppliers({ opportunityId })  -> SupplierMatch[]
 *   createInquiry({ opportunityId, supplierIds }) -> { inquiryCount, stage }
 *   listQuotes({ opportunityId })      -> QuoteSummary[]
 *   selectQuote({ opportunityId, quoteId }) -> { stage, selectedQuoteId }
 *
 * 职责只有两件事：
 * 1) 转调真实 Server Action（lib/actions/supplier.ts、lib/actions/quote.ts）；
 * 2) 把返回值归一化成页面稳定形状：金额字符串 → number、地区码 → 地区简称、缺字段兜底。
 *
 * 页面不直接 import lib/actions/*，D3 若调整 Action 文件拆分，只改这里。
 */

import { regionShortName } from "@/lib/dictionaries";
import {
  createInquiry as actionCreateInquiry,
  listQuotes as actionListQuotes,
  recommendQuotes as actionRecommendQuotes,
  selectGroupQuote as actionSelectGroupQuote,
  selectQuote as actionSelectQuote,
  upsertQuote as actionUpsertQuote,
} from "@/lib/actions/quote";
import { listSuppliers as actionListSuppliers } from "@/lib/actions/supplier-admin";
import { matchSuppliers as actionMatchSuppliers } from "@/lib/actions/supplier";
import type {
  ActionResult,
  CreateInquiryResult,
  QuoteItem,
  QuoteItemInput,
  QuoteRecommendationItem,
  QuoteSummary,
  SelectQuoteResult,
  SupplierMatch,
} from "@/components/quote-types";

// ------------------------------------------------------------
// 归一化：后端 DTO -> 页面稳定形状
// ------------------------------------------------------------

type Row = Record<string, unknown>;

function asRow(value: unknown): Row {
  return value && typeof value === "object" ? (value as Row) : {};
}

export function num(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function text(value: unknown, fallback = ""): string {
  return textOrNull(value) ?? fallback;
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item ?? "")).filter((item) => item.trim().length > 0);
}

/** 后端 regions 是 6 位地区码（440100），展示时转成地区简称（广州）。 */
function regionList(value: unknown): string[] {
  return textList(value).map((region) =>
    /^\d{6}$/.test(region) ? (regionShortName(region) ?? region) : region,
  );
}

function toItems(value: unknown): QuoteItem[] {
  if (!Array.isArray(value)) return [];
  return value.map((raw) => {
    const row = asRow(raw);
    return {
      lineNo: num(row.lineNo ?? row.line_no, 0),
      name: text(row.name, "—"),
      spec: text(row.spec, "—"),
      unit: text(row.unit, ""),
      qty: num(row.qty, 0),
      unitPrice: num(row.unitPrice ?? row.unit_price, 0),
      taxFactoryPrice: numOrNull(
        row.taxFactoryPrice ?? row.tax_factory_price ?? row.basePrice ?? row.base_price,
      ),
      taxFreightFee: numOrNull(
        row.taxFreightFee ?? row.tax_freight_fee ?? row.comprehensiveFee ?? row.comprehensive_fee,
      ),
      taxArrivalPrice: numOrNull(
        row.taxArrivalPrice ?? row.tax_arrival_price ?? row.unitPrice ?? row.unit_price,
      ),
      taxIncluded:
        typeof (row.taxIncluded ?? row.tax_included) === "boolean"
          ? Boolean(row.taxIncluded ?? row.tax_included)
          : null,
      basePrice: numOrNull(row.basePrice ?? row.base_price),
      comprehensiveFee: numOrNull(row.comprehensiveFee ?? row.comprehensive_fee),
      taxRate: numOrNull(row.taxRate ?? row.tax_rate),
      amount: num(row.amount, 0),
      remark: text(row.remark, ""),
      brand: text(row.brand, ""),
      deliveryDate: text(row.deliveryDate ?? row.delivery_date, ""),
      groupId: textOrNull(row.groupId ?? row.group_id),
      groupName: textOrNull(row.groupName ?? row.group_name),
      rowIndex: numOrNull(row.rowIndex ?? row.row_index),
    };
  });
}

export function toSupplierMatch(raw: unknown): SupplierMatch {
  const row = asRow(raw);
  return {
    supplierId: text(row.supplierId ?? row.supplier_id ?? row.id, ""),
    supplierCode: textOrNull(row.supplierCode ?? row.supplier_code),
    name: text(row.name, "未命名供应商"),
    categories: textList(row.categories),
    regions: regionList(row.regions),
    contactPhoneMasked: textOrNull(row.contactPhoneMasked ?? row.contact_phone_masked),
    rating: numOrNull(row.rating),
    quoteCount: num(row.quoteCount ?? row.quote_count, 0),
    dealCount: num(row.dealCount ?? row.deal_count, 0),
    matchScore: Math.max(0, Math.min(100, Math.round(num(row.matchScore ?? row.match_score, 0)))),
    reasons: textList(row.reasons),
    missing: textList(row.missing),
    blacklisted: Boolean(row.blacklisted),
    credentialExpired: Boolean(row.credentialExpired ?? row.credential_expired),
  };
}

export function toQuoteSummary(raw: unknown): QuoteSummary {
  const row = asRow(raw);
  const status = text(row.status, "RECEIVED");
  return {
    id: text(row.id ?? row.quoteId ?? row.quote_id, ""),
    supplierId: text(row.supplierId ?? row.supplier_id, ""),
    supplierName: text(row.supplierName ?? row.supplier_name, "未知供应商"),
    finalCost: num(row.finalCost ?? row.final_cost, 0),
    quotedTotal: num(
      row.quotedTotal ?? row.quoted_total,
      num(row.finalCost ?? row.final_cost, 0),
    ),
    goodsCost: num(row.goodsCost ?? row.goods_cost, 0),
    freightCost: num(row.freightCost ?? row.freight_cost, 0),
    taxCost: num(row.taxCost ?? row.tax_cost, 0),
    otherCost: num(row.otherCost ?? row.other_cost, 0),
    taxIncluded:
      typeof (row.taxIncluded ?? row.tax_included) === "boolean"
        ? Boolean(row.taxIncluded ?? row.tax_included)
        : null,
    status:
      status === "DRAFT" || status === "NORMALIZED" || status === "INVALID"
        ? status
        : "RECEIVED",
    isSelected: Boolean(row.isSelected ?? row.is_selected),
    items: toItems(row.items),
  };
}

// ------------------------------------------------------------
// 四个 Action 转调
// ------------------------------------------------------------

/** matchSuppliers：黑名单后端已排除，前端再兜底过滤一次 */
export async function matchSuppliers(input: {
  opportunityId: string;
}): Promise<ActionResult<SupplierMatch[]>> {
  const result = await actionMatchSuppliers({ opportunityId: input.opportunityId });
  if (!result.ok) return result;
  return {
    ok: true,
    data: result.data
      .map(toSupplierMatch)
      .filter((supplier) => !supplier.blacklisted)
      .sort((a, b) => b.matchScore - a.matchScore),
  };
}

export async function createInquiry(input: {
  opportunityId: string;
  supplierIds: string[];
  groups?: Array<{ groupId: string; supplierIds: string[] }>;
}): Promise<ActionResult<CreateInquiryResult>> {
  const result = await actionCreateInquiry({
    opportunityId: input.opportunityId,
    supplierIds: input.supplierIds,
    groups: input.groups,
  });
  if (!result.ok) return result;
  return {
    ok: true,
    data: { inquiryCount: result.data.inquiryCount, stage: result.data.stage },
  };
}

/** listQuotes：后端已按 finalCost 升序，前端再排序兜底 */
export async function listQuotes(input: {
  opportunityId: string;
}): Promise<ActionResult<QuoteSummary[]>> {
  const result = await actionListQuotes({ opportunityId: input.opportunityId });
  if (!result.ok) return result;
  return {
    ok: true,
    data: result.data
      .map(toQuoteSummary)
      .sort((a, b) => a.finalCost - b.finalCost),
  };
}

export async function selectGroupQuote(input: {
  opportunityId: string;
  groupId: string;
  quoteId: string;
  actorId?: string;
}) {
  return actionSelectGroupQuote(input);
}

export async function selectQuote(input: {
  opportunityId: string;
  quoteId: string;
}): Promise<ActionResult<SelectQuoteResult>> {
  const result = await actionSelectQuote({
    opportunityId: input.opportunityId,
    quoteId: input.quoteId,
  });
  if (!result.ok) return result;
  return {
    ok: true,
    data: {
      stage: result.data.stage,
      selectedQuoteId: result.data.selectedQuoteId,
    },
  };
}

export interface SupplierOption {
  id: string;
  name: string;
  supplierCode: string | null;
}

/** 报价录入可选的供应商：正常状态、未被拉黑 */
export async function fetchSupplierOptions(): Promise<ActionResult<SupplierOption[]>> {
  const result = await actionListSuppliers({ status: "ACTIVE", pageSize: 100 });
  if (!result.ok) return result;
  return {
    ok: true,
    data: result.data.items
      .filter((supplier) => !supplier.blacklisted)
      .map((supplier) => ({
        id: supplier.id,
        name: supplier.name,
        supplierCode: supplier.supplierCode,
      })),
  };
}

export async function saveQuote(input: {
  opportunityId: string;
  supplierId: string;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  quotedTotal?: number | null;
  taxArrivalPrice?: number | null;
  taxIncluded?: boolean | null;
  items?: QuoteItemInput[];
}): Promise<ActionResult<{ id: string }>> {
  const result = await actionUpsertQuote({
    opportunityId: input.opportunityId,
    supplierId: input.supplierId,
    goodsCost: input.goodsCost,
    freightCost: input.freightCost,
    taxCost: input.taxCost,
    otherCost: input.otherCost,
    quotedTotal: input.quotedTotal ?? null,
    taxArrivalPrice: input.taxArrivalPrice ?? null,
    taxIncluded: input.taxIncluded ?? null,
    items: input.items,
  });
  if (!result.ok) return result;
  return { ok: true, data: { id: result.data.quoteId } };
}

export async function fetchQuoteRecommendations(input: {
  opportunityId: string;
}): Promise<ActionResult<QuoteRecommendationItem[]>> {
  const result = await actionRecommendQuotes({ opportunityId: input.opportunityId });
  if (!result.ok) return result;
  return { ok: true, data: result.data.items };
}
