"use server";

import type { Prisma } from "@prisma/client";

import { prisma } from "../db";
import { decimalToNumber, pickId, toIntId } from "../convert";
import { buildCostJson, DEFAULT_TARGET_MARGIN, readCostJson } from "../cost";
import { canTransition, isTerminal, MIN_VALID_QUOTES, nextDueFor } from "../flow";
import { parseJson, stringifyJson } from "../json";
import {
  buildGroupQuoteItems,
  costFromSelections,
  groupLineAmount,
  readGroupSelections,
  readInquiryGroups,
  selectionsComplete,
  type GroupQuoteSelection,
  type InquiryGroupSnapshot,
  type SelectionQuoteInput,
} from "../group-quote";
import { readMaterialTable } from "../material-table";
import { isCredentialExpired, mapQuoteSummary, readQuoteItems } from "../mappers";
import type {
  ActionResult,
  CreateInquiryInput,
  CreateInquiryResult,
  IdInput,
  ListQuotesInput,
  QuoteItemInput,
  QuoteRecommendationItem,
  QuoteStatus,
  QuoteSummary,
  LeadApprovalQuoteAdjustInput,
  LeadApprovalQuoteAdjustResult,
  SelectQuoteInput,
  SelectQuoteResult,
  Stage,
  UpsertQuoteInput,
  UpsertQuoteResult,
} from "../types";
import { requireBidLead } from "../authz";
import { resolveActor, writeLog } from "./log";
import { applyTransition } from "./opportunity-core";

const QUOTE_STATUSES: QuoteStatus[] = [
  "DRAFT",
  "RECEIVED",
  "NORMALIZED",
  "INVALID",
];

const EFFECTIVE_STATUSES = ["RECEIVED", "NORMALIZED"];

const STAGE_LABEL: Record<string, string> = {
  NEW: "立项",
  SHORTLISTED: "供应商匹配",
  SOURCING: "询价",
  QUOTED: "待定商",
  SUPPLIER_SELECTED: "定商",
  VERIFIED: "核实",
  PRICED: "投递",
  DOC_READY: "投递",
  SUBMITTED: "完成",
};

function stageText(stage: string): string {
  return STAGE_LABEL[stage] ?? stage;
}

/** 非负金额校验，返回 null 表示非法。 */
function parseCost(value: unknown): number | null {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 报价行入参 → 存储用 snake_case，金额由服务端补齐。 */
function normalizeQuoteItems(
  input: QuoteItemInput[] | null | undefined,
): { ok: true; items: unknown[] } | { ok: false; error: string } {
  if (!input) return { ok: true, items: [] };
  if (!Array.isArray(input)) {
    return { ok: false, error: "报价明细格式不正确" };
  }

  const items: unknown[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: `第 ${index + 1} 行报价明细格式不正确` };
    }
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!name) {
      return { ok: false, error: `第 ${index + 1} 行报价明细缺少名称` };
    }
    const qty = Number(raw.qty ?? 0);
    const parseOptionalPrice = (
      value: unknown,
      label: string,
    ): { ok: true; value: number | null } | { ok: false; error: string } => {
      if (value === null || value === undefined || value === "") {
        return { ok: true, value: null };
      }
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return { ok: false, error: `第 ${index + 1} 行${label}不合法` };
      }
      return { ok: true, value: round2(parsed) };
    };
    const taxFactory = parseOptionalPrice(
      raw.taxFactoryPrice ?? raw.tax_factory_price ?? raw.basePrice ?? raw.base_price,
      "含税出厂价",
    );
    if (!taxFactory.ok) return taxFactory;
    const taxFreight = parseOptionalPrice(
      raw.taxFreightFee ?? raw.tax_freight_fee ?? raw.comprehensiveFee ?? raw.comprehensive_fee,
      "含税运杂费",
    );
    if (!taxFreight.ok) return taxFreight;
    const taxArrival = parseOptionalPrice(
      raw.taxArrivalPrice ?? raw.tax_arrival_price,
      "含税到站价",
    );
    if (!taxArrival.ok) return taxArrival;
    const legacyUnitPrice = Number(raw.unitPrice ?? raw.unit_price ?? 0);
    const unitPrice =
      taxArrival.value !== null ? taxArrival.value : legacyUnitPrice;
    if (!Number.isFinite(qty) || qty < 0) {
      return { ok: false, error: `第 ${index + 1} 行数量不合法` };
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      return { ok: false, error: `第 ${index + 1} 行单价不合法` };
    }
    const amountRaw =
      taxArrival.value !== null
        ? qty * unitPrice
        : raw.amount === undefined
          ? qty * unitPrice
          : Number(raw.amount);
    if (!Number.isFinite(amountRaw) || amountRaw < 0) {
      return { ok: false, error: `第 ${index + 1} 行金额不合法` };
    }
    const taxIncludedRaw = raw.taxIncluded ?? raw.tax_included;
    const taxIncluded =
      typeof taxIncludedRaw === "boolean" ? taxIncludedRaw : null;
    const lineNo = Number(raw.lineNo ?? raw.line_no ?? index + 1);
    const leadDays = Number(raw.leadDays ?? raw.lead_days ?? 0);
    const taxRateRaw = Number(raw.taxRate ?? raw.tax_rate ?? 0);
    if (!Number.isFinite(taxRateRaw) || taxRateRaw < 0) {
      return { ok: false, error: `第 ${index + 1} 行税率不合法` };
    }
    items.push({
      line_no: Number.isFinite(lineNo) && lineNo > 0 ? Math.trunc(lineNo) : index + 1,
      name,
      spec: typeof raw.spec === "string" ? raw.spec : "",
      unit: typeof raw.unit === "string" && raw.unit ? raw.unit : "批",
      qty,
      unit_price: round2(unitPrice),
      tax_factory_price: taxFactory.value,
      tax_freight_fee: taxFreight.value,
      tax_arrival_price: taxArrival.value ?? round2(unitPrice),
      tax_included: taxIncluded,
      base_price:
        raw.basePrice === null || raw.basePrice === undefined
          ? null
          : round2(Number(raw.basePrice)),
      comprehensive_fee:
        raw.comprehensiveFee === null || raw.comprehensiveFee === undefined
          ? null
          : round2(Number(raw.comprehensiveFee)),
      tax_rate: round2(taxRateRaw),
      amount: round2(amountRaw),
      lead_days: Number.isFinite(leadDays) && leadDays >= 0 ? Math.trunc(leadDays) : 0,
      remark: typeof raw.remark === "string" ? raw.remark : "",
      brand: typeof raw.brand === "string" ? raw.brand : "",
      delivery_date:
        typeof raw.deliveryDate === "string"
          ? raw.deliveryDate
          : typeof raw.delivery_date === "string"
            ? raw.delivery_date
            : "",
      package_no:
        typeof raw.packageNo === "string"
          ? raw.packageNo
          : typeof raw.package_no === "string"
            ? raw.package_no
            : "",
      group_id:
        typeof raw.groupId === "string" && raw.groupId
          ? raw.groupId
          : typeof raw.group_id === "string"
            ? raw.group_id
            : "",
      group_name:
        typeof raw.groupName === "string"
          ? raw.groupName
          : typeof raw.group_name === "string"
            ? raw.group_name
            : "",
      row_index:
        raw.rowIndex === null || raw.rowIndex === undefined
          ? null
          : Number.isFinite(Number(raw.rowIndex))
            ? Math.trunc(Number(raw.rowIndex))
            : null,
    });
  }
  return { ok: true, items };
}

/** 分组已全部定商时，按组重算投标价，并标出中选报价。 */
async function syncGroupPricing(
  tx: Prisma.TransactionClient,
  opportunityId: number,
): Promise<void> {
  const opportunity = await tx.opportunity.findUnique({ where: { id: opportunityId } });
  if (!opportunity) return;
  const groups = readInquiryGroups(opportunity.inquiryGroupsJson);
  const selections = readGroupSelections(opportunity.groupSelectionsJson);
  if (!selectionsComplete(groups, selections)) return;

  const quotes = await tx.supplierQuote.findMany({
    where: { opportunityId },
    include: { supplier: { select: { name: true } } },
  });
  const priced = quotes.map((quote) => ({
    id: quote.id.toString(),
    supplierId: quote.supplierId.toString(),
    supplierName: quote.supplier.name,
    goodsCost: decimalToNumber(quote.goodsCost) ?? 0,
    freightCost: decimalToNumber(quote.freightCost) ?? 0,
    taxCost: decimalToNumber(quote.taxCost) ?? 0,
    otherCost: decimalToNumber(quote.otherCost) ?? 0,
    items: readQuoteItems(quote.items),
  }));
  const cost = costFromSelections(groups, selections, priced);
  if (!cost) return;

  const refreshed: GroupQuoteSelection[] = groups.map((group) => {
    const selection = selections.find((item) => item.groupId === group.groupId);
    const quote = priced.find((item) => item.id === selection?.quoteId);
    const amount = quote
      ? quote.items
          .filter((item) => item.groupId === group.groupId)
          .reduce((sum, item) => sum + item.amount, 0)
      : 0;
    return {
      groupId: group.groupId,
      groupName: group.groupName,
      quoteId: selection?.quoteId ?? "",
      supplierId: quote?.supplierId ?? selection?.supplierId ?? "",
      supplierName: quote?.supplierName ?? selection?.supplierName ?? "",
      amount: Math.round(amount * 100) / 100,
    };
  });
  const winnerIds = refreshed
    .map((item) => Number(item.quoteId))
    .filter((id) => Number.isInteger(id));
  const now = new Date();
  await tx.supplierQuote.updateMany({
    where: { opportunityId, isSelected: true, id: { notIn: winnerIds } },
    data: { isSelected: false, selectedAt: null },
  });
  if (winnerIds.length > 0) {
    await tx.supplierQuote.updateMany({
      where: { id: { in: winnerIds } },
      data: { isSelected: true, selectedAt: now },
    });
  }
  await tx.opportunity.update({
    where: { id: opportunityId },
    data: {
      bidPrice: cost.landedCost,
      selectedQuoteId: Number(cost.quoteId),
      groupSelectionsJson: stringifyJson(refreshed),
    },
  });
}

