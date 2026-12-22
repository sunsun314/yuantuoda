"use server";

/**
 * 供应商管理（/suppliers）：列表、详情、新增、编辑、拉黑、删除。
 *
 * 与 supplier.ts 的 matchSuppliers 分开：matchSuppliers 只负责匹配评分，
 * 这里负责供应商主数据的维护，所有写操作都写 operation_log。
 *
 * 约定：
 * - supplierCode 由服务端在事务内按现有 SUP-xxx 最大值 +1 生成，不接受前端传入；
 * - categories / regions 以 JSON 字符串入库，DTO 解析成数组；
 * - 删除前检查 supplier_quote，已有报价的供应商只允许停用 / 拉黑；
 * - 失败统一返回中文 ActionResult，不向页面抛未捕获异常。
 */

import type { Prisma, Supplier } from "@prisma/client";

import { decimalToNumber, pickId } from "../convert";
import { loadCategoryNameMap } from "../category-dict";
import { prisma } from "../db";
import { stringifyJson } from "../json";
import { supplierKeywordScore } from "../supplier-search";
import {
  mapSupplierDetail,
  mapSupplierListItem,
  readSupplierCategories,
  readSupplierPhotos,
  readSupplierRegions,
} from "../mappers";
import type {
  ActionResult,
  CreateSupplierResult,
  DeleteSupplierInput,
  DeleteSupplierResult,
  IdInput,
  ListSuppliersParams,
  ListSuppliersResult,
  SetSupplierBlacklistInput,
  SetSupplierBlacklistResult,
  SupplierCategory,
  SupplierDetail,
  SupplierInput,
  SupplierInputWithId,
  SupplierListItem,
  SupplierPhoto,
  SupplierStatus,
  SupplierType,
  UpdateSupplierResult,
} from "../types";
import { resolveActor, writeLog } from "./log";

const SUPPLIER_TYPES: SupplierType[] = [
  "MANUFACTURER",
  "TRADER",
  "AGENT",
  "OTHER",
];

const SUPPLIER_STATUSES: SupplierStatus[] = [
  "ACTIVE",
  "INACTIVE",
  "BLACKLISTED",
];

// ------------------------------------------------------------
// 入参校验 / 归一
// ------------------------------------------------------------

function invalid(error: string): { ok: false; code: string; error: string } {
  return { ok: false, code: "INVALID_INPUT", error };
}

function parseSupplierType(value: unknown): SupplierType | null {
  return typeof value === "string" &&
    SUPPLIER_TYPES.includes(value as SupplierType)
    ? (value as SupplierType)
    : null;
}

function optionalText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length > 0 ? text : null;
}

type ParsedOptionalText =
  | { ok: true; value: string | null | undefined }
  | { ok: false };

/** undefined = 不修改；null / 空串 = 清空；其余 trim 后写入。 */
function parseOptionalText(value: unknown): ParsedOptionalText {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const text = value.trim();
  return { ok: true, value: text.length > 0 ? text : null };
}

type ParsedOptionalNumber =
  | { ok: true; value: number | null | undefined }
  | { ok: false };

function parseOptionalNumber(
  value: unknown,
  options: { integer?: boolean; max?: number } = {},
): ParsedOptionalNumber {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null || value === "") return { ok: true, value: null };
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return { ok: false };
  if (options.integer && !Number.isInteger(num)) return { ok: false };
  if (options.max !== undefined && num > options.max) return { ok: false };
  return { ok: true, value: num };
}

type ParsedCategories =
  | { ok: true; value: SupplierCategory[] }
  | { ok: false; error: string };

/** [{code,name}]；code 必填，name 缺省用字典回填。 */
async function parseCategories(value: unknown): Promise<ParsedCategories> {
  if (!Array.isArray(value)) {
    return { ok: false, error: "供应商品类格式不正确" };
  }
  const categoryNameMap = await loadCategoryNameMap();
  const seen = new Set<string>();
  const list: SupplierCategory[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") {
      return { ok: false, error: "供应商品类格式不正确" };
    }
    const record = item as Record<string, unknown>;
    const code = typeof record.code === "string" ? record.code.trim() : "";
    if (!code) {
      return { ok: false, error: "供应商品类缺少编码" };
    }
    if (seen.has(code)) continue;
    seen.add(code);
    const name =
      categoryNameMap.get(code) ??
      (typeof record.name === "string" && record.name.trim()
        ? record.name.trim()
        : code);
    list.push({ code, name });
  }
  return { ok: true, value: list };
}

