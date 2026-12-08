"use client";

/**
 * 供应商管理的「接线层」。
 *
 * 页面只依赖本文件导出的 7 个函数，签名与 `docs/demo-contracts.md` 第 5 节一致：
 *   listSuppliers({ keyword?, status?, page?, pageSize? }) -> { items, total }
 *   getSupplier({ id })                                  -> SupplierDetail
 *   createSupplier(SupplierInput)                        -> { id }
 *   updateSupplier({ id, ...SupplierInput })             -> { id }
 *   setSupplierBlacklist({ id, blacklisted, reason? })   -> { id, blacklisted, status }
 *   deleteSupplier({ id })                               -> { id }
 *   fetchSupplierStats()                                -> 统计（组合调用，供页头使用）
 *
 * 职责：
 * 1) 转调真实 Server Action（lib/actions/supplier-admin.ts）；
 * 2) 把返回值归一化成 `components/supplier-types.ts` 的稳定形状：
 *    Decimal 字符串 → number、地区码 → 地区简称、品类字符串 → {code,name}、
 *    缺 status 时按 blacklisted 推导、错误消息兜底中文。
 *
 * 页面不直接 import lib/actions/*，后端拆文件时只改这里。
 */

import { categoryName, regionName, regionShortName } from "@/lib/dictionaries";
import {
  createSupplier as actionCreateSupplier,
  deleteSupplier as actionDeleteSupplier,
  getSupplier as actionGetSupplier,
  listSuppliers as actionListSuppliers,
  setSupplierBlacklist as actionSetSupplierBlacklist,
  updateSupplier as actionUpdateSupplier,
} from "@/lib/actions/supplier-admin";
import {
  isSupplierStatus,
  isSupplierType,
  type SetSupplierBlacklistResult,
  type SupplierActionResult,
  type SupplierCategory,
  type SupplierDetail,
  type SupplierInput,
  type SupplierListQuery,
  type SupplierListResult,
  type SupplierListStats,
  type SupplierListItem,
  type SupplierPhoto,
  type SupplierQualification,
  type SupplierStatus,
} from "@/components/supplier-types";

// ------------------------------------------------------------
// 归一化
// ------------------------------------------------------------

type Row = Record<string, unknown>;

function asRow(value: unknown): Row {
  return value && typeof value === "object" ? (value as Row) : {};
}

function num(value: unknown, fallback = 0): number {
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
  return value.map((item) => String(item ?? "").trim()).filter((item) => item.length > 0);
}

/** supplier.categories 允许 [{code,name}] 或 ["0101"] 两种历史形状。 */
function toCategories(value: unknown): SupplierCategory[] {
  if (!Array.isArray(value)) return [];
  const result: SupplierCategory[] = [];
  for (const raw of value) {
    if (typeof raw === "string") {
      const code = raw.trim();
      if (!code) continue;
      result.push({ code, name: categoryName(code) ?? code });
      continue;
    }
    const row = asRow(raw);
    const code = text(row.code, "");
    const name = text(row.name, "");
    if (!code && !name) continue;
    result.push({ code: code || name, name: name || categoryName(code) || code });
  }
  return result;
}

/**
 * supplier.regions 存 6 位地区码。镜像里保留原始码（编辑回填需要），
 * 列表展示用 `regionLabels()` 转成「广州 / 深圳」。
 */
function toRegionCodes(value: unknown): string[] {
  return textList(value);
}
/** supplier.photos 实体证明照片，最多 10 张。 */
function toPhotos(value: unknown): SupplierPhoto[] {
  if (!Array.isArray(value)) return [];
  const photos: SupplierPhoto[] = [];
  for (const raw of value) {
    const row = asRow(raw);
    const name = text(row.name, "");
    const path = text(row.path, "");
    if (!name || !path) continue;
    photos.push({ name, path, size: num(row.size, 0) });
    if (photos.length >= 10) break;
  }
  return photos;
}

/** 地区码 → 展示名；非 6 位码原样返回（兼容后端已转好名字的情况）。 */
export function regionLabels(regions: string[]): string[] {
  return regions.map((region) =>
    /^\d{6}$/.test(region) ? (regionShortName(region) ?? regionName(region) ?? region) : region,
  );
}