/**
 * 报价明细变更后，同步按当前组合或已选定报价重算最终确认卡；若已存在待审批的最终核价，
 * 同步刷新待审批 payload，避免审批使用旧报价数据。
 */
async function refreshGroupedCostAndApproval(
  tx: Prisma.TransactionClient,
  opportunityId: number,
  editedQuoteId?: number,
): Promise<void> {
  const opportunity = await tx.opportunity.findUnique({
    where: { id: opportunityId },
    select: {
      inquiryGroupsJson: true,
      groupSelectionsJson: true,
      costJson: true,
      selectedQuoteId: true,
    },
  });
  if (!opportunity) return;
  const groups = readInquiryGroups(opportunity.inquiryGroupsJson);
  const selections = readGroupSelections(opportunity.groupSelectionsJson);
  if (groups.length === 0) {
    if (!opportunity.selectedQuoteId) return;
    if (editedQuoteId !== undefined && opportunity.selectedQuoteId !== editedQuoteId) return;
    const selected = await tx.supplierQuote.findFirst({
      where: { id: opportunity.selectedQuoteId, opportunityId },
      include: { supplier: { select: { name: true } } },
    });
    if (!selected) return;
    const parts = {
      goodsCost: decimalToNumber(selected.goodsCost) ?? 0,
      freightCost: decimalToNumber(selected.freightCost) ?? 0,
      taxCost: decimalToNumber(selected.taxCost) ?? 0,
      otherCost: decimalToNumber(selected.otherCost) ?? 0,
    };
    if (parts.goodsCost + parts.freightCost + parts.taxCost + parts.otherCost <= 0) return;
    const previous = readCostJson(opportunity.costJson);
    const now = new Date();
    const cost = buildCostJson(
      parts,
      previous?.targetMargin ?? DEFAULT_TARGET_MARGIN,
      {
        signedAt: previous?.signedAt ?? null,
        signedBy: previous?.signedBy ?? null,
      },
    );
    await tx.opportunity.update({
      where: { id: opportunityId },
      data: { costJson: stringifyJson(cost), updatedAt: now },
    });
    const pending = await tx.approval.findFirst({
      where: { opportunityId, type: "FINAL_PRICE", status: "PENDING" },
      orderBy: { id: "desc" },
    });
    if (pending) {
      await tx.approval.update({
        where: { id: pending.id },
        data: {
          payloadJson: stringifyJson({
            cost,
            supplierName: selected.supplier.name,
          }),
        },
      });
    }
    return;
  }
  if (!selectionsComplete(groups, selections)) return;

  const quoteRows = await tx.supplierQuote.findMany({
    where: { opportunityId },
    include: { supplier: { select: { name: true } } },
  });
  const quoteInputs: SelectionQuoteInput[] = quoteRows.map((quote) => ({
    id: quote.id.toString(),
    supplierId: quote.supplierId.toString(),
    supplierName: quote.supplier.name,
    goodsCost: decimalToNumber(quote.goodsCost) ?? 0,
    freightCost: decimalToNumber(quote.freightCost) ?? 0,
    taxCost: decimalToNumber(quote.taxCost) ?? 0,
    otherCost: decimalToNumber(quote.otherCost) ?? 0,
    items: readQuoteItems(quote.items),
  }));
  const priced = costFromSelections(groups, selections, quoteInputs);
  if (!priced || priced.landedCost <= 0) return;

  const previous = readCostJson(opportunity.costJson);
  const now = new Date();
  const cost = buildCostJson(
    {
      goodsCost: priced.goodsCost,
      freightCost: priced.freightCost,
      taxCost: priced.taxCost,
      otherCost: priced.otherCost,
    },
    previous?.targetMargin ?? DEFAULT_TARGET_MARGIN,
    {
      signedAt: previous?.signedAt ?? null,
      signedBy: previous?.signedBy ?? null,
    },
  );
  await tx.opportunity.update({
    where: { id: opportunityId },
    data: { costJson: stringifyJson(cost), updatedAt: now },
  });

  const pending = await tx.approval.findFirst({
    where: { opportunityId, type: "FINAL_PRICE", status: "PENDING" },
    orderBy: { id: "desc" },
  });
  if (pending) {
    await tx.approval.update({
      where: { id: pending.id },
      data: {
        payloadJson: stringifyJson({
          cost,
          supplierName: priced.supplierName,
        }),
      },
    });
  }
}

/** 生成 QUOTE-004 这类业务编号，事务内读取最大值顺延。 */
async function nextQuoteNo(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.supplierQuote.findMany({
    where: { quoteNo: { startsWith: "QUOTE-" } },
    select: { quoteNo: true },
  });
  let max = 0;
  for (const row of rows) {
    const matched = /^QUOTE-(\d+)$/.exec(row.quoteNo ?? "");
    if (matched) max = Math.max(max, Number(matched[1]));
  }
  return `QUOTE-${String(max + 1).padStart(3, "0")}`;
}

/** 某个商机下已报价的供应商数量（用于「已发询价」门禁）。 */
async function countQuotedSuppliers(
  tx: Prisma.TransactionClient,
  opportunityId: number,
): Promise<number> {
  const rows = await tx.supplierQuote.findMany({
    where: { opportunityId },
    select: { supplierId: true },
  });
  return new Set(rows.map((row) => row.supplierId)).size;
}

/**
 * 报价列表：listQuotes({ opportunityId })
 * 按 finalCost 升序（比价只看落地成本），只读。
 */
export async function listQuotes(
  input: ListQuotesInput,
): Promise<ActionResult<QuoteSummary[]>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const rows = await prisma.supplierQuote.findMany({
      where: { opportunityId },
      include: { supplier: true },
      orderBy: [{ finalCost: "asc" }, { id: "asc" }],
    });
    return { ok: true, data: rows.map(mapQuoteSummary) };
  } catch (error) {
    console.error("[listQuotes] 查询报价失败", error);
    return { ok: false, error: "报价列表加载失败，请稍后重试" };
  }
}

/**
 * 录入 / 更新报价：upsertQuote({ opportunityId, supplierId, ... })
 * - 金额服务端校验非负，finalCost = goods + freight + tax + other；
 * - 同一商机 + 供应商 + 轮次视为一条，重复录入走更新；
 * - 写 operation_log。
 */