type ParsedPhotos =
  | { ok: true; value: SupplierPhoto[] }
  | { ok: false; error: string };

/** [{name,path,size}] 实体证明照片，最多 10 张。 */
function parsePhotos(value: unknown): ParsedPhotos {
  if (value === undefined) return { ok: true, value: [] };
  if (!Array.isArray(value)) {
    return { ok: false, error: "供应商照片格式不正确" };
  }
  const photos: SupplierPhoto[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const name =
      typeof record.name === "string" ? record.name.trim().slice(0, 120) : "";
    const path = typeof record.path === "string" ? record.path.trim() : "";
    if (!name || !path) continue;
    const size = Number(record.size ?? 0);
    photos.push({
      name,
      path,
      size: Number.isFinite(size) ? size : 0,
    });
    if (photos.length >= 10) break;
  }
  return { ok: true, value: photos };
}

type ParsedRegions =
  | { ok: true; value: string[] }
  | { ok: false; error: string };
function parseRegions(value: unknown): ParsedRegions {
  if (!Array.isArray(value)) {
    return { ok: false, error: "供应商覆盖地区格式不正确" };
  }
  const list: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      return { ok: false, error: "供应商覆盖地区格式不正确" };
    }
    const code = item.trim();
    if (code && !list.includes(code)) list.push(code);
  }
  return { ok: true, value: list };
}

// ------------------------------------------------------------
// 业务编号 / 日志快照
// ------------------------------------------------------------

function nextSupplierCode(codes: Array<string | null>): string {
  let max = 0;
  for (const code of codes) {
    const matched = /^SUP-(\d+)$/.exec(code ?? "");
    if (matched) max = Math.max(max, Number(matched[1]));
  }
  return `SUP-${String(max + 1).padStart(3, "0")}`;
}

/** 日志快照：JSON 字段解析成数组，金额转 number，便于前端直接看。 */
function supplierSnapshot(row: Supplier) {
  return {
    id: row.id.toString(),
    supplierCode: row.supplierCode,
    name: row.name,
    shortName: row.shortName,
    supplierType: row.supplierType,
    creditCode: row.creditCode,
    regionCode: row.regionCode,
    province: row.province,
    city: row.city,
    primaryCategory: row.primaryCategory,
    mainProducts: row.mainProducts,
    supplyCategorySummary: row.supplyCategorySummary,
    address: row.address,
    contactName: row.contactName,
    contactPhone: row.contactPhone,
    wechat: row.wechat,
    photos: readSupplierPhotos(row.photos),
    categories: readSupplierCategories(row.categories),
    regions: readSupplierRegions(row.regions),
    capacity: decimalToNumber(row.capacity),
    moq: decimalToNumber(row.moq),
    paymentTerms: row.paymentTerms,
    quoteCount: row.quoteCount,
    dealCount: row.dealCount,
    rating: decimalToNumber(row.rating),
    blacklisted: row.blacklisted,
    status: row.status,
    remark: row.remark,
  };
}

/** 拉黑 / 解除原因追加到 remark，保留原有备注与历史。 */
function appendRemark(
  existing: string | null,
  blacklisted: boolean,
  reason: string,
  now: Date,
): string | null {
  if (!reason) return existing;
  const label = blacklisted ? `拉黑原因：${reason}` : `解除黑名单：${reason}`;
  const stamp = now.toISOString().slice(0, 10);
  const note = `${label}（${stamp}）`;
  const base = existing?.trim();
  return base ? `${base}；${note}` : note;
}

// ------------------------------------------------------------
// 查询
// ------------------------------------------------------------

/**
 * listSuppliers({ keyword?, status?, page?, pageSize? })
 * - keyword 为双向模糊：字段包含输入、输入包含字段，或两边按字序隔字命中；
 * - 比对名称、简称、编号、联系人、微信、主营产品、城市；
 * - status 支持 ACTIVE / INACTIVE / BLACKLISTED / ALL；
 * - 无关键词时按 quoteCount desc、id asc；有关键词时按匹配度优先。
 */
