import type { Opportunity, Supplier, SupplierQuote, User } from "@prisma/client";

import {
  daysLeft,
  decimalToNumber,
  idToString,
  shanghaiDateTimeString,
} from "./convert";
import { effectiveTenderCode } from "./tender-title";
import { parseJson, parseJsonArray } from "./json";
import { noticeSourceName, regionName } from "./dictionaries";
import { stageLabel } from "./flow";
import type {
  Classification,
  DemoFile,
  NoticeDetail,
  NoticeListItem,
  NoticeStatus,
  ParsedFields,
  ParsedNotice,
  QuoteItem,
  QuoteStatus,
  QuoteSummary,
  RequirementLine,
  Stage,
  SupplierCategory,
  SupplierDetail,
  SupplierListItem,
  SupplierPhoto,
  SupplierQualification,
  SupplierStatus,
  SupplierType,
} from "./types";

const CLASSIFICATIONS: Classification[] = ["SIMPLE", "COMPLEX", "UNKNOWN"];
const NOTICE_STATUSES: NoticeStatus[] = [
  "NEW",
  "PROJECT_PENDING",
  "PROJECT_CREATED",
  "PROJECT_REJECTED",
  "IGNORED",
];

export function isCoreNotice(externalId: string | null): boolean {
  return Boolean(externalId && externalId.startsWith("DEMO-"));
}

/** parsed_json 读取 + 结构兜底，保证 DTO 形状稳定。 */
const LEGACY_PARSED_FIELD_KEYS = ["shippingBatch", "acceptance", "bidValidity"];
const LEGACY_REMOVED_MISSING_LABELS = new Set(["验收方式", "投标有效性"]);
const LEGACY_MISSING_LABEL_MAP: Record<string, string> = {
  运输周期: "供货周期",
  联系电话: "项目联系电话",
};

function normalizeMissingLabels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || LEGACY_REMOVED_MISSING_LABELS.has(trimmed)) continue;
    const label = LEGACY_MISSING_LABEL_MAP[trimmed] ?? trimmed;
    if (seen.has(label)) continue;
    seen.add(label);
    result.push(label);
  }
  return result;
}

function normalizeParsedFields(raw: unknown): ParsedFields {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const fields = { ...(raw as Record<string, unknown>) };
  // 兼容旧数据：旧运输批次合并到供货批次；清理已废弃字段
  if (
    (!fields.batch || fields.batch === "") &&
    typeof fields.shippingBatch === "string" &&
    fields.shippingBatch.trim()
  ) {
    fields.batch = fields.shippingBatch;
  }
  for (const key of LEGACY_PARSED_FIELD_KEYS) delete fields[key];
  return fields as ParsedFields;
}

export function readParsed(raw: string | null | undefined): ParsedNotice | null {
  const value = parseJson<Partial<ParsedNotice> | null>(raw, null);
  if (!value || typeof value !== "object") return null;
  const classification = CLASSIFICATIONS.includes(value.classification as Classification)
    ? (value.classification as Classification)
    : "UNKNOWN";
  return {
    classification,
    classificationReason: value.classificationReason,
    confidence:
      typeof value.confidence === "number" ? value.confidence : undefined,
    aiScreening:
      value.aiScreening === "PASSED" ||
      value.aiScreening === "FAILED" ||
      value.aiScreening === "UNKNOWN"
        ? value.aiScreening
        : undefined,
    screeningReason: value.screeningReason,
    screeningModel: value.screeningModel,
    screenedAt: value.screenedAt,
    screeningSource:
      value.screeningSource === "AI" || value.screeningSource === "RULE"
        ? value.screeningSource
        : undefined,
    model: value.model,
    parsedAt: value.parsedAt,
    fields: normalizeParsedFields(value.fields),
    missing: normalizeMissingLabels(value.missing),
    requirements: Array.isArray(value.requirements)
      ? normalizeRequirements(value.requirements)
      : undefined,
    notice: value.notice && typeof value.notice === "object" ? value.notice : undefined,
  };
}