export async function upsertQuote(
  input: UpsertQuoteInput,
): Promise<ActionResult<UpsertQuoteResult>> {
  const opportunityId = pickId(input, "opportunityId");
  const supplierId = pickId(input, "supplierId");
  if (opportunityId === null || supplierId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机或供应商 ID 不合法" };
  }

  const goodsCost = parseCost(input.goodsCost);
  const freightCost = parseCost(input.freightCost);
  const taxCost = parseCost(input.taxCost);
  const otherCost = parseCost(input.otherCost);
  if (
    goodsCost === null ||
    freightCost === null ||
    taxCost === null ||
    otherCost === null
  ) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "报价金额必须为非负数",
    };
  }

  const status = (input.status ?? null) as QuoteStatus | null;
  if (status !== null && !QUOTE_STATUSES.includes(status)) {
    return { ok: false, code: "INVALID_INPUT", error: "报价状态不合法" };
  }

  const normalizedItems = normalizeQuoteItems(input.items);
  if (!normalizedItems.ok) {
    return { ok: false, code: "INVALID_INPUT", error: normalizedItems.error };
  }

  const roundRaw = input.round === null || input.round === undefined ? 1 : Number(input.round);
  if (!Number.isFinite(roundRaw) || roundRaw < 1) {
    return { ok: false, code: "INVALID_INPUT", error: "询价轮次不合法" };
  }
  const round = Math.trunc(roundRaw);

  const itemCount = normalizedItems.items.length;
  const itemsTotal = round2(
    (normalizedItems.items as Array<{ amount?: number }>).reduce<number>(
      (sum, item) => {
        const amount = Number(item.amount ?? 0);
        return sum + (Number.isFinite(amount) ? amount : 0);
      },
      0,
    ),
  );
  const effectiveGoodsCost = itemCount > 0 ? itemsTotal : goodsCost;
  const quoteTaxArrival =
    input.taxArrivalPrice === null || input.taxArrivalPrice === undefined
      ? null
      : parseCost(input.taxArrivalPrice);
  if (
    quoteTaxArrival === null &&
    input.taxArrivalPrice !== null &&
    input.taxArrivalPrice !== undefined
  ) {
    return { ok: false, code: "INVALID_INPUT", error: "含税到站价必须为非负数" };
  }
  const finalCost =
    itemCount > 0
      ? round2(effectiveGoodsCost + freightCost + taxCost + otherCost)
      : quoteTaxArrival ??
        round2(effectiveGoodsCost + freightCost + taxCost + otherCost);
  const quotedTotalInput =
    input.quotedTotal === null || input.quotedTotal === undefined
      ? null
      : parseCost(input.quotedTotal);
  if (quotedTotalInput === null && input.quotedTotal !== null && input.quotedTotal !== undefined) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "报价总额必须为非负数",
    };
  }
  const quotedTotal =
    quotedTotalInput ?? (itemCount > 0 ? itemsTotal : finalCost);

  try {
    const actor = await resolveActor(input.actorId);

    return await prisma.$transaction(async (tx) => {
      const opportunity = await tx.opportunity.findUnique({
        where: { id: opportunityId },
      });
      if (!opportunity) {
        return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
      }

      const stage = opportunity.stage as Stage;
      const normalEditable = ["SOURCING", "QUOTED"].includes(stage);
      if (!normalEditable) {
        return { ok: false, code: "INVALID_STAGE", error: "当前阶段不能修改报价" };
      }

      const supplier = await tx.supplier.findUnique({ where: { id: supplierId } });
      if (!supplier) {
        return { ok: false, code: "NOT_FOUND", error: "供应商不存在" };
      }
      if (supplier.blacklisted || supplier.status === "BLACKLISTED") {
        return {
          ok: false,
          code: "SUPPLIER_BLACKLISTED",
          error: "该供应商已列入黑名单，不能录入报价",
        };
      }

      const existing = await tx.supplierQuote.findUnique({
        where: {
          opportunityId_supplierId_round: { opportunityId, supplierId, round },
        },
      });

      const now = new Date();
      const data = {
        currency: "CNY",
        freightIncluded: true,
        goodsCost: effectiveGoodsCost,
        freightCost,
        taxCost,
        otherCost,
        finalCost,
        quotedTotal,
        items:
          input.items === undefined || input.items === null
            ? (existing?.items ?? "[]")
            : stringifyJson(normalizedItems.items),
        status:
          status ??
          (existing?.status === "DRAFT" ? "RECEIVED" : existing?.status) ??
          "RECEIVED",
        taxIncluded:
          typeof input.taxIncluded === "boolean"
            ? input.taxIncluded
            : normalizedItems.items.length > 0
              ? normalizedItems.items.every(
                  (item) =>
                    (item as { tax_included?: boolean | null }).tax_included === true,
                )
              : existing?.taxIncluded ?? false,
        enteredBy: actor.id,
        updatedAt: now,
      };

      const quote = existing
        ? await tx.supplierQuote.update({ where: { id: existing.id }, data })
        : await tx.supplierQuote.create({
            data: {
              ...data,
              quoteNo: await nextQuoteNo(tx),
              opportunityId,
              supplierId,
              round,
            },
          });

      // 新供应商通过「新增供应商 / 录入报价」参与某物料组时，补充到该物料组询价名单，
      // 确保后续供应商组合里可以选择该供应商。
      const inquiryGroups = readInquiryGroups(opportunity.inquiryGroupsJson);
      let inquiryGroupsChanged = false;
      const quotedGroupIds = new Set(
        (normalizedItems.items as Array<{ group_id?: string; amount?: number }>)
          .filter(
            (item) =>
              typeof item.group_id === "string" &&
              item.group_id.length > 0 &&
              Number(item.amount ?? 0) > 0,
          )
          .map((item) => item.group_id as string),
      );
      const supplierKey = supplierId.toString();
      const nextInquiryGroups =
        inquiryGroups.length > 0 && quotedGroupIds.size > 0
          ? inquiryGroups.map((group) => {
              if (
                !quotedGroupIds.has(group.groupId) ||
                group.supplierIds.includes(supplierKey)
              ) {
                return group;
              }
              inquiryGroupsChanged = true;
              return {
                ...group,
                supplierIds: [...group.supplierIds, supplierKey],
              };
            })
          : inquiryGroups;

      // 报价变化后旧 AI 建议立即失效，下次进入成本页重新生成。
      await tx.opportunity.update({
        where: { id: opportunityId },
        data: {
          quoteAdviceJson: null,
          quoteAdviceAt: null,
          quoteAdviceModel: null,
          ...(inquiryGroupsChanged
            ? { inquiryGroupsJson: stringifyJson(nextInquiryGroups) }
            : {}),
        },
      });
      await syncGroupPricing(tx, opportunityId);
      await refreshGroupedCostAndApproval(tx, opportunityId, quote.id);

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "quote.upsert",
          bizType: "QUOTE",
          bizId: quote.id,
          summary: existing
            ? `更新报价：${supplier.name}，报价总额 ${quotedTotal} 元`
            : `录入报价：${supplier.name}，报价总额 ${quotedTotal} 元`,
          before: existing
            ? {
                finalCost: existing.finalCost.toString(),
                status: existing.status,
              }
            : null,
          after: {
            opportunityId: opportunity.id.toString(),
            supplierId: supplier.id.toString(),
            supplierName: supplier.name,
            goodsCost,
            freightCost,
            taxCost,
            otherCost,
            finalCost,
            quotedTotal,
            status: data.status,
          },
        },
        tx,
      );

      return { ok: true, data: { quoteId: quote.id.toString() } };
    });
  } catch (error) {
    console.error("[upsertQuote] 保存报价失败", error);
    return { ok: false, error: "报价保存失败，请稍后重试" };
  }
}

/**
 * 选报价（事务）：
 * 1) 报价必须属于该商机，且有效报价 ≥ 1；
 * 2) 清旧 isSelected → 设新；
 * 3) SOURCING 先置 QUOTED（待定商，写日志），再置 SUPPLIER_SELECTED（定商）；
 * 4) 回写 opportunity.selectedQuoteId 与 bidPrice = finalCost；
 * 5) 写 operation_log（before / after）。
 */