function toStatus(value: unknown, blacklisted: boolean): SupplierStatus {
  if (isSupplierStatus(value)) return value;
  return blacklisted ? "BLACKLISTED" : "ACTIVE";
}

function toQualifications(value: unknown): SupplierQualification[] {
  if (!Array.isArray(value)) return [];
  const result: SupplierQualification[] = [];
  for (const raw of value) {
    const row = asRow(raw);
    const type = text(row.type, "");
    if (!type) continue;
    const filePath = textOrNull(row.file_path ?? row.filePath);
    const number = textOrNull(row.number);
    const expiresAt = textOrNull(row.expires_at ?? row.expiresAt);
    const verifiedAt = textOrNull(row.verified_at ?? row.verifiedAt);
    result.push({
      type,
      ...(filePath ? { file_path: filePath } : {}),
      ...(number ? { number } : {}),
      ...(expiresAt ? { expires_at: expiresAt } : {}),
      ...(verifiedAt ? { verified_at: verifiedAt } : {}),
    });
  }
  return result;
}

export function toSupplierListItem(raw: unknown): SupplierListItem {
  const row = asRow(raw);
  const blacklisted = Boolean(row.blacklisted ?? row.isBlacklisted);
  const regionCode = textOrNull(row.regionCode ?? row.region_code);
  const rawType = row.supplierType ?? row.supplier_type;
  return {
    id: text(row.id ?? row.supplierId ?? row.supplier_id, ""),
    supplierCode: textOrNull(row.supplierCode ?? row.supplier_code),
    name: text(row.name, "未命名供应商"),
    shortName: textOrNull(row.shortName ?? row.short_name),
    supplierType: isSupplierType(rawType) ? rawType : "TRADER",
    regionCode,
    regionName:
      textOrNull(row.regionName ?? row.region_name) ??
      (regionCode ? regionName(regionCode) : null),
    province: textOrNull(row.province),
    city: textOrNull(row.city),
    primaryCategory: textOrNull(row.primaryCategory ?? row.primary_category),
    mainProducts: textOrNull(row.mainProducts ?? row.main_products),
    supplyCategorySummary: textOrNull(
      row.supplyCategorySummary ?? row.supply_category_summary,
    ),
    contactName: textOrNull(row.contactName ?? row.contact_name),
    contactPhone: textOrNull(row.contactPhone ?? row.contact_phone),
    wechat: textOrNull(row.wechat),
    photos: toPhotos(row.photos),
    categories: toCategories(row.categories),
    regions: toRegionCodes(row.regions),
    quoteCount: num(row.quoteCount ?? row.quote_count, 0),
    dealCount: num(row.dealCount ?? row.deal_count, 0),
    rating: numOrNull(row.rating),
    blacklisted,
    status: toStatus(row.status, blacklisted),
    remark: textOrNull(row.remark),
    credentialExpired: Boolean(row.credentialExpired ?? row.credential_expired),
  };
}

export function toSupplierDetail(raw: unknown): SupplierDetail {
  const row = asRow(raw);
  const base = toSupplierListItem(row);
  return {
    ...base,
    creditCode: textOrNull(row.creditCode ?? row.credit_code),
    address: textOrNull(row.address),
    paymentTerms: textOrNull(row.paymentTerms ?? row.payment_terms),
    capacity: numOrNull(row.capacity),
    moq: numOrNull(row.moq),
    qualifications: toQualifications(row.qualifications),
    createdAt: text(row.createdAt ?? row.created_at, ""),
  };
}

function toListResult(raw: unknown): SupplierListResult {
  const row = asRow(raw);
  const items = Array.isArray(row.items) ? row.items.map(toSupplierListItem) : [];
  const total = numOrNull(row.total) ?? items.length;
  return { items, total };
}

// ------------------------------------------------------------
// Action 转调
// ------------------------------------------------------------