export function readFiles(raw: string | null | undefined): DemoFile[] {
  return parseJsonArray<DemoFile>(raw).filter(
    (file): file is DemoFile =>
      Boolean(file) && typeof file === "object" && typeof file.path === "string",
  );
}

/** 需求行规范化：用于入库校验与 DTO 输出。 */
export function normalizeRequirements(input: unknown): RequirementLine[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((raw, index): RequirementLine | null => {
      if (!raw || typeof raw !== "object") return null;
      const item = raw as Record<string, unknown>;
      const name = typeof item.name === "string" ? item.name.trim() : "";
      const spec = typeof item.spec === "string" ? item.spec.trim() : "";
      if (!name && !spec) return null;
      const unit = typeof item.unit === "string" && item.unit.trim() ? item.unit.trim() : "批";
      const toNumberOrNull = (value: unknown): number | null => {
        if (value === null || value === undefined || value === "") return null;
        const num = Number(value);
        return Number.isFinite(num) ? num : null;
      };
      const qty = toNumberOrNull(item.qty) ?? 0;
      const lineNoRaw = toNumberOrNull(item.lineNo);
      const leadDaysRaw = toNumberOrNull(item.leadDays);
      return {
        lineNo:
          lineNoRaw !== null && lineNoRaw > 0 ? Math.trunc(lineNoRaw) : index + 1,
        name: name || spec,
        spec,
        unit,
        qty,
        unitPrice: toNumberOrNull(item.unitPrice),
        amount: toNumberOrNull(item.amount),
        leadDays: leadDaysRaw === null ? null : Math.trunc(leadDaysRaw),
        remark: typeof item.remark === "string" ? item.remark : null,
      };
    })
    .filter((item): item is RequirementLine => item !== null)
    .sort((a, b) => a.lineNo - b.lineNo);
}

/** 标讯侧状态：取 parsedJson.notice.status，缺省为 NEW。 */
export function readNoticeStatus(
  raw: string | null | undefined,
): NoticeStatus {
  const parsed = readParsed(raw);
  const fromParsed = parsed?.notice?.status;
  if (fromParsed && NOTICE_STATUSES.includes(fromParsed)) return fromParsed;
  return "NEW";
}

/** 未显式维护需求行时，从解析字段拼一条，保证商机详情至少有一行。 */
export function deriveRequirements(parsed: ParsedNotice | null): RequirementLine[] {
  if (parsed?.requirements && parsed.requirements.length > 0) {
    return parsed.requirements;
  }
  const fields = parsed?.fields;
  if (!fields || (!fields.product && !fields.specification)) return [];
  return [
    {
      lineNo: 1,
      name: fields.product ?? parsed?.classificationReason ?? "采购标的",
      spec: fields.specification ?? "详见招标文件",
      unit: fields.unit ?? "批",
      qty: fields.quantity ?? 1,
      unitPrice: null,
      amount: null,
      leadDays: null,
      remark: null,
    },
  ];
}

/**
 * 解析字段的投标截止时间兜底：
 * 部分爬虫只写入了 opportunity.bid_deadline 列，parsedJson.fields.bidDeadline 为空。
 * 详情展示和后续编辑统一回填，避免“基础信息有截止时间、解析字段为空”。
 */
export function withDeadlineFallback(
  parsed: ParsedNotice | null,
  deadline: Date | null | undefined,
): ParsedNotice | null {
  if (!parsed || !deadline) return parsed;
  if (parsed.fields?.bidDeadline) return parsed;
  const value = shanghaiDateTimeString(deadline) ?? deadline.toISOString();
  return {
    ...parsed,
    fields: { ...(parsed.fields ?? {}), bidDeadline: value },
  };
}