export async function selectQuote(
  input: SelectQuoteInput,
): Promise<ActionResult<SelectQuoteResult>> {
  const opportunityId = pickId(input, "opportunityId");
  const quoteId = pickId(input, "quoteId");
  if (opportunityId === null || quoteId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机或报价 ID 不合法" };
  }

  try {
    const actor = await resolveActor(input.actorId);

    return await prisma.$transaction(async (tx) => {
      const opportunity = await tx.opportunity.findUnique({
        where: { id: opportunityId },
      });
      if (!opportunity) {
        return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
      }

      if (readInquiryGroups(opportunity.inquiryGroupsJson).length > 0) {
        return {
          ok: false,
          code: "INVALID_INPUT",
          error: "请在定商页按物料组分别选定供应商",
        };
      }

      const fromStage = opportunity.stage as Stage;
      if (fromStage === "WON" || fromStage === "LOST" || fromStage === "ABANDONED" || fromStage === "FAILED") {
        return {
          ok: false,
          code: "INVALID_STAGE",
          error: "当前商机已结束，不能重新定商",
        };
      }
      if (fromStage === "NEW" || fromStage === "SHORTLISTED") {
        return {
          ok: false,
          code: "INVALID_STAGE",
          error: "请先发起询价，再选定供应商",
        };
      }

      const quote = await tx.supplierQuote.findFirst({
        where: { id: quoteId, opportunityId },
        include: { supplier: true },
      });
      if (!quote) {
        return {
          ok: false,
          code: "NOT_FOUND",
          error: "报价不存在或不属于该商机",
        };
      }

      const validQuoteCount = await tx.supplierQuote.count({
        where: { opportunityId, status: { in: EFFECTIVE_STATUSES } },
      });

      // 有效报价门槛（当前：≥ 1 条）；先于任何写操作，避免部分提交
      if (validQuoteCount < MIN_VALID_QUOTES) {
        return {
          ok: false,
          code: "GATE_BLOCKED",
          error: `还差 ${MIN_VALID_QUOTES - validQuoteCount} 家有效报价`,
        };
      }

      // SOURCING 需要至少已发出询价
      if (fromStage === "SOURCING") {
        const inquiryCount = await countQuotedSuppliers(tx, opportunityId);
        if (inquiryCount < 1) {
          return { ok: false, code: "GATE_BLOCKED", error: "还没有发出询价" };
        }
      }

      const now = new Date();
      const logs: Array<() => Promise<void>> = [];

      // SOURCING → QUOTED：询价完成进入待定商，写阶段日志后再进入定商
      let stageAfterQuote: Stage = fromStage;
      if (fromStage === "SOURCING") {
        if (!canTransition("SOURCING", "QUOTED")) {
          return {
            ok: false,
            code: "INVALID_TRANSITION",
            error: "当前阶段不能完成询价",
          };
        }
        const quotedDue = nextDueFor("QUOTED", now);
        await tx.opportunity.update({
          where: { id: opportunityId },
          data: { stage: "QUOTED", nextDueAt: quotedDue, updatedAt: now },
        });
        stageAfterQuote = "QUOTED";
        logs.push(() =>
          writeLog(
            {
              userId: actor.id,
              userName: actor.name,
              action: "opportunity.stage_change",
              bizType: "OPPORTUNITY",
              bizId: opportunity.id,
              summary: `阶段 ${stageText("SOURCING")} → ${stageText("QUOTED")}`,
              before: { stage: "SOURCING" },
              after: { stage: "QUOTED", note: "选定报价前自动推进" },
            },
            tx,
          ),
        );
      }

      // 定商阶段：已在 SUPPLIER_SELECTED 及之后允许切换，不再改阶段
      let finalStage: Stage = stageAfterQuote;
      let stageAdvanced = false;
      if (stageAfterQuote === "SOURCING" || stageAfterQuote === "QUOTED") {
        if (!canTransition(stageAfterQuote, "SUPPLIER_SELECTED")) {
          return {
            ok: false,
            code: "INVALID_TRANSITION",
            error: `不能从 ${stageText(stageAfterQuote)} 直接到 ${stageText("SUPPLIER_SELECTED")}`,
          };
        }
        finalStage = "SUPPLIER_SELECTED";
        stageAdvanced = true;
      }

      const previousSelectedId = opportunity.selectedQuoteId;
      const previousSelected = previousSelectedId
        ? await tx.supplierQuote.findUnique({ where: { id: previousSelectedId } })
        : null;

      // 同一商机只允许一条 isSelected：事务内清旧 → 设新
      await tx.supplierQuote.updateMany({
        where: { opportunityId, isSelected: true },
        data: { isSelected: false, selectedAt: null },
      });
      await tx.supplierQuote.update({
        where: { id: quote.id },
        data: {
          isSelected: true,
          selectedAt: now,
          selectionReason: input.reason ?? null,
          updatedAt: now,
        },
      });

      const finalCost = Number(quote.finalCost.toString());
      const quotedTotal =
        decimalToNumber(quote.quotedTotal) ?? finalCost;
      await tx.opportunity.update({
        where: { id: opportunityId },
        data: {
          stage: finalStage,
          selectedQuoteId: quote.id,
          bidPrice: quotedTotal,
          quoteAdviceJson: null,
          quoteAdviceAt: null,
          quoteAdviceModel: null,
          nextDueAt: stageAdvanced ? nextDueFor(finalStage, now) : opportunity.nextDueAt,
          updatedAt: now,
        },
      });

      for (const write of logs) {
        await write();
      }

      if (stageAdvanced) {
        await writeLog(
          {
            userId: actor.id,
            userName: actor.name,
            action: "opportunity.stage_change",
            bizType: "OPPORTUNITY",
            bizId: opportunity.id,
            summary: `阶段 ${stageText(stageAfterQuote)} → ${stageText("SUPPLIER_SELECTED")}`,
            before: { stage: stageAfterQuote },
            after: {
              stage: "SUPPLIER_SELECTED",
              selectedQuoteId: quote.id.toString(),
              note: input.reason ?? null,
            },
          },
          tx,
        );
      }

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "quote.select",
          bizType: "QUOTE",
          bizId: quote.id,
          summary: `选定 ${quote.supplier.name} 的报价，报价总额 ${quotedTotal} 元`,
          before: {
            stage: fromStage,
            selectedQuoteId: previousSelectedId ? previousSelectedId.toString() : null,
            selectedFinalCost: previousSelected
              ? decimalToNumber(previousSelected.quotedTotal) ??
                Number(previousSelected.finalCost.toString())
              : null,
          },
          after: {
            stage: finalStage,
            selectedQuoteId: quote.id.toString(),
            supplierId: quote.supplierId.toString(),
            supplierName: quote.supplier.name,
            finalCost,
            validQuoteCount,
            selectionReason: input.reason ?? null,
          },
        },
        tx,
      );

      return {
        ok: true,
        data: { stage: finalStage, selectedQuoteId: quote.id.toString() },
      };
    });
  } catch (error) {
    console.error("[selectQuote] 选报价失败", error);
    return { ok: false, error: "选定报价失败，请稍后重试" };
  }
}

/**
 * 发送询价：createInquiry({ opportunityId, supplierIds })
 * 5 表方案下不新增询价表，询价用 operation_log + stage 表达。
 * - 至少 1 家供应商；
 * - NEW 自动 NEW → SHORTLISTED → SOURCING，SHORTLISTED 自动 → SOURCING；
 * - 每一步写日志。
 */