export async function listSuppliers(
  input: SupplierListQuery,
): Promise<SupplierActionResult<SupplierListResult>> {
  try {
    const result = await actionListSuppliers({
      keyword: input.keyword?.trim() || undefined,
      status: input.status,
      page: input.page,
      pageSize: input.pageSize,
    });
    if (!result.ok) return result;
    return { ok: true, data: toListResult(result.data) };
  } catch {
    return { ok: false, error: "供应商列表加载失败，请稍后重试" };
  }
}

/**
 * 页头统计（共 N 家 / 正常 / 拉黑 / 停用）。
 * 契约里 listSuppliers 只回 { items, total }，因此按状态各取一次 total（pageSize=1），
 * 结果精确且与列表分页无关，四次请求并行。
 */
export async function fetchSupplierStats(): Promise<SupplierActionResult<SupplierListStats>> {
  try {
    const [all, active, blacklisted, inactive] = await Promise.all([
      actionListSuppliers({ page: 1, pageSize: 1 }),
      actionListSuppliers({ status: "ACTIVE", page: 1, pageSize: 1 }),
      actionListSuppliers({ status: "BLACKLISTED", page: 1, pageSize: 1 }),
      actionListSuppliers({ status: "INACTIVE", page: 1, pageSize: 1 }),
    ]);

    if (!all.ok) return all;

    const readTotal = (result: { ok: true; data: unknown } | { ok: false; error: string }) =>
      result.ok ? (numOrNull(asRow(result.data).total) ?? 0) : 0;

    return {
      ok: true,
      data: {
        total: readTotal(all),
        active: readTotal(active),
        blacklisted: readTotal(blacklisted),
        inactive: readTotal(inactive),
      },
    };
  } catch {
    return { ok: false, error: "供应商统计加载失败，请稍后重试" };
  }
}

export async function getSupplier(input: {
  id: string;
}): Promise<SupplierActionResult<SupplierDetail>> {
  try {
    const result = await actionGetSupplier({ id: input.id });
    if (!result.ok) return result;
    return { ok: true, data: toSupplierDetail(result.data) };
  } catch {
    return { ok: false, error: "供应商资料加载失败，请稍后重试" };
  }
}

export async function createSupplier(
  input: SupplierInput,
): Promise<SupplierActionResult<{ id: string }>> {
  try {
    const result = await actionCreateSupplier(input);
    if (!result.ok) return result;
    const id = text(asRow(result.data).id, "");
    if (!id) return { ok: false, error: "供应商已创建，但未返回编号，请刷新列表确认" };
    return { ok: true, data: { id } };
  } catch {
    return { ok: false, error: "新增供应商失败，请稍后重试" };
  }
}

export async function updateSupplier(
  input: { id: string } & SupplierInput,
): Promise<SupplierActionResult<{ id: string }>> {
  try {
    const result = await actionUpdateSupplier(input);
    if (!result.ok) return result;
    const id = text(asRow(result.data).id, input.id);
    return { ok: true, data: { id } };
  } catch {
    return { ok: false, error: "保存供应商失败，请稍后重试" };
  }
}

export async function setSupplierBlacklist(input: {
  id: string;
  blacklisted: boolean;
  reason?: string;
}): Promise<SupplierActionResult<SetSupplierBlacklistResult>> {
  try {
    const result = await actionSetSupplierBlacklist({
      id: input.id,
      blacklisted: input.blacklisted,
      reason: input.reason,
    });
    if (!result.ok) return result;
    const row = asRow(result.data);
    const blacklisted = Boolean(row.blacklisted ?? input.blacklisted);
    return {
      ok: true,
      data: {
        id: text(row.id, input.id),
        blacklisted,
        status: toStatus(row.status, blacklisted),
      },
    };
  } catch {
    return {
      ok: false,
      error: input.blacklisted ? "拉黑供应商失败，请稍后重试" : "取消拉黑失败，请稍后重试",
    };
  }
}

export async function deleteSupplier(input: {
  id: string;
}): Promise<SupplierActionResult<{ id: string }>> {
  try {
    const result = await actionDeleteSupplier({ id: input.id });
    if (!result.ok) return result;
    return { ok: true, data: { id: text(asRow(result.data).id, input.id) } };
  } catch {
    return { ok: false, error: "删除供应商失败，请稍后重试" };
  }
}