export async function listSuppliers(
  filters: ListSuppliersParams = {},
): Promise<ActionResult<ListSuppliersResult>> {
  try {
    const page = Math.max(1, Math.trunc(Number(filters.page ?? 1)) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Math.trunc(Number(filters.pageSize ?? 20)) || 20),
    );

    const where: Prisma.SupplierWhereInput = {};

    const status = filters.status;
    if (status && status !== "ALL") {
      if (!SUPPLIER_STATUSES.includes(status as SupplierStatus)) {
        return invalid("供应商状态不合法");
      }
      where.status = status;
    }

    const keyword = filters.keyword?.trim();
    if (keyword) {
      const rows = await prisma.supplier.findMany({
        where,
        orderBy: [{ quoteCount: "desc" }, { id: "asc" }],
      });
      const ranked = rows
        .map((row) => ({
          row,
          score: supplierKeywordScore(
            [
              row.name,
              row.shortName,
              row.supplierCode,
              row.mainProducts,
              row.primaryCategory,
            ],
            keyword,
          ),
        }))
        .filter((item) => item.score > 0)
        .sort(
          (a, b) =>
            b.score - a.score ||
            b.row.quoteCount - a.row.quoteCount ||
            a.row.id - b.row.id,
        );
      const start = (page - 1) * pageSize;
      return {
        ok: true,
        data: {
          items: ranked.slice(start, start + pageSize).map((item) => mapSupplierListItem(item.row)),
          total: ranked.length,
        },
      };
    }

    const [total, rows] = await prisma.$transaction([
      prisma.supplier.count({ where }),
      prisma.supplier.findMany({
        where,
        orderBy: [{ quoteCount: "desc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      ok: true,
      data: { items: rows.map(mapSupplierListItem), total },
    };
  } catch (error) {
    console.error("[listSuppliers] 查询供应商失败", error);
    return { ok: false, error: "供应商列表加载失败，请稍后重试" };
  }
}

/** getSupplier({ id })：返回列表字段 + 详情字段。 */
export async function getSupplier(
  input: { id: IdInput } | IdInput,
): Promise<ActionResult<SupplierDetail>> {
  try {
    const id = pickId(input, "id");
    if (id === null) {
      return { ok: false, code: "INVALID_ID", error: "供应商 ID 不合法" };
    }

    const row = await prisma.supplier.findUnique({ where: { id } });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "供应商不存在或已被删除" };
    }

    return { ok: true, data: mapSupplierDetail(row) };
  } catch (error) {
    console.error("[getSupplier] 查询供应商详情失败", error);
    return { ok: false, error: "供应商详情加载失败，请稍后重试" };
  }
}

// ------------------------------------------------------------
// 写操作
// ------------------------------------------------------------

/**
 * createSupplier(input)
 * - name 非空、supplierType 合法、categories / regions 必须是数组；
 * - supplierCode 在事务内按现有最大值 +1（SUP-011）；
 * - 新建供应商固定 ACTIVE / 非黑名单。
 */
export async function createSupplier(
  input: SupplierInput,
): Promise<ActionResult<CreateSupplierResult>> {
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  if (!name) {
    return invalid("供应商名称不能为空");
  }

  const supplierType = parseSupplierType(input.supplierType);
  if (!supplierType) {
    return invalid("请选择有效的供应商类型");
  }

  const categories = await parseCategories(input.categories);
  if (!categories.ok) {
    return invalid(categories.error);
  }
  const regions = parseRegions(input.regions);
  if (!regions.ok) {
    return invalid(regions.error);
  }

  const photos = parsePhotos(input.photos);
  if (!photos.ok) {
    return invalid(photos.error);
  }

  const capacity = parseOptionalNumber(input.capacity);
  if (!capacity.ok) {
    return invalid("产能必须为非负数");
  }
  const moq = parseOptionalNumber(input.moq);
  if (!moq.ok) {
    return invalid("起订量必须为非负数");
  }
  const quoteCount = parseOptionalNumber(input.quoteCount, { integer: true });
  if (!quoteCount.ok) {
    return invalid("历史报价次数必须为非负整数");
  }
  const dealCount = parseOptionalNumber(input.dealCount, { integer: true });
  if (!dealCount.ok) {
    return invalid("历史成交次数必须为非负整数");
  }
  const rating = parseOptionalNumber(input.rating, { max: 5 });
  if (!rating.ok) {
    return invalid("评分必须在 0 ~ 5 之间");
  }

  try {
    const actor = await resolveActor(
      (input as SupplierInput & { actorId?: IdInput }).actorId,
    );

    const created = await prisma.$transaction(async (tx) => {
      const existingCodes = await tx.supplier.findMany({
        where: { supplierCode: { startsWith: "SUP-" } },
        select: { supplierCode: true },
      });
      const supplierCode = nextSupplierCode(
        existingCodes.map((row) => row.supplierCode),
      );

      const now = new Date();
      const row = await tx.supplier.create({
        data: {
          supplierCode,
          name,
          shortName: optionalText(input.shortName),
          supplierType,
          creditCode: optionalText(input.creditCode),
          regionCode: optionalText(input.regionCode),
          province: optionalText(input.province),
          city: optionalText(input.city),
          primaryCategory: optionalText(input.primaryCategory),
          mainProducts: optionalText(input.mainProducts),
          supplyCategorySummary: optionalText(input.supplyCategorySummary),
          address: optionalText(input.address),
          contactName: optionalText(input.contactName),
          contactPhone: optionalText(input.contactPhone),
          wechat: optionalText(input.wechat),
          categories: stringifyJson(categories.value),
          regions: stringifyJson(regions.value),
          photos: stringifyJson(photos.value),
          capacity: capacity.value ?? null,
          moq: moq.value ?? null,
          paymentTerms: optionalText(input.paymentTerms),
          quoteCount: quoteCount.value ?? 0,
          dealCount: dealCount.value ?? 0,
          rating: rating.value ?? null,
          blacklisted: false,
          status: "ACTIVE",
          remark: optionalText(input.remark),
          updatedAt: now,
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "supplier.create",
          bizType: "SUPPLIER",
          bizId: row.id,
          summary: `新增供应商 ${row.name}（${supplierCode}）`,
          after: supplierSnapshot(row),
        },
        tx,
      );

      return row;
    });

    return { ok: true, data: { id: created.id.toString() } };
  } catch (error) {
    console.error("[createSupplier] 新增供应商失败", error);
    return { ok: false, error: "新增供应商失败，请稍后重试" };
  }
}

/**
 * updateSupplier({ id, ...input })
 * - 校验存在；显式传 name 时不能为空；
 * - 更新基础字段 / categories / regions / quoteCount / dealCount / remark；
 * - 不改 supplierCode、status、blacklisted、qualifications。
 */
export async function updateSupplier(
  input: SupplierInputWithId,
): Promise<ActionResult<UpdateSupplierResult>> {
  const id = pickId(input, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "供应商 ID 不合法" };
  }

  if (input.name !== undefined) {
    if (typeof input.name !== "string" || !input.name.trim()) {
      return invalid("供应商名称不能为空");
    }
  }

  const data: Prisma.SupplierUpdateInput = {};

  if (typeof input.name === "string" && input.name.trim()) {
    data.name = input.name.trim();
  }

  if (input.supplierType !== undefined) {
    const supplierType = parseSupplierType(input.supplierType);
    if (!supplierType) {
      return invalid("请选择有效的供应商类型");
    }
    data.supplierType = supplierType;
  }

  const textFields = [
    "shortName",
    "creditCode",
    "regionCode",
    "province",
    "city",
    "primaryCategory",
    "mainProducts",
    "supplyCategorySummary",
    "address",
    "contactName",
    "contactPhone",
    "wechat",
    "paymentTerms",
    "remark",
  ] as const;

  for (const field of textFields) {
    const raw = input[field];
    if (raw === undefined) continue;
    const parsed = parseOptionalText(raw);
    if (!parsed.ok) {
      return invalid("供应商信息格式不正确");
    }
    data[field] = parsed.value ?? null;
  }

  if (input.photos !== undefined) {
    const photos = parsePhotos(input.photos);
    if (!photos.ok) {
      return invalid(photos.error);
    }
    data.photos = stringifyJson(photos.value);
  }

  if (input.categories !== undefined) {
    const categories = await parseCategories(input.categories);
    if (!categories.ok) {
      return invalid(categories.error);
    }
    data.categories = stringifyJson(categories.value);
  }

  if (input.regions !== undefined) {
    const regions = parseRegions(input.regions);
    if (!regions.ok) {
      return invalid(regions.error);
    }
    data.regions = stringifyJson(regions.value);
  }

  if (input.capacity !== undefined) {
    const capacity = parseOptionalNumber(input.capacity);
    if (!capacity.ok) {
      return invalid("产能必须为非负数");
    }
    data.capacity = capacity.value ?? null;
  }

  if (input.moq !== undefined) {
    const moq = parseOptionalNumber(input.moq);
    if (!moq.ok) {
      return invalid("起订量必须为非负数");
    }
    data.moq = moq.value ?? null;
  }

  if (input.quoteCount !== undefined && input.quoteCount !== null) {
    const quoteCount = parseOptionalNumber(input.quoteCount, { integer: true });
    if (!quoteCount.ok) {
      return invalid("历史报价次数必须为非负整数");
    }
    data.quoteCount = quoteCount.value ?? 0;
  }

  if (input.dealCount !== undefined && input.dealCount !== null) {
    const dealCount = parseOptionalNumber(input.dealCount, { integer: true });
    if (!dealCount.ok) {
      return invalid("历史成交次数必须为非负整数");
    }
    data.dealCount = dealCount.value ?? 0;
  }

  if (input.rating !== undefined) {
    const rating = parseOptionalNumber(input.rating, { max: 5 });
    if (!rating.ok) {
      return invalid("评分必须在 0 ~ 5 之间");
    }
    data.rating = rating.value ?? null;
  }

  try {
    const actor = await resolveActor(input.actorId);

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.supplier.findUnique({ where: { id } });
      if (!existing) return null;

      const row = await tx.supplier.update({
        where: { id },
        data: { ...data, updatedAt: new Date() },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "supplier.update",
          bizType: "SUPPLIER",
          bizId: row.id,
          summary: `更新供应商 ${row.name}（${row.supplierCode ?? "-"}）`,
          before: supplierSnapshot(existing),
          after: supplierSnapshot(row),
        },
        tx,
      );

      return row;
    });

    if (!updated) {
      return { ok: false, code: "NOT_FOUND", error: "供应商不存在或已被删除" };
    }

    return { ok: true, data: { id: updated.id.toString() } };
  } catch (error) {
    console.error("[updateSupplier] 更新供应商失败", error);
    return { ok: false, error: "更新供应商失败，请稍后重试" };
  }
}