export async function createInquiry(
  input: CreateInquiryInput,
): Promise<ActionResult<CreateInquiryResult>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  if (!Array.isArray(input.supplierIds) || input.supplierIds.length === 0) {
    return { ok: false, code: "INVALID_INPUT", error: "请至少选择 1 家供应商" };
  }

  const supplierIds = Array.from(
    new Set(
      input.supplierIds
        .map((id: IdInput) => toIntId(id))
        .filter((id): id is number => id !== null),
    ),
  );
  if (supplierIds.length === 0) {
    return { ok: false, code: "INVALID_INPUT", error: "供应商 ID 不合法" };
  }

  try {
    const actor = await resolveActor(input.actorId);

    return await prisma.$transaction(async (tx) => {
      const opportunity = await tx.opportunity.findUnique({
        where: { id: opportunityId },
      });
      if (!opportunity) {
        return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
      }

      const fromStage = opportunity.stage as Stage;
      if (
        fromStage === "WON" ||
        fromStage === "LOST" ||
        fromStage === "ABANDONED" ||
        fromStage === "FAILED"
      ) {
        return {
          ok: false,
          code: "INVALID_STAGE",
          error: "当前商机已结束，不能发起询价",
        };
      }

      if (fromStage !== "NEW" && fromStage !== "SHORTLISTED") {
        return {
          ok: false,
          code: "INVALID_STAGE",
          error: "已标记过询价，不能重复操作",
        };
      }

      const requestedGroups = Array.isArray(input.groups) ? input.groups : [];
      const inquiryGroups: InquiryGroupSnapshot[] = [];
      const materialTable = readMaterialTable(opportunity.materialTableJson);
      if (requestedGroups.length > 0) {
        if (!materialTable?.groups?.length) {
          return {
            ok: false,
            code: "INVALID_INPUT",
            error: "请先在产品明细中保存分组，再按组询价",
          };
        }
        for (const requested of requestedGroups) {
          const groupId = typeof requested?.groupId === "string" ? requested.groupId : "";
          const saved = materialTable.groups.find((group) => group.id === groupId);
          if (!saved) {
            return {
              ok: false,
              code: "INVALID_INPUT",
              error: "物料分组已变化，请返回匹配页重新选择",
            };
          }
          const ids = Array.from(
            new Set(
              (requested.supplierIds ?? [])
                .map((id) => toIntId(id))
                .filter((id): id is number => id !== null)
                .map((id) => id.toString()),
            ),
          );
          if (ids.length === 0) continue;
          inquiryGroups.push({
            groupId: saved.id,
            groupName: saved.name,
            rowIndexes: saved.rowIndexes,
            supplierIds: ids,
          });
        }
        if (inquiryGroups.length === 0) {
          return {
            ok: false,
            code: "INVALID_INPUT",
            error: "请至少为一个物料组选择供应商",
          };
        }
      }

      const targetIds =
        inquiryGroups.length > 0
          ? Array.from(
              new Set(
                inquiryGroups.flatMap((group) =>
                  group.supplierIds.map((id) => Number(id)),
                ),
              ),
            )
          : supplierIds;

      const suppliers = await tx.supplier.findMany({
        where: { id: { in: targetIds } },
      });
      if (suppliers.length !== targetIds.length) {
        return {
          ok: false,
          code: "NOT_FOUND",
          error: "部分供应商不存在，请刷新后重试",
        };
      }
      const blacklisted = suppliers.filter(
        (supplier) => supplier.blacklisted || supplier.status === "BLACKLISTED",
      );
      if (blacklisted.length > 0) {
        return {
          ok: false,
          code: "SUPPLIER_BLACKLISTED",
          error: `供应商 ${blacklisted.map((item) => item.name).join("、")} 已列入黑名单`,
        };
      }

      const now = new Date();

      // 询价时先为选中的供应商建一条空报价记录（DRAFT），
      // 报价页直接展示这些记录，用户点“录入”补全金额即可。
      if (inquiryGroups.length > 0) {
        await tx.opportunity.update({
          where: { id: opportunityId },
          data: {
            inquiryGroupsJson: stringifyJson(inquiryGroups),
            groupSelectionsJson: "[]",
            updatedAt: now,
          },
        });
      }

      const existingQuotes = await tx.supplierQuote.findMany({
        where: { opportunityId, supplierId: { in: targetIds }, round: 1 },
        select: { supplierId: true },
      });
      const quotedSupplierIds = new Set(
        existingQuotes.map((quote) => quote.supplierId),
      );
      const inquiryIds: string[] = [];
      for (const supplier of suppliers) {
        if (quotedSupplierIds.has(supplier.id)) continue;
        const placeholder = await tx.supplierQuote.create({
          data: {
            quoteNo: await nextQuoteNo(tx),
            opportunityId,
            supplierId: supplier.id,
            round: 1,
            currency: "CNY",
            taxIncluded: false,
            freightIncluded: false,
            goodsCost: 0,
            freightCost: 0,
            taxCost: 0,
            otherCost: 0,
            finalCost: 0,
            items: stringifyJson(
              inquiryGroups.length > 0 && materialTable
                ? buildGroupQuoteItems(
                    materialTable,
                    inquiryGroups,
                    supplier.id.toString(),
                  )
                : [],
            ),
            status: "DRAFT",
            enteredBy: actor.id,
            updatedAt: now,
          },
        });
        inquiryIds.push(placeholder.id.toString());
      }

      let stage: Stage = fromStage;
      const stageLogs: Array<{ from: Stage; to: Stage }> = [];

      const advance = async (to: Stage): Promise<boolean> => {
        if (!canTransition(stage, to)) return false;
        await tx.opportunity.update({
          where: { id: opportunityId },
          data: { stage: to, nextDueAt: nextDueFor(to, now), updatedAt: now },
        });
        stageLogs.push({ from: stage, to });
        stage = to;
        return true;
      };

      if (stage === "NEW") {
        if (!(await advance("SHORTLISTED"))) {
          return { ok: false, code: "INVALID_TRANSITION", error: "无法推进到供应商匹配" };
        }
      }
      if (stage === "SHORTLISTED") {
        if (!(await advance("SOURCING"))) {
          return { ok: false, code: "INVALID_TRANSITION", error: "无法推进到询价" };
        }
      }

      const supplierSnapshot = suppliers.map((supplier) => ({
        id: supplier.id.toString(),
        code: supplier.supplierCode,
        name: supplier.name,
      }));

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "quote.create_inquiry",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `标记已发送询价：${suppliers.length} 家供应商 ${suppliers
            .map((item) => item.shortName ?? item.name)
            .join("、")}`,
          before: { stage: fromStage },
          after: {
            stage,
            inquiryCount: suppliers.length,
            suppliers: supplierSnapshot,
            reason: input.reason ?? null,
          },
        },
        tx,
      );

      for (const item of stageLogs) {
        await writeLog(
          {
            userId: actor.id,
            userName: actor.name,
            action: "opportunity.stage_change",
            bizType: "OPPORTUNITY",
            bizId: opportunity.id,
            summary: `阶段 ${stageText(item.from)} → ${stageText(item.to)}`,
            before: { stage: item.from },
            after: { stage: item.to, note: "标记已发送询价自动推进" },
          },
          tx,
        );
      }

      return {
        ok: true,
        data: { inquiryCount: suppliers.length, stage, inquiryIds },
      };
    });
  } catch (error) {
    console.error("[createInquiry] 发送询价失败", error);
    return { ok: false, error: "发送询价失败，请稍后重试" };
  }
}

/**
 * 规则报价推荐：按落地成本、供应商评分与资质计算综合分。
 * 最终建议由 quote-advice.ts 结合大模型给出。
 * 只推荐有效报价，黑名单供应商不参与；返回排序后的推荐列表。
 */
export async function recommendQuotes(input: {
  opportunityId: IdInput;
}): Promise<ActionResult<{ items: QuoteRecommendationItem[] }>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const opportunity = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
    });
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const rows = await prisma.supplierQuote.findMany({
      where: { opportunityId },
      include: { supplier: true },
      orderBy: [{ finalCost: "asc" }, { id: "asc" }],
    });
    const effective = rows.filter(
      (row) =>
        EFFECTIVE_STATUSES.includes(row.status) &&
        !row.supplier.blacklisted &&
        row.supplier.status !== "BLACKLISTED",
    );
    if (effective.length === 0) {
      return { ok: true, data: { items: [] } };
    }

    const prices = effective.map((row) => decimalToNumber(row.finalCost) ?? 0);
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);

    const items: QuoteRecommendationItem[] = effective.map((row) => {
      const quote = mapQuoteSummary(row);
      const priceRange = maxPrice - minPrice;
      const priceScore =
        priceRange <= 0
          ? 60
          : ((maxPrice - quote.finalCost) / priceRange) * 60;

      const rating = decimalToNumber(row.supplier.rating) ?? 0;
      const ratingScore = (rating / 5) * 20;
      const expired = isCredentialExpired(row.supplier.qualifications);
      const credentialScore = expired ? 0 : 20;

      const reasons: string[] = [];
      if (quote.finalCost === minPrice) reasons.push("落地成本最低");
      if (rating >= 4.5) reasons.push(`供应商评分高（${rating.toFixed(1)}）`);
      if (!expired) reasons.push("资质有效");
      if (expired) reasons.push("资质已过期，谨慎采用");

      return {
        ...quote,
        score:
          Math.round((priceScore + ratingScore + credentialScore) * 10) / 10,
        reasons,
        recommended: false,
      };
    });

    items.sort((a, b) => b.score - a.score || a.finalCost - b.finalCost);
    if (items.length > 0) items[0].recommended = true;

    return { ok: true, data: { items } };
  } catch (error) {
    console.error("[recommendQuotes] 报价推荐失败", error);
    return { ok: false, error: "报价推荐失败，请稍后重试" };
  }
}


/**
 * 为某个物料组选定一家已录入的报价。全部组都选定后，重算投标价。
 * 阶段仍留在询价，直到用户点击「下一步」。
 */
export async function selectGroupQuote(input: {
  opportunityId: IdInput;
  groupId: string;
  quoteId: IdInput;
  actorId?: IdInput;
}): Promise<
  ActionResult<{
    complete: boolean;
    selections: GroupQuoteSelection[];
    bidPrice: number | null;
  }>
> {
  const opportunityId = pickId(input, "opportunityId");
  const quoteId = pickId(input, "quoteId");
  const groupId = typeof input.groupId === "string" ? input.groupId : "";
  if (opportunityId === null || quoteId === null || !groupId) {
    return { ok: false, code: "INVALID_ID", error: "商机、物料组或报价不合法" };
  }

  try {
    const actor = await resolveActor(input.actorId);
    return await prisma.$transaction(async (tx) => {
      const opportunity = await tx.opportunity.findUnique({
        where: { id: opportunityId },
      });
      if (!opportunity) {
        return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
      }
      const groups = readInquiryGroups(opportunity.inquiryGroupsJson);
      const group = groups.find((item) => item.groupId === groupId);
      if (!group) {
        return { ok: false, code: "NOT_FOUND", error: "这个物料组不在本次询价里" };
      }
      const quote = await tx.supplierQuote.findFirst({
        where: { id: quoteId, opportunityId },
        include: { supplier: { select: { name: true } } },
      });
      if (!quote) {
        return { ok: false, code: "NOT_FOUND", error: "报价不存在" };
      }
      if (!EFFECTIVE_STATUSES.includes(quote.status)) {
        return { ok: false, code: "INVALID_INPUT", error: "请先录入这家供应商的单价" };
      }
      if (!group.supplierIds.includes(quote.supplierId.toString())) {
        return { ok: false, code: "INVALID_INPUT", error: "这家供应商不在该物料组的询价名单里" };
      }
      const items = readQuoteItems(quote.items);
      const amount = Math.round(
        items
          .filter((item) => item.groupId === groupId)
          .reduce((sum, item) => sum + item.amount, 0) * 100,
      ) / 100;
      if (amount <= 0) {
        return { ok: false, code: "INVALID_INPUT", error: "该供应商还没有填写本组单价" };
      }

      const selections = readGroupSelections(opportunity.groupSelectionsJson).filter(
        (item) => item.groupId !== groupId,
      );
      selections.push({
        groupId: group.groupId,
        groupName: group.groupName,
        quoteId: quote.id.toString(),
        supplierId: quote.supplierId.toString(),
        supplierName: quote.supplier.name,
        amount,
      });
      await tx.opportunity.update({
        where: { id: opportunityId },
        data: { groupSelectionsJson: stringifyJson(selections), updatedAt: new Date() },
      });
      await syncGroupPricing(tx, opportunityId);
      const saved = await tx.opportunity.findUnique({
        where: { id: opportunityId },
        select: { bidPrice: true, groupSelectionsJson: true },
      });
      const nextSelections = readGroupSelections(saved?.groupSelectionsJson);
      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "quote.select_group",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `${group.groupName} 选定 ${quote.supplier.name}`,
          after: {
            groupId,
            quoteId: quote.id.toString(),
            supplierName: quote.supplier.name,
            amount,
          },
        },
        tx,
      );
      return {
        ok: true,
        data: {
          complete: selectionsComplete(groups, nextSelections),
          selections: nextSelections,
          bidPrice: decimalToNumber(saved?.bidPrice ?? null),
        },
      };
    });
  } catch (error) {
    console.error("[selectGroupQuote] 按组定商失败", error);
    return { ok: false, error: "选定供应商失败，请稍后重试" };
  }
}