export function mapNoticeListItem(
  row: Opportunity,
  categoryNameMap?: Map<string, string> | null,
): NoticeListItem {
  const parsed = readParsed(row.parsedJson);
  const noticeStatus = readNoticeStatus(row.parsedJson);
  const files = readFiles(row.files);
  const confidence =
    parsed?.confidence ?? decimalToNumber(row.parseConfidence) ?? 0;
  const aiScreening = parsed?.aiScreening ?? "UNKNOWN";
  return {
    id: row.id.toString(),
    externalId: row.externalId,
    title: row.title,
    projectCode: row.projectCode,
    tenderCode: effectiveTenderCode(row),
    source: row.source,
    sourceLabel: noticeSourceName(row.source),
    purchaser: row.purchaser,
    agency: row.agency,
    regionCode: row.regionCode,
    regionName: regionName(row.regionCode),
    categoryCode: row.categoryCode,
    categoryName: row.categoryCode
      ? categoryNameMap?.get(row.categoryCode) ?? null
      : null,
    budgetAmount: decimalToNumber(row.budgetAmount),
    publishAt: row.publishAt ? row.publishAt.toISOString() : null,
    bidDeadline: row.bidDeadline ? row.bidDeadline.toISOString() : null,
    daysLeft: daysLeft(row.bidDeadline),
    stage: row.stage as Stage,
    stageLabel: stageLabel(row.stage),
    noticeStatus,
    classification: parsed?.classification ?? null,
    confidence,
    aiScreening,
    isCore: isCoreNotice(row.externalId),
    hasFiles: files.length > 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface NoticeDetailOptions {
  quoteCount?: number;
}

export function mapNoticeDetail(
  row: Opportunity & { owner?: User | null },
  options: NoticeDetailOptions = {},
  categoryNameMap?: Map<string, string> | null,
): NoticeDetail {
  const base = mapNoticeListItem(row, categoryNameMap);
  const parsed = withDeadlineFallback(readParsed(row.parsedJson), row.bidDeadline);
  const caseNo =
    parsed?.notice?.caseNo ??
    (row.projectCode && row.projectCode.startsWith("BID-")
      ? row.projectCode
      : null);
  return {
    ...base,
    source: row.source,
    sourceUrl: row.sourceUrl,
    signupDeadline: row.signupDeadline ? row.signupDeadline.toISOString() : null,
    openAt: row.openAt ? row.openAt.toISOString() : null,
    depositRequired: row.depositRequired,
    caRequired: row.caRequired,
    files: readFiles(row.files),
    fileSupplementedAt: parsed?.notice?.fileSupplementedAt ?? null,
    fileSupplementNames: parsed?.notice?.fileSupplementNames ?? [],
    filesCleanedAt: parsed?.notice?.filesCleanedAt ?? null,
    parsed,
    aiMissing: parseJsonArray<string>(row.aiMissing).filter(
      (item) => typeof item === "string",
    ),
    requirements: deriveRequirements(parsed),
    rawText: row.rawText,
    parseModel: row.parseModel,
    parsedAt: row.parsedAt ? row.parsedAt.toISOString() : null,
    opportunityId: base.noticeStatus === "PROJECT_CREATED" ? row.id.toString() : null,
    caseNo,
    ownerId: idToString(row.ownerId),
    ownerName: row.owner?.displayName ?? null,
    quoteCount: options.quoteCount ?? 0,
    createdAt: row.createdAt.toISOString(),
  };
}

export function readSupplierCategories(raw: string | null | undefined): SupplierCategory[] {
  return parseJsonArray<SupplierCategory>(raw).filter(
    (item): item is SupplierCategory =>
      Boolean(item) && typeof item === "object" && typeof item.code === "string",
  );
}

/** supplier.regions：["440100","440300"]，过滤非字符串脏数据。 */
export function readSupplierRegions(raw: string | null | undefined): string[] {
  return parseJsonArray<unknown>(raw).filter(
    (item): item is string => typeof item === "string" && item.length > 0,
  );
}

/** supplier.photos：[{name,path,size}] 实体证明照片，最多 10 张。 */
export function readSupplierPhotos(raw: string | null | undefined): SupplierPhoto[] {
  return parseJsonArray<SupplierPhoto>(raw)
    .filter(
      (item): item is SupplierPhoto =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.name === "string" &&
        typeof item.path === "string",
    )
    .slice(0, 10)
    .map((item) => ({
      name: item.name,
      path: item.path,
      size: Number.isFinite(Number(item.size)) ? Number(item.size) : 0,
    }));
}

export function readSupplierQualifications(
  raw: string | null | undefined,
): SupplierQualification[] {
  return parseJsonArray<SupplierQualification>(raw).filter(
    (item): item is SupplierQualification =>
      Boolean(item) && typeof item === "object" && typeof item.type === "string",
  );
}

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

export function normalizeSupplierType(
  value: string | null | undefined,
): SupplierType {
  return SUPPLIER_TYPES.includes(value as SupplierType)
    ? (value as SupplierType)
    : "OTHER";
}

export function normalizeSupplierStatus(
  value: string | null | undefined,
  blacklisted = false,
): SupplierStatus {
  if (SUPPLIER_STATUSES.includes(value as SupplierStatus)) {
    return value as SupplierStatus;
  }
  return blacklisted ? "BLACKLISTED" : "ACTIVE";
}

/**
 * 资质是否过期：无资质记录视为“未维护”，返回 false；
 * 任一条带 expires_at 且早于当前时间即视为过期。
 */
export function isCredentialExpired(
  raw: string | null | undefined,
  now: number = Date.now(),
): boolean {
  return readSupplierQualifications(raw).some((item) => {
    if (!item.expires_at) return false;
    const time = Date.parse(item.expires_at);
    return Number.isFinite(time) && time < now;
  });
}

/** listSuppliers 行映射：JSON 字段解析、状态归一、资质过期判定。 */
export function mapSupplierListItem(row: Supplier): SupplierListItem {
  return {
    id: row.id.toString(),
    supplierCode: row.supplierCode,
    name: row.name,
    shortName: row.shortName,
    supplierType: normalizeSupplierType(row.supplierType),
    regionCode: row.regionCode,
    regionName: regionName(row.regionCode),
    province: row.province,
    city: row.city,
    primaryCategory: row.primaryCategory,
    mainProducts: row.mainProducts,
    supplyCategorySummary: row.supplyCategorySummary,
    contactName: row.contactName,
    contactPhone: row.contactPhone,
    wechat: row.wechat,
    photos: readSupplierPhotos(row.photos),
    categories: readSupplierCategories(row.categories),
    regions: readSupplierRegions(row.regions),
    quoteCount: row.quoteCount,
    dealCount: row.dealCount,
    rating: decimalToNumber(row.rating),
    blacklisted: row.blacklisted,
    status: normalizeSupplierStatus(row.status, row.blacklisted),
    remark: row.remark,
    credentialExpired: isCredentialExpired(row.qualifications),
  };
}

/** getSupplier 行映射：列表字段 + 详情字段。 */
export function mapSupplierDetail(row: Supplier): SupplierDetail {
  return {
    ...mapSupplierListItem(row),
    creditCode: row.creditCode,
    address: row.address,
    paymentTerms: row.paymentTerms,
    capacity: decimalToNumber(row.capacity),
    moq: decimalToNumber(row.moq),
    qualifications: readSupplierQualifications(row.qualifications),
    createdAt: row.createdAt.toISOString(),
  };
}

const QUOTE_STATUSES: QuoteStatus[] = [
  "DRAFT",
  "RECEIVED",
  "NORMALIZED",
  "INVALID",
];

/** supplierQuote.items 存 snake_case，DTO 输出 camelCase。 */
export function readQuoteItems(raw: string | null | undefined): QuoteItem[] {
  const rows = parseJsonArray<Record<string, unknown>>(raw);
  return rows
    .map((item): QuoteItem | null => {
      if (!item || typeof item !== "object") return null;
      const name = typeof item.name === "string" ? item.name : "";
      const spec = typeof item.spec === "string" ? item.spec : "";
      if (!name && !spec) return null;
      const toNumber = (value: unknown): number => {
        const num = Number(value);
        return Number.isFinite(num) ? num : 0;
      };
      const toOptionalNumber = (value: unknown): number | null => {
        if (value === null || value === undefined || value === "") return null;
        const num = Number(value);
        return Number.isFinite(num) ? num : null;
      };
      const taxRateRaw = item.tax_rate ?? item.taxRate;
      const taxRate =
        taxRateRaw === null || taxRateRaw === undefined || taxRateRaw === ""
          ? null
          : toNumber(taxRateRaw);
      const basePrice =
        item.base_price === null || item.base_price === undefined
          ? null
          : toNumber(item.base_price);
      const comprehensiveFee =
        item.comprehensive_fee === null || item.comprehensive_fee === undefined
          ? null
          : toNumber(item.comprehensive_fee);
      const unitPrice = toNumber(item.unit_price ?? item.unitPrice);
      const rawTaxIncluded = item.tax_included ?? item.taxIncluded;
      const taxIncluded =
        typeof rawTaxIncluded === "boolean"
          ? rawTaxIncluded
          : rawTaxIncluded === "true"
            ? true
            : rawTaxIncluded === "false"
              ? false
              : null;
      return {
        lineNo: toNumber(item.line_no ?? item.lineNo) || 0,
        name: name || spec,
        spec,
        unit: typeof item.unit === "string" ? item.unit : "",
        qty: toNumber(item.qty),
        unitPrice,
        taxFactoryPrice:
          toOptionalNumber(item.tax_factory_price ?? item.taxFactoryPrice) ??
          basePrice ??
          (unitPrice > 0 ? 0 : null),
        taxFreightFee:
          toOptionalNumber(item.tax_freight_fee ?? item.taxFreightFee) ??
          comprehensiveFee ??
          0,
        taxArrivalPrice:
          toOptionalNumber(item.tax_arrival_price ?? item.taxArrivalPrice) ??
          unitPrice,
        taxIncluded: taxIncluded ?? (unitPrice > 0 ? true : null),
        basePrice,
        comprehensiveFee,
        taxRate,
        amount: toNumber(item.amount),
        remark: typeof item.remark === "string" ? item.remark : "",
        brand: typeof item.brand === "string" ? item.brand : "",
        deliveryDate:
          typeof item.delivery_date === "string"
            ? item.delivery_date
            : typeof item.deliveryDate === "string"
              ? item.deliveryDate
              : "",
        groupId:
          typeof item.group_id === "string"
            ? item.group_id
            : typeof item.groupId === "string"
              ? item.groupId
              : null,
        groupName:
          typeof item.group_name === "string"
            ? item.group_name
            : typeof item.groupName === "string"
              ? item.groupName
              : null,
        rowIndex: Number.isFinite(Number(item.row_index ?? item.rowIndex))
          ? Number(item.row_index ?? item.rowIndex)
          : null,
      };
    })
    .filter((item): item is QuoteItem => item !== null);
}

export function mapQuoteSummary(
  row: SupplierQuote & { supplier: Pick<Supplier, "id" | "name"> },
): QuoteSummary {
  const status = QUOTE_STATUSES.includes(row.status as QuoteStatus)
    ? (row.status as QuoteStatus)
    : "RECEIVED";
  return {
    id: row.id.toString(),
    supplierId: row.supplierId.toString(),
    supplierName: row.supplier.name,
    finalCost: decimalToNumber(row.finalCost) ?? 0,
    quotedTotal:
      decimalToNumber(row.quotedTotal) ?? decimalToNumber(row.finalCost) ?? 0,
    goodsCost: decimalToNumber(row.goodsCost) ?? 0,
    freightCost: decimalToNumber(row.freightCost) ?? 0,
    taxCost: decimalToNumber(row.taxCost) ?? 0,
    otherCost: decimalToNumber(row.otherCost) ?? 0,
    taxIncluded: row.taxIncluded,
    status,
    isSelected: row.isSelected,
    items: readQuoteItems(row.items),
  };
}
