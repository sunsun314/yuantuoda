"use server";

import type { Prisma } from "@prisma/client";

import { prisma } from "../db";
import { decimalToNumber, pickId, toIntId } from "../convert";
import { canTransition, isTerminal, MIN_VALID_QUOTES, nextDueFor } from "../flow";
import { stringifyJson } from "../json";
import { isCredentialExpired, mapQuoteSummary } from "../mappers";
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
  SelectQuoteInput,
  SelectQuoteResult,
  Stage,
  UpsertQuoteInput,
  UpsertQuoteResult,
} from "../types";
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
  NEW: "新建",
  SHORTLISTED: "待询价",
  SOURCING: "询价中",
  QUOTED: "已报价",
  SUPPLIER_SELECTED: "已定商",
  VERIFIED: "已核对",
  PRICED: "已定价",
  DOC_READY: "文件就绪",
  SUBMITTED: "已投标",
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

function parseOptionalDate(value: string | Date | null | undefined): Date | null | undefined {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : undefined;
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
    const unitPrice = Number(raw.unitPrice ?? raw.unit_price ?? 0);
    if (!Number.isFinite(qty) || qty < 0) {
      return { ok: false, error: `第 ${index + 1} 行数量不合法` };
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      return { ok: false, error: `第 ${index + 1} 行单价不合法` };
    }
    const amountRaw = raw.amount === undefined ? qty * unitPrice : Number(raw.amount);
    if (!Number.isFinite(amountRaw) || amountRaw < 0) {
      return { ok: false, error: `第 ${index + 1} 行金额不合法` };
    }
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
    });
  }
  return { ok: true, items };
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

  const leadDaysRaw =
    input.leadDays === null || input.leadDays === undefined
      ? null
      : Number(input.leadDays);
  if (
    leadDaysRaw !== null &&
    (!Number.isFinite(leadDaysRaw) || leadDaysRaw < 0)
  ) {
    return { ok: false, code: "INVALID_INPUT", error: "交期天数不合法" };
  }

  const validUntil = parseOptionalDate(input.validUntil);
  if (validUntil === undefined) {
    return { ok: false, code: "INVALID_INPUT", error: "报价有效期格式不正确" };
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
  const finalCost = round2(
    effectiveGoodsCost + freightCost + taxCost + otherCost,
  );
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
        taxIncluded: true,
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
        validUntil: validUntil ?? null,
        leadDays: leadDaysRaw === null ? null : Math.trunc(leadDaysRaw),
        paymentTerms: input.paymentTerms ?? existing?.paymentTerms ?? null,
        status:
          status ??
          (existing?.status === "DRAFT" ? "RECEIVED" : existing?.status) ??
          "RECEIVED",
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

      // 报价变化后旧 AI 建议立即失效，下次进入成本页重新生成。
      await tx.opportunity.update({
        where: { id: opportunityId },
        data: {
          quoteAdviceJson: null,
          quoteAdviceAt: null,
          quoteAdviceModel: null,
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "quote.upsert",
          bizType: "QUOTE",
          bizId: quote.id,
          summary: existing
            ? `更新报价 ${quote.quoteNo ?? quote.id}，报价总额 ${quotedTotal} 元`
            : `录入报价 ${quote.quoteNo ?? quote.id}，报价总额 ${quotedTotal} 元`,
          before: existing
            ? {
                finalCost: existing.finalCost.toString(),
                status: existing.status,
                leadDays: existing.leadDays,
              }
            : null,
          after: {
            opportunityId: opportunity.id.toString(),
            supplierId: supplier.id.toString(),
            supplierName: supplier.name,
            quoteNo: quote.quoteNo,
            goodsCost,
            freightCost,
            taxCost,
            otherCost,
            finalCost,
            quotedTotal,
            status: data.status,
            leadDays: data.leadDays,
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
 * 3) SOURCING 先置 QUOTED（写日志），再置 SUPPLIER_SELECTED；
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

      // SOURCING → QUOTED：写一条阶段日志，再进入定商
      let stageAfterQuote: Stage = fromStage;
      if (fromStage === "SOURCING") {
        if (!canTransition("SOURCING", "QUOTED")) {
          return {
            ok: false,
            code: "INVALID_TRANSITION",
            error: "不能从 询价中 直接到 已报价",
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
          summary: `选定 ${quote.supplier.name} 的报价 ${quote.quoteNo ?? quote.id}，报价总额 ${quotedTotal} 元`,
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

      const suppliers = await tx.supplier.findMany({
        where: { id: { in: supplierIds } },
      });
      if (suppliers.length !== supplierIds.length) {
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
      const existingQuotes = await tx.supplierQuote.findMany({
        where: { opportunityId, supplierId: { in: supplierIds }, round: 1 },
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
            items: "[]",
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
          return { ok: false, code: "INVALID_TRANSITION", error: "无法推进到待询价" };
        }
      }
      if (stage === "SHORTLISTED") {
        if (!(await advance("SOURCING"))) {
          return { ok: false, code: "INVALID_TRANSITION", error: "无法推进到询价中" };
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
 * 规则报价推荐：按落地成本、交期、供应商评分与资质计算综合分。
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
    const leads = effective
      .map((row) => row.leadDays)
      .filter((value): value is number => typeof value === "number");
    const minLead = leads.length > 0 ? Math.min(...leads) : null;
    const maxLead = leads.length > 0 ? Math.max(...leads) : null;

    const items: QuoteRecommendationItem[] = effective.map((row) => {
      const quote = mapQuoteSummary(row);
      const priceRange = maxPrice - minPrice;
      const priceScore =
        priceRange <= 0
          ? 50
          : ((maxPrice - quote.finalCost) / priceRange) * 50;

      let deliveryScore = 8;
      if (row.leadDays !== null && minLead !== null && maxLead !== null) {
        const range = maxLead - minLead;
        deliveryScore =
          range <= 0 ? 20 : (1 - (row.leadDays - minLead) / range) * 20;
      }

      const rating = decimalToNumber(row.supplier.rating) ?? 0;
      const ratingScore = (rating / 5) * 15;
      const expired = isCredentialExpired(row.supplier.qualifications);
      const credentialScore = expired ? 0 : 15;

      const reasons: string[] = [];
      if (quote.finalCost === minPrice) reasons.push("落地成本最低");
      if (row.leadDays !== null && row.leadDays === minLead) {
        reasons.push(`交期最短（${row.leadDays} 天）`);
      }
      if (rating >= 4.5) reasons.push(`供应商评分高（${rating.toFixed(1)}）`);
      if (!expired) reasons.push("资质有效");
      if (expired) reasons.push("资质已过期，谨慎采用");

      return {
        ...quote,
        score:
          Math.round(
            (priceScore + deliveryScore + ratingScore + credentialScore) * 10,
          ) / 10,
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
 * 进入报价推荐前的显式门禁：SOURCING → QUOTED。
 * 只有收到 ≥ 1 家有效报价才允许推进；推进后「推荐与成本」模块才开放。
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
          error: "当前商机已结束，不能进入报价推荐",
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
              : "当前阶段不能进入报价推荐",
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
    console.error("[startQuoteRecommendation] 进入报价推荐失败", error);
    return { ok: false, error: "进入报价推荐失败，请稍后重试" };
  }
}