/**
 * 采用一套物料组组合，或采用页面上自行调整后的组合。
 * 写入各组选定结果并推进到定商（SUPPLIER_SELECTED）。提交审批才进入核实。
 */
export async function applyGroupQuotePlan(input: {
  opportunityId: IdInput;
  picks: Array<{ groupId: string; quoteId: string }>;
  actorId?: IdInput;
  /** 为 true 时同时提交核价，阶段进入核实。采用组合本身保持 false。 */
  submitForApproval?: boolean;
}): Promise<
  ActionResult<{
    stage: Stage;
    bidPrice: number | null;
    selections: GroupQuoteSelection[];
    approvalId: string | null;
  }>
> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  if (!Array.isArray(input.picks) || input.picks.length === 0) {
    return { ok: false, code: "INVALID_INPUT", error: "请为每个物料组选择一家供应商" };
  }

  try {
    const actor = await resolveActor(input.actorId);
    return await prisma.$transaction(async (tx) => {
      const opportunity = await tx.opportunity.findUnique({
        where: { id: opportunityId },
      });
      if (!opportunity) {
        return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
      }
      const stage = opportunity.stage as Stage;
      if (isTerminal(stage) || ["VERIFIED", "PRICED", "DOC_READY", "SUBMITTED"].includes(stage)) {
        return { ok: false, code: "INVALID_STAGE", error: "当前阶段不能再调整供应商组合" };
      }
      const groups = readInquiryGroups(opportunity.inquiryGroupsJson);
      if (groups.length === 0) {
        return { ok: false, code: "INVALID_INPUT", error: "这个商机没有按物料组询价" };
      }

      const quotes = await tx.supplierQuote.findMany({
        where: { opportunityId },
        include: { supplier: { select: { name: true, blacklisted: true, status: true } } },
      });
      const selections: GroupQuoteSelection[] = [];
      for (const group of groups) {
        const pick = input.picks.find((item) => item.groupId === group.groupId);
        const quoteId = pick ? pickId(pick.quoteId, "quoteId") : null;
        const quote = quotes.find((item) => item.id === quoteId);
        if (!quote || !EFFECTIVE_STATUSES.includes(quote.status)) {
          return {
            ok: false,
            code: "INVALID_INPUT",
            error: `请为「${group.groupName}」选择一家已录入单价的供应商`,
          };
        }
        if (quote.supplier.blacklisted || quote.supplier.status === "BLACKLISTED") {
          return { ok: false, code: "SUPPLIER_BLACKLISTED", error: "不能选定黑名单供应商" };
        }
        if (!group.supplierIds.includes(quote.supplierId.toString())) {
          return {
            ok: false,
            code: "INVALID_INPUT",
            error: `${quote.supplier.name} 不在「${group.groupName}」的询价名单里`,
          };
        }
        const amount =
          Math.round(
            readQuoteItems(quote.items)
              .filter((item) => item.groupId === group.groupId)
              .reduce((sum, item) => sum + item.amount, 0) * 100,
          ) / 100;
        if (amount <= 0) {
          return {
            ok: false,
            code: "INVALID_INPUT",
            error: `${quote.supplier.name} 还没有填写「${group.groupName}」的单价`,
          };
        }
        selections.push({
          groupId: group.groupId,
          groupName: group.groupName,
          quoteId: quote.id.toString(),
          supplierId: quote.supplierId.toString(),
          supplierName: quote.supplier.name,
          amount,
        });
      }

      await tx.opportunity.update({
        where: { id: opportunityId },
        data: { groupSelectionsJson: stringifyJson(selections), updatedAt: new Date() },
      });
      await syncGroupPricing(tx, opportunityId);

      let nextStage = stage;
      if (nextStage === "SOURCING") {
        const quoted = await applyTransition(tx, actor, opportunityId, "QUOTED", null);
        if (!quoted.ok) return quoted;
        nextStage = quoted.data.stage;
      }
      if (nextStage === "QUOTED") {
        const selected = await applyTransition(
          tx,
          actor,
          opportunityId,
          "SUPPLIER_SELECTED",
          "采用供应商组合",
        );
        if (!selected.ok) return selected;
        nextStage = selected.data.stage;
      }

      let approvalId: string | null = null;
      if (input.submitForApproval) {
        if (actor.role === "BID_LEAD") {
          return {
            ok: false,
            code: "FORBIDDEN",
            error: "投标负责人不能提交核价，请由业务员采用并提交",
          };
        }
        const quoteInputs: SelectionQuoteInput[] = quotes.map((quote) => ({
          id: quote.id.toString(),
          supplierId: quote.supplierId.toString(),
          supplierName: quote.supplier.name,
          goodsCost: decimalToNumber(quote.goodsCost) ?? 0,
          freightCost: decimalToNumber(quote.freightCost) ?? 0,
          taxCost: decimalToNumber(quote.taxCost) ?? 0,
          otherCost: decimalToNumber(quote.otherCost) ?? 0,
          items: readQuoteItems(quote.items),
        }));
        const priced = costFromSelections(groups, selections, quoteInputs);
        if (!priced || priced.landedCost <= 0) {
          return { ok: false, code: "NO_COST", error: "这套组合还没有可提交的成本" };
        }
        const previousCost = readCostJson(
          (
            await tx.opportunity.findUnique({
              where: { id: opportunityId },
              select: { costJson: true },
            })
          )?.costJson,
        );
        const cost = buildCostJson(
          {
            goodsCost: priced.goodsCost,
            freightCost: priced.freightCost,
            taxCost: priced.taxCost,
            otherCost: priced.otherCost,
          },
          previousCost?.targetMargin ?? DEFAULT_TARGET_MARGIN,
        );
        await tx.opportunity.update({
          where: { id: opportunityId },
          data: { costJson: stringifyJson(cost), updatedAt: new Date() },
        });
        if (nextStage === "SUPPLIER_SELECTED") {
          const verified = await applyTransition(tx, actor, opportunityId, "VERIFIED", null);
          if (!verified.ok) return verified;
          nextStage = verified.data.stage;
        }
        const payloadJson = stringifyJson({
          cost,
          supplierName: priced.supplierName,
        });
        const pending = await tx.approval.findFirst({
          where: { opportunityId, type: "FINAL_PRICE", status: "PENDING" },
          orderBy: { id: "desc" },
        });
        const approval = pending
          ? await tx.approval.update({
              where: { id: pending.id },
              data: { payloadJson },
            })
          : await tx.approval.create({
              data: {
                opportunityId,
                type: "FINAL_PRICE",
                status: "PENDING",
                requestedBy: actor.id,
                requestedByName: actor.name,
                payloadJson,
              },
            });
        approvalId = approval.id.toString();
        await writeLog(
          {
            userId: actor.id,
            userName: actor.name,
            action: "cost.submit_approval",
            bizType: "OPPORTUNITY",
            bizId: opportunity.id,
            summary: `采用组合并提交最终核价审批：${opportunity.title}`,
            after: {
              stage: nextStage,
              approvalId: approval.id,
              landedCost: cost.landedCost,
              suggestedPrice: cost.suggestedPrice,
            },
          },
          tx,
        );
      }

      const saved = await tx.opportunity.findUnique({
        where: { id: opportunityId },
        select: { bidPrice: true, groupSelectionsJson: true },
      });
      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "quote.apply_plan",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `采用供应商组合：${selections
            .map((item) => `${item.groupName} ${item.supplierName}`)
            .join("；")}`,
          after: {
            selections,
            bidPrice: decimalToNumber(saved?.bidPrice ?? null),
            approvalId,
          },
        },
        tx,
      );
      return {
        ok: true,
        data: {
          stage: nextStage,
          bidPrice: decimalToNumber(saved?.bidPrice ?? null),
          selections: readGroupSelections(saved?.groupSelectionsJson),
          approvalId,
        },
      };
    });
  } catch (error) {
    console.error("[applyGroupQuotePlan] 采用组合失败", error);
    return { ok: false, error: "采用供应商组合失败，请稍后重试" };
  }
}

const LEAD_NEW_QUOTE_TOKEN = "__NEW__";