/**
 * setSupplierBlacklist({ id, blacklisted, reason? })
 * - blacklisted=true → BLACKLISTED；false → ACTIVE；
 * - reason 非空时追加到 remark（保留原有备注与历史记录）；
 * - 状态未变化时不重复写日志，直接返回当前状态。
 */
export async function setSupplierBlacklist(
  input: SetSupplierBlacklistInput,
): Promise<ActionResult<SetSupplierBlacklistResult>> {
  const id = pickId(input, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "供应商 ID 不合法" };
  }
  if (typeof input.blacklisted !== "boolean") {
    return invalid("请指定是否列入黑名单");
  }

  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  const nextStatus: SupplierStatus = input.blacklisted
    ? "BLACKLISTED"
    : "ACTIVE";

  try {
    const actor = await resolveActor(input.actorId);

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.supplier.findUnique({ where: { id } });
      if (!existing) return null;

      if (
        existing.blacklisted === input.blacklisted &&
        existing.status === nextStatus
      ) {
        return {
          id: existing.id.toString(),
          blacklisted: existing.blacklisted,
          status: nextStatus,
        };
      }

      const now = new Date();
      const remark = appendRemark(existing.remark, input.blacklisted, reason, now);
      const row = await tx.supplier.update({
        where: { id },
        data: {
          blacklisted: input.blacklisted,
          status: nextStatus,
          remark,
          updatedAt: now,
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "supplier.blacklist",
          bizType: "SUPPLIER",
          bizId: row.id,
          summary: input.blacklisted
            ? `将供应商 ${row.name}（${row.supplierCode ?? "-"}）列入黑名单`
            : `解除供应商 ${row.name}（${row.supplierCode ?? "-"}）黑名单`,
          before: {
            blacklisted: existing.blacklisted,
            status: existing.status,
            remark: existing.remark,
          },
          after: {
            blacklisted: row.blacklisted,
            status: row.status,
            remark: row.remark,
            reason: reason || null,
          },
        },
        tx,
      );

      return {
        id: row.id.toString(),
        blacklisted: row.blacklisted,
        status: nextStatus,
      };
    });

    if (!result) {
      return { ok: false, code: "NOT_FOUND", error: "供应商不存在或已被删除" };
    }

    return { ok: true, data: result };
  } catch (error) {
    console.error("[setSupplierBlacklist] 更新黑名单状态失败", error);
    return { ok: false, error: "更新黑名单状态失败，请稍后重试" };
  }
}

/**
 * deleteSupplier({ id })
 * 已有 supplier_quote 记录的供应商不允许物理删除，返回中文提示；
 * 否则删除并写 supplier.delete 日志（only before）。
 */
export async function deleteSupplier(
  input: DeleteSupplierInput,
): Promise<ActionResult<DeleteSupplierResult>> {
  const id = pickId(input, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "供应商 ID 不合法" };
  }

  try {
    const actor = await resolveActor(input.actorId);

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.supplier.findUnique({ where: { id } });
      if (!existing) return { status: "NOT_FOUND" as const };

      const quoteCount = await tx.supplierQuote.count({
        where: { supplierId: id },
      });
      if (quoteCount > 0) return { status: "HAS_QUOTES" as const };

      const snapshot = supplierSnapshot(existing);
      await tx.supplier.delete({ where: { id } });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "supplier.delete",
          bizType: "SUPPLIER",
          bizId: existing.id,
          summary: `删除供应商 ${existing.name}（${existing.supplierCode ?? "-"}）`,
          before: snapshot,
        },
        tx,
      );

      return { status: "DELETED" as const };
    });

    if (result.status === "NOT_FOUND") {
      return { ok: false, code: "NOT_FOUND", error: "供应商不存在或已被删除" };
    }
    if (result.status === "HAS_QUOTES") {
      return {
        ok: false,
        code: "HAS_QUOTES",
        error: "该供应商已有报价记录，不能删除，可改为停用/拉黑",
      };
    }

    return { ok: true, data: { id: id.toString() } };
  } catch (error) {
    console.error("[deleteSupplier] 删除供应商失败", error);
    return { ok: false, error: "删除供应商失败，请稍后重试" };
  }
}