/**
 * 核价审批阶段：投标负责人/部门负责人录入新报价，并按物料组与已有报价组合，
 * 或整单仅采用新报价/某个已有报价；同步重算最终确认卡与待审批核价单。
 * 仅待审批（VERIFIED + PENDING 最终核价单）的投标负责人/部门负责人/管理员可调用。
 */
export async function applyLeadApprovalQuoteAdjustment(
  input: LeadApprovalQuoteAdjustInput,
): Promise<ActionResult<LeadApprovalQuoteAdjustResult>> {
  const opportunityId = pickId(input?.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  const guard = await requireBidLead(input?.actorId);
  if (!guard.ok) return guard;
  const actor = guard.actor;

  try {
    return await prisma.$transaction(
      async (tx): Promise<ActionResult<LeadApprovalQuoteAdjustResult>> => {
        const opportunity = await tx.opportunity.findUnique({
          where: { id: opportunityId },
        });
        if (!opportunity) {
          return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
        }
        if (opportunity.stage !== "VERIFIED") {
          return {
            ok: false,
            code: "INVALID_STAGE",
            error: "当前不是核价审批阶段，不能调整报价",
          };
        }
        const pendingApproval = await tx.approval.findFirst({
          where: {
            opportunityId,
            type: "FINAL_PRICE",
            status: "PENDING",
          },
          orderBy: { id: "desc" },
        });
        if (!pendingApproval) {
          return {
            ok: false,
            code: "INVALID_STAGE",
            error: "当前没有待审批的核价单",
          };
        }

        const payload = parseJson<Record<string, unknown>>(
          pendingApproval.payloadJson,
          {},
        );
        const payloadCostRaw =
          payload && typeof payload === "object" && "cost" in payload
            ? stringifyJson((payload as { cost?: unknown }).cost)
            : null;
        const payloadCost = readCostJson(payloadCostRaw);
        const storedCost = readCostJson(opportunity.costJson);
        const targetMargin =
          payloadCost?.targetMargin ??
          storedCost?.targetMargin ??
          DEFAULT_TARGET_MARGIN;

        const groups = readInquiryGroups(opportunity.inquiryGroupsJson);
        const grouped = groups.length > 0;
        const now = new Date();
        let newQuoteId: string | null = null;
        let nextInquiryGroupsJson = opportunity.inquiryGroupsJson;
        let inquiryGroupsChanged = false;

        if (input.newQuote) {
          const supplierId = pickId(input.newQuote.supplierId, "supplierId");
          if (supplierId === null) {
            return {
              ok: false,
              code: "INVALID_INPUT",
              error: "请选择新报价的供应商",
            };
          }
          const supplier = await tx.supplier.findUnique({
            where: { id: supplierId },
          });
          if (!supplier) {
            return { ok: false, code: "NOT_FOUND", error: "供应商不存在" };
          }
          if (supplier.blacklisted || supplier.status === "BLACKLISTED") {
            return {
              ok: false,
              code: "SUPPLIER_BLACKLISTED",
              error: "不能录入黑名单供应商的报价",
            };
          }
          const normalized = normalizeQuoteItems(input.newQuote.items);
          if (!normalized.ok) {
            return { ok: false, code: "INVALID_INPUT", error: normalized.error };
          }
          const pricedItems = (normalized.items as Array<Record<string, unknown>>)
            .filter((item) => Number(item.amount ?? 0) > 0);
          if (pricedItems.length === 0) {
            return {
              ok: false,
              code: "INVALID_INPUT",
              error: "请至少填写一项物料的含税到站报价",
            };
          }
          if (grouped) {
            const groupIds = new Set(groups.map((group) => group.groupId));
            for (const item of pricedItems) {
              const groupId =
                typeof item.group_id === "string" ? item.group_id : "";
              if (!groupId || !groupIds.has(groupId)) {
                return {
                  ok: false,
                  code: "INVALID_INPUT",
                  error: "新报价明细缺少有效的物料组",
                };
              }
            }
          }
          const goodsCost = round2(
            pricedItems.reduce(
              (sum, item) => sum + Number(item.amount ?? 0),
              0,
            ),
          );
          const maxRound = await tx.supplierQuote.findFirst({
            where: { opportunityId, supplierId },
            orderBy: { round: "desc" },
            select: { round: true },
          });
          const round = (maxRound?.round ?? 0) + 1;
          const taxIncluded =
            typeof input.newQuote.taxIncluded === "boolean"
              ? input.newQuote.taxIncluded
              : pricedItems.every((item) => item.tax_included === true);
          const created = await tx.supplierQuote.create({
            data: {
              quoteNo: await nextQuoteNo(tx),
              opportunityId,
              supplierId,
              round,
              currency: "CNY",
              freightIncluded: true,
              goodsCost,
              freightCost: 0,
              taxCost: 0,
              otherCost: 0,
              finalCost: goodsCost,
              quotedTotal: goodsCost,
              items: stringifyJson(pricedItems),
              status: "RECEIVED",
              taxIncluded,
              enteredBy: actor.id,
              createdAt: now,
              updatedAt: now,
            },
          });
          newQuoteId = created.id.toString();
          if (grouped) {
            const groupIds = new Set(
              readQuoteItems(created.items)
                .filter((item) => item.amount > 0 && item.groupId)
                .map((item) => item.groupId as string),
            );
            const supplierKey = supplierId.toString();
            const nextGroups = groups.map((group) => {
              if (
                !groupIds.has(group.groupId) ||
                group.supplierIds.includes(supplierKey)
              ) {
                return group;
              }
              inquiryGroupsChanged = true;
              return {
                ...group,
                supplierIds: [...group.supplierIds, supplierKey],
              };
            });
            if (inquiryGroupsChanged) {
              nextInquiryGroupsJson = stringifyJson(nextGroups);
            }
          }
          await writeLog(
            {
              userId: actor.id,
              userName: actor.displayName,
              action: "quote.create",
              bizType: "QUOTE",
              bizId: created.id,
              summary: `投标负责人/部门负责人录入新报价：${supplier.name}，报价总额 ${goodsCost} 元`,
              after: {
                opportunityId: opportunity.id.toString(),
                supplierId: supplierId.toString(),
                supplierName: supplier.name,
                goodsCost,
                round,
                newQuote: true,
              },
            },
            tx,
          );
        }

        const allQuoteRows = await tx.supplierQuote.findMany({
          where: { opportunityId },
          include: { supplier: true },
          orderBy: [{ finalCost: "asc" }, { id: "asc" }],
        });
        const quoteInputs: SelectionQuoteInput[] = allQuoteRows.map((row) => ({
          id: row.id.toString(),
          supplierId: row.supplierId.toString(),
          supplierName: row.supplier.name,
          goodsCost: decimalToNumber(row.goodsCost) ?? 0,
          freightCost: decimalToNumber(row.freightCost) ?? 0,
          taxCost: decimalToNumber(row.taxCost) ?? 0,
          otherCost: decimalToNumber(row.otherCost) ?? 0,
          items: readQuoteItems(row.items),
        }));
        const rowById = new Map(
          allQuoteRows.map((row) => [row.id.toString(), row]),
        );
        const quoteById = new Map(
          quoteInputs.map((quote) => [quote.id, quote]),
        );
        const resolveToken = (token: string): string | null => {
          const trimmed = token.trim();
          if (!trimmed) return null;
          if (trimmed === LEAD_NEW_QUOTE_TOKEN) return newQuoteId;
          return trimmed;
        };

        let selections: GroupQuoteSelection[] = [];
        let selectedQuoteRowId: number | null = null;
        let parts: {
          goodsCost: number;
          freightCost: number;
          taxCost: number;
          otherCost: number;
        };
        let bidPrice: number;
        let supplierNameForApproval: string;

        if (grouped) {
          const picks = Array.isArray(input.picks) ? input.picks : [];
          const resolved: GroupQuoteSelection[] = [];
          for (const group of groups) {
            const pick = picks.find((item) => item?.groupId === group.groupId);
            const token = resolveToken(
              typeof pick?.quoteId === "string" ? pick.quoteId : "",
            );
            if (!token) {
              return {
                ok: false,
                code: "INVALID_INPUT",
                error: `请为「${group.groupName}」选择一家供应商报价`,
              };
            }
            const row = rowById.get(token);
            const quote = quoteById.get(token);
            if (!row || !quote) {
              return {
                ok: false,
                code: "NOT_FOUND",
                error: "所选报价不存在",
              };
            }
            if (!EFFECTIVE_STATUSES.includes(row.status)) {
              return {
                ok: false,
                code: "INVALID_INPUT",
                error: `${row.supplier.name} 的报价不是有效报价`,
              };
            }
            if (row.supplier.blacklisted || row.supplier.status === "BLACKLISTED") {
              return {
                ok: false,
                code: "SUPPLIER_BLACKLISTED",
                error: "不能选定黑名单供应商",
              };
            }
            const amount = groupLineAmount(quote.items, group.groupId);
            if (amount <= 0) {
              return {
                ok: false,
                code: "INVALID_INPUT",
                error: `${row.supplier.name} 还没有「${group.groupName}」的有效单价`,
              };
            }
            resolved.push({
              groupId: group.groupId,
              groupName: group.groupName,
              quoteId: quote.id,
              supplierId: quote.supplierId,
              supplierName: quote.supplierName,
              amount,
            });
          }
          const computed = costFromSelections(groups, resolved, quoteInputs);
          if (!computed) {
            return {
              ok: false,
              code: "INVALID_INPUT",
              error: "所选报价组合不完整，无法计算成本",
            };
          }
          selections = resolved;
          parts = {
            goodsCost: computed.goodsCost,
            freightCost: computed.freightCost,
            taxCost: computed.taxCost,
            otherCost: computed.otherCost,
          };
          selectedQuoteRowId = Number(computed.quoteId);
          bidPrice = computed.landedCost;
          supplierNameForApproval = computed.supplierName;
        } else {
          const token = resolveToken(
            typeof input.selectedQuoteId === "string"
              ? input.selectedQuoteId
              : "",
          );
          if (!token) {
            return {
              ok: false,
              code: "INVALID_INPUT",
              error: "请选择采用的报价，或先录入新报价",
            };
          }
          const row = rowById.get(token);
          const quote = quoteById.get(token);
          if (!row || !quote) {
            return {
              ok: false,
              code: "NOT_FOUND",
              error: "所选报价不存在",
            };
          }
          if (!EFFECTIVE_STATUSES.includes(row.status)) {
            return {
              ok: false,
              code: "INVALID_INPUT",
              error: `${row.supplier.name} 的报价不是有效报价`,
            };
          }
          if (row.supplier.blacklisted || row.supplier.status === "BLACKLISTED") {
            return {
              ok: false,
              code: "SUPPLIER_BLACKLISTED",
              error: "不能选定黑名单供应商",
            };
          }
          const total = round2(
            quote.goodsCost +
              quote.freightCost +
              quote.taxCost +
              quote.otherCost,
          );
          if (total <= 0) {
            return {
              ok: false,
              code: "INVALID_INPUT",
              error: "所选报价金额无效",
            };
          }
          parts = {
            goodsCost: round2(quote.goodsCost),
            freightCost: round2(quote.freightCost),
            taxCost: round2(quote.taxCost),
            otherCost: round2(quote.otherCost),
          };
          selectedQuoteRowId = row.id;
          bidPrice = round2(
            decimalToNumber(row.quotedTotal) ??
              decimalToNumber(row.finalCost) ??
              total,
          );
          supplierNameForApproval = row.supplier.name;
        }

        if (!selectedQuoteRowId || !Number.isInteger(selectedQuoteRowId)) {
          return {
            ok: false,
            code: "INVALID_INPUT",
            error: "所选报价组合无效",
          };
        }

        const newCost = buildCostJson(parts, targetMargin, {
          signedAt: null,
          signedBy: null,
        });
        const winnerIds = grouped
          ? Array.from(
              new Set(
                selections
                  .map((item) => Number(item.quoteId))
                  .filter((id) => Number.isInteger(id)),
              ),
            )
          : [selectedQuoteRowId];
        await tx.supplierQuote.updateMany({
          where: { opportunityId, isSelected: true },
          data: { isSelected: false, selectedAt: null },
        });
        if (winnerIds.length > 0) {
          await tx.supplierQuote.updateMany({
            where: { id: { in: winnerIds }, opportunityId },
            data: { isSelected: true, selectedAt: now },
          });
        }
        await tx.opportunity.update({
          where: { id: opportunityId },
          data: {
            ...(inquiryGroupsChanged
              ? { inquiryGroupsJson: nextInquiryGroupsJson }
              : {}),
            groupSelectionsJson: grouped ? stringifyJson(selections) : "[]",
            selectedQuoteId: selectedQuoteRowId,
            bidPrice,
            costJson: stringifyJson(newCost),
            quoteAdviceJson: null,
            quoteAdviceAt: null,
            quoteAdviceModel: null,
            updatedAt: now,
          },
        });
        const nextPayload = {
          ...(payload && typeof payload === "object" ? payload : {}),
          cost: newCost,
          supplierName: supplierNameForApproval,
        };
        await tx.approval.update({
          where: { id: pendingApproval.id },
          data: { payloadJson: stringifyJson(nextPayload) },
        });
        await writeLog(
          {
            userId: actor.id,
            userName: actor.displayName,
            action: "approval.quote_adjust",
            bizType: "OPPORTUNITY",
            bizId: opportunity.id,
            summary: `投标负责人/部门负责人调整核价报价：${opportunity.title}`,
            before: {
              selectedQuoteId: opportunity.selectedQuoteId,
              groupSelections: readGroupSelections(opportunity.groupSelectionsJson),
              cost: storedCost ?? payloadCost,
            },
            after: {
              newQuoteId,
              selectedQuoteId: selectedQuoteRowId,
              groupSelections: selections,
              cost: newCost,
              approvalId: pendingApproval.id,
            },
          },
          tx,
        );

        return {
          ok: true,
          data: {
            opportunityId: opportunity.id.toString(),
            stage: "VERIFIED",
            newQuoteId,
            cost: {
              goodsCost: newCost.goodsCost,
              freightCost: newCost.freightCost,
              taxCost: newCost.taxCost,
              otherCost: newCost.otherCost,
              landedCost: newCost.landedCost,
              targetMargin: newCost.targetMargin,
              suggestedPrice: newCost.suggestedPrice,
            },
          },
        };
      },
    );
  } catch (error) {
    console.error("[applyLeadApprovalQuoteAdjustment] 调整核价报价失败", error);
    return { ok: false, error: "调整核价报价失败，请稍后重试" };
  }
}

/**
 * 完成询价，进入待定商：SOURCING → QUOTED。
 * 分组询价时要求每个物料组至少有一家已录入单价，定商页再生成推荐组合。
 * 只有收到 ≥ 1 家有效报价才允许推进；推进后「定商」模块才开放。
 * 实际从待定商进入定商（SUPPLIER_SELECTED）由定商页采用报价/组合触发。
 */
export async function startQuoteRecommendation(input: {
  opportunityId: IdInput;
  actorId?: IdInput;
}): Promise<ActionResult<{ stage: Stage }>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const actor = await resolveActor(input.actorId);
    return await prisma.$transaction(async (tx) => {
      const opportunity = await tx.opportunity.findUnique({
        where: { id: opportunityId },
      });
      if (!opportunity) {
        return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
      }

      const stage = opportunity.stage as Stage;
      if (isTerminal(stage)) {
        return {
          ok: false,
          code: "INVALID_STAGE",
          error: "当前商机已结束，不能完成询价",
        };
      }
      if (["QUOTED", "SUPPLIER_SELECTED", "VERIFIED", "PRICED", "DOC_READY", "SUBMITTED"].includes(stage)) {
        return { ok: true, data: { stage } };
      }
      if (stage !== "SOURCING") {
        return {
          ok: false,
          code: "INVALID_STAGE",
          error:
            stage === "NEW" || stage === "SHORTLISTED"
              ? "请先向供应商发送询价"
              : "当前阶段不能完成询价",
        };
      }

      const quotes = await tx.supplierQuote.findMany({
        where: { opportunityId },
        select: { status: true },
      });
      const validCount = quotes.filter((quote) =>
        EFFECTIVE_STATUSES.includes(quote.status),
      ).length;
      if (validCount < MIN_VALID_QUOTES) {
        return {
          ok: false,
          code: "GATE_BLOCKED",
          error: `还差 ${MIN_VALID_QUOTES - validCount} 家有效报价`,
        };
      }

      const inquiryGroups = readInquiryGroups(opportunity.inquiryGroupsJson);
      if (inquiryGroups.length > 0) {
        const detailed = await tx.supplierQuote.findMany({
          where: { opportunityId },
          select: { status: true, items: true },
        });
        const missing = inquiryGroups.filter(
          (group) =>
            !detailed.some((quote) => {
              if (!EFFECTIVE_STATUSES.includes(quote.status)) return false;
              return readQuoteItems(quote.items).some(
                (item) => item.groupId === group.groupId && item.amount > 0,
              );
            }),
        );
        if (missing.length > 0) {
          return {
            ok: false,
            code: "GATE_BLOCKED",
            error: `请先为这些物料组录入至少一家单价：${missing
              .map((group) => group.groupName)
              .join("、")}`,
          };
        }
      }

      const applied = await applyTransition(
        tx,
        actor,
        opportunityId,
        "QUOTED",
        null,
      );
      if (!applied.ok) return applied;
      return { ok: true, data: { stage: applied.data.stage } };
    });
  } catch (error) {
    console.error("[startQuoteRecommendation] 完成询价失败", error);
    return { ok: false, error: "完成询价失败，请稍后重试" };
  }
}