/** 补齐供应商图片。提交审批前至少要有一张，空列表不保存。 */
export async function saveSupplierPhotos(input: {
  id: unknown;
  photos: unknown;
  actorId?: unknown;
}): Promise<ActionResult<{ id: string }>> {
  const id = pickId(input.id, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "供应商 ID 不合法" };
  }
  const photos = parsePhotos(input.photos);
  if (!photos.ok) return invalid(photos.error);
  if (photos.value.length === 0) {
    return { ok: false, code: "NO_PHOTOS", error: "请至少上传一张图片" };
  }

  try {
    const actor = await resolveActor(input.actorId);
    const existing = await prisma.supplier.findUnique({ where: { id } });
    if (!existing) {
      return { ok: false, code: "NOT_FOUND", error: "供应商不存在或已被删除" };
    }

    await prisma.$transaction(async (tx) => {
      await tx.supplier.update({
        where: { id },
        data: { photos: stringifyJson(photos.value), updatedAt: new Date() },
      });
      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "supplier.update",
          bizType: "SUPPLIER",
          bizId: existing.id,
          summary: `补齐供应商 ${existing.name} 的图片（${photos.value.length} 张）`,
          before: { photos: readSupplierPhotos(existing.photos) },
          after: { photos: photos.value },
        },
        tx,
      );
    });

    return { ok: true, data: { id: id.toString() } };
  } catch (error) {
    console.error("[saveSupplierPhotos] 保存供应商图片失败", error);
    return { ok: false, error: "供应商图片保存失败，请稍后重试" };
  }
}
