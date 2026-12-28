"use server";

/**
 * 最终确认卡：读取 / 保存 / 签署。
 *
 * - 最终确认卡存于 opportunity.cost_json，不新增表；
 * - 金额与建议报价全部在服务端算，前端只展示；
 * - 签署成功后自动推进 SUPPLIER_SELECTED → VERIFIED → PRICED（各自写日志）。
 */
import { prisma } from "../db";
import type { DbClient } from "../db";
import { decimalToNumber, pickId } from "../convert";
import {
  DEFAULT_TARGET_MARGIN,
  buildCostJson,
  computeLandedCost,
  computeSuggestedPrice,
  isSameCostInput,
  readCostJson,
  round2,
} from "../cost";
import type { CostJson } from "../cost";
import {
  costFromSelections,
  readGroupSelections,
  readInquiryGroups,
  selectionsComplete,
  type SelectionQuoteInput,
} from "../group-quote";
import { stringifyJson } from "../json";
import { readQuoteItems, readSupplierPhotos } from "../mappers";
import type {
  ActionResult,
  CostSheet,
  GetCostInput,
  SaveCostInput,
  SignCostInput,
  SignCostResult,
  Stage,
} from "../types";
import { resolveActor, writeLog } from "./log";
import { applyTransition } from "./opportunity-core";

/** 选中报价 + 供应商；未定商返回 null。 */
function loadSelectedQuote(
  client: DbClient,
  opportunityId: number,
  selectedQuoteId: number | null,
) {
  if (selectedQuoteId === null) return Promise.resolve(null);
  return client.supplierQuote.findFirst({
    where: { id: selectedQuoteId, opportunityId },
    include: { supplier: true },
  });
}

type QuoteRow = NonNullable<Awaited<ReturnType<typeof loadSelectedQuote>>>;

/** 最终确认卡 DTO：costJson 优先，未填写时用选中报价拆分初始化。 */
function buildCostSheet(
  opportunityId: number,
  quote: QuoteRow | null,
  cost: CostJson | null,
): CostSheet {
  const base =
    cost ??
    buildCostJson(
      {
        goodsCost: quote ? decimalToNumber(quote.goodsCost) ?? 0 : 0,
        freightCost: quote ? decimalToNumber(quote.freightCost) ?? 0 : 0,
        taxCost: quote ? decimalToNumber(quote.taxCost) ?? 0 : 0,
        otherCost: quote ? decimalToNumber(quote.otherCost) ?? 0 : 0,
      },
      DEFAULT_TARGET_MARGIN,
    );

  return {
    opportunityId: opportunityId.toString(),
    supplierId: quote ? quote.supplierId.toString() : null,
    supplierName: quote ? quote.supplier.name : null,
    quoteId: quote ? quote.id.toString() : null,
    goodsCost: round2(base.goodsCost),
    freightCost: round2(base.freightCost),
    taxCost: round2(base.taxCost),
    otherCost: round2(base.otherCost),
    landedCost: round2(base.landedCost),
    targetMargin: round2(base.targetMargin),
    suggestedPrice: round2(base.suggestedPrice),
    signedAt: base.signedAt,
    signedBy: base.signedBy,
    persisted: cost !== null,
    pendingApprovalId: null,
  };
}

/** 非负金额校验；非法返回 null。 */
function parseAmount(value: unknown): number | null {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return round2(num);
}

/**
 * 读取最终确认卡：getCost({ opportunityId })
 * 未定商时返回零值 + null supplier；已定商优先读 costJson，
 * 没有 costJson 时用选中报价的四项金额初始化，毛利率默认 12%。
 */
export async function getCost(
  input: GetCostInput,
): Promise<ActionResult<CostSheet>> {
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

    const [quote, pending, quotes] = await Promise.all([
      loadSelectedQuote(prisma, opportunityId, opportunity.selectedQuoteId),
      prisma.approval.findFirst({
        where: { opportunityId, type: "FINAL_PRICE", status: "PENDING" },
        orderBy: { id: "desc" },
        select: { id: true },
      }),
      prisma.supplierQuote.findMany({
        where: { opportunityId },
        include: { supplier: { select: { name: true } } },
      }),
    ]);
    const grouped = costFromSelections(
      readInquiryGroups(opportunity.inquiryGroupsJson),
      readGroupSelections(opportunity.groupSelectionsJson),
      quotes.map((item) => ({
        id: item.id.toString(),
        supplierId: item.supplierId.toString(),
        supplierName: item.supplier.name,
        goodsCost: decimalToNumber(item.goodsCost) ?? 0,
        freightCost: decimalToNumber(item.freightCost) ?? 0,
        taxCost: decimalToNumber(item.taxCost) ?? 0,
        otherCost: decimalToNumber(item.otherCost) ?? 0,
        items: readQuoteItems(item.items),
      })),
    );
    const cost = readCostJson(opportunity.costJson);
    const sheet = buildCostSheet(opportunityId, quote, cost);
    if (grouped && !cost) {
      sheet.goodsCost = grouped.goodsCost;
      sheet.freightCost = grouped.freightCost;
      sheet.taxCost = grouped.taxCost;
      sheet.otherCost = grouped.otherCost;
      sheet.landedCost = grouped.landedCost;
      sheet.supplierId = grouped.supplierId;
      sheet.supplierName = grouped.supplierName;
      sheet.quoteId = grouped.quoteId;
      sheet.suggestedPrice = computeSuggestedPrice(grouped.landedCost, sheet.targetMargin);
    } else if (grouped) {
      sheet.supplierId = grouped.supplierId;
      sheet.supplierName = grouped.supplierName;
      sheet.quoteId = grouped.quoteId;
    }
    sheet.pendingApprovalId = pending ? pending.id.toString() : null;

    return {
      ok: true,
      data: sheet,
    };
  } catch (error) {
    console.error("[getCost] 读取最终确认卡失败", error);
    return { ok: false, error: "最终确认卡加载失败，请稍后重试" };
  }
}

/**
 * 保存最终确认卡：saveCost({ opportunityId, goodsCost, freightCost, taxCost, otherCost, targetMargin })
 * - 校验非负、毛利率 0~0.9；
 * - 服务端重算落地成本与建议报价；
 * - 金额 / 毛利率发生变化时清空签署信息，需要重新签署；
 * - 写 operation_log（cost.save）。
 */
export async function saveCost(
  input: SaveCostInput,
): Promise<ActionResult<CostSheet>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  const goodsCost = parseAmount(input.goodsCost);
  const freightCost = parseAmount(input.freightCost);
  const taxCost = parseAmount(input.taxCost);
  const otherCost = parseAmount(input.otherCost);
  if (
    goodsCost === null ||
    freightCost === null ||
    taxCost === null ||
    otherCost === null
  ) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "成本金额必须为非负数",
    };
  }

  const marginRaw = Number(input.targetMargin);
  if (!Number.isFinite(marginRaw) || marginRaw < 0 || marginRaw > 0.9) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "目标毛利率必须在 0% 到 90% 之间",
    };
  }
  const targetMargin = round2(marginRaw);

  try {
    const actor = await resolveActor(input.actorId);

    return await prisma.$transaction(async (tx) => {
      const opportunity = await tx.opportunity.findUnique({
        where: { id: opportunityId },
      });
      if (!opportunity) {
        return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
      }

      const pending = await tx.approval.findFirst({
        where: { opportunityId, type: "FINAL_PRICE", status: "PENDING" },
        select: { id: true },
      });
      if (pending) {
        return {
          ok: false,
          code: "APPROVAL_PENDING",
          error: "核价审批中，不能修改最终确认卡",
        };
      }

      const quote = await loadSelectedQuote(
        tx,
        opportunityId,
        opportunity.selectedQuoteId,
      );
      const previous = readCostJson(opportunity.costJson);
      const parts = { goodsCost, freightCost, taxCost, otherCost };

      // 金额没变则保留原签署；改过金额需重新签署。
      const keepSignature = isSameCostInput(previous, parts, targetMargin);
      const next = buildCostJson(parts, targetMargin, {
        signedAt: keepSignature ? previous?.signedAt ?? null : null,
        signedBy: keepSignature ? previous?.signedBy ?? null : null,
      });

      const now = new Date();
      await tx.opportunity.update({
        where: { id: opportunityId },
        data: {
          costJson: stringifyJson(next),
          updatedAt: now,
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "cost.save",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `保存最终确认卡：落地成本 ${next.landedCost} 元，建议报价 ${next.suggestedPrice} 元`,
          before: previous,
          after: next,
        },
        tx,
      );

      return { ok: true, data: buildCostSheet(opportunityId, quote, next) };
    });
  } catch (error) {
    console.error("[saveCost] 保存最终确认卡失败", error);
    return { ok: false, error: "最终确认卡保存失败，请稍后重试" };
  }
}

/**
 * 签署最终确认卡：signCost({ opportunityId })
 * - 必须已定商且落地成本 > 0；
 * - 写入 signedAt / signedBy；
 * - SUPPLIER_SELECTED 自动连推 VERIFIED → PRICED，已在 PRICED 幂等；
 * - 每次签署写 operation_log（cost.sign），阶段流转各自再写日志。
 */
export async function signCost(
  input: SignCostInput,
): Promise<ActionResult<SignCostResult>> {
  const opportunityId = pickId(input, "opportunityId");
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
      if (opportunity.selectedQuoteId === null) {
        return {
          ok: false,
          code: "GATE_BLOCKED",
          error: "还没有选定供应商报价，请先完成定商",
        };
      }

      const quote = await loadSelectedQuote(
        tx,
        opportunityId,
        opportunity.selectedQuoteId,
      );
      if (!quote) {
        return {
          ok: false,
          code: "NOT_FOUND",
          error: "选定的报价不存在，请重新定商",
        };
      }

      const stored = readCostJson(opportunity.costJson);
      const groupedQuotes = await tx.supplierQuote.findMany({
        where: { opportunityId },
        include: { supplier: { select: { name: true } } },
      });
      const grouped = costFromSelections(
        readInquiryGroups(opportunity.inquiryGroupsJson),
        readGroupSelections(opportunity.groupSelectionsJson),
        groupedQuotes.map((item) => ({
          id: item.id.toString(),
          supplierId: item.supplierId.toString(),
          supplierName: item.supplier.name,
          goodsCost: decimalToNumber(item.goodsCost) ?? 0,
          freightCost: decimalToNumber(item.freightCost) ?? 0,
          taxCost: decimalToNumber(item.taxCost) ?? 0,
          otherCost: decimalToNumber(item.otherCost) ?? 0,
          items: readQuoteItems(item.items),
        })),
      );
      const initialized =
        stored ??
        buildCostJson(
          grouped ?? {
            goodsCost: decimalToNumber(quote.goodsCost) ?? 0,
            freightCost: decimalToNumber(quote.freightCost) ?? 0,
            taxCost: decimalToNumber(quote.taxCost) ?? 0,
            otherCost: decimalToNumber(quote.otherCost) ?? 0,
          },
          DEFAULT_TARGET_MARGIN,
        );

      if (initialized.landedCost <= 0) {
        return {
          ok: false,
          code: "GATE_BLOCKED",
          error: "最终确认卡落地成本为 0，请先填写成本",
        };
      }

      const now = new Date();
      const signedAt = initialized.signedAt ?? now.toISOString();
      const signedBy = initialized.signedBy ?? actor.name;
      const landedCost = computeLandedCost(initialized);
      const signedCost: CostJson = {
        ...initialized,
        landedCost,
        suggestedPrice: computeSuggestedPrice(landedCost, initialized.targetMargin),
        signedAt,
        signedBy,
      };

      await tx.opportunity.update({
        where: { id: opportunityId },
        data: {
          costJson: stringifyJson(signedCost),
          // 签署后最终投标价以建议报价为准，避免把成本价当投标价
          bidPrice: signedCost.suggestedPrice,
          updatedAt: now,
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "cost.sign",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `签署最终确认卡：落地成本 ${landedCost} 元，建议报价 ${signedCost.suggestedPrice} 元`,
          before: stored,
          after: signedCost,
        },
        tx,
      );

      let stage = opportunity.stage as Stage;
      if (stage === "SUPPLIER_SELECTED") {
        const verified = await applyTransition(
          tx,
          actor,
          opportunityId,
          "VERIFIED",
          null,
        );
        if (!verified.ok) return verified;
        stage = verified.data.stage;
      }
      if (stage === "VERIFIED") {
        const priced = await applyTransition(tx, actor, opportunityId, "PRICED", null);
        if (!priced.ok) return priced;
        stage = priced.data.stage;
      }

      return { ok: true, data: { stage, signedAt } };
    });
  } catch (error) {
    console.error("[signCost] 签署最终确认卡失败", error);
    return { ok: false, error: "最终确认卡签署失败，请稍后重试" };
  }
}

/**
 * 提交最终核价审批：由业务/寻源提交，投标负责人审批。
 * 不直接签署，不推进到 PRICED；审批通过后由 approval.ts 完成签署与定价。
 */
export async function submitCostForApproval(input: {
  opportunityId: unknown;
  actorId?: unknown;
}): Promise<ActionResult<{ approvalId: string; stage: Stage }>> {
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
        return { ok: false, code: "NOT_FOUND", error: "商机不存在" };
      }
      if (!opportunity.selectedQuoteId) {
        return { ok: false, code: "GATE_BLOCKED", error: "还没有选定供应商报价" };
      }

      const missingSuppliers = await suppliersMissingPhotos(tx, opportunity);
      if (missingSuppliers.length > 0) {
        const alreadyPending = await tx.approval.findFirst({
          where: { opportunityId, type: "FINAL_PRICE", status: "PENDING" },
          select: { id: true },
        });
        if (!alreadyPending) {
          const names = missingSuppliers.map((item) => item.name).join("、");
          return {
            ok: false,
            code: "MISSING_SUPPLIER_PHOTOS",
            error: `请先为 ${names} 上传营业执照或其他图片，至少一张后再提交审批`,
            missingSuppliers,
          };
        }
      }

      let cost = readCostJson(opportunity.costJson);
      let groupedSupplierName: string | null = null;
      const groups = readInquiryGroups(opportunity.inquiryGroupsJson);
      const selections = readGroupSelections(opportunity.groupSelectionsJson);
      if ((!cost || cost.landedCost <= 0) && selectionsComplete(groups, selections)) {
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
        if (priced && priced.landedCost > 0) {
          cost = buildCostJson(
            {
              goodsCost: priced.goodsCost,
              freightCost: priced.freightCost,
              taxCost: priced.taxCost,
              otherCost: priced.otherCost,
            },
            DEFAULT_TARGET_MARGIN,
          );
          groupedSupplierName = priced.supplierName;
          await tx.opportunity.update({
            where: { id: opportunityId },
            data: { costJson: stringifyJson(cost), updatedAt: new Date() },
          });
        }
      }
      if ((!cost || cost.landedCost <= 0) && opportunity.selectedQuoteId) {
        const selected = await tx.supplierQuote.findFirst({
          where: { id: opportunity.selectedQuoteId, opportunityId },
          include: { supplier: { select: { name: true } } },
        });
        if (selected) {
          const parts = {
            goodsCost: decimalToNumber(selected.goodsCost) ?? 0,
            freightCost: decimalToNumber(selected.freightCost) ?? 0,
            taxCost: decimalToNumber(selected.taxCost) ?? 0,
            otherCost: decimalToNumber(selected.otherCost) ?? 0,
          };
          if (parts.goodsCost + parts.freightCost + parts.taxCost + parts.otherCost > 0) {
            cost = buildCostJson(parts, DEFAULT_TARGET_MARGIN);
            groupedSupplierName = selected.supplier.name;
            await tx.opportunity.update({
              where: { id: opportunityId },
              data: { costJson: stringifyJson(cost), updatedAt: new Date() },
            });
          }
        }
      }
      if (!cost || cost.landedCost <= 0) {
        return { ok: false, code: "NO_COST", error: "请先保存最终确认卡再提交核价" };
      }
      if (cost.signedAt) {
        return { ok: false, code: "ALREADY_SIGNED", error: "最终确认卡已签署，无需重复提交" };
      }

      const pending = await tx.approval.findFirst({
        where: {
          opportunityId,
          type: "FINAL_PRICE",
          status: "PENDING",
        },
        orderBy: { id: "desc" },
      });
      if (pending) {
        return {
          ok: true,
          data: {
            approvalId: pending.id.toString(),
            stage: opportunity.stage as Stage,
          },
        };
      }

      let stage = opportunity.stage as Stage;
      if (!["SUPPLIER_SELECTED", "VERIFIED"].includes(stage)) {
        return {
          ok: false,
          code: "INVALID_STAGE",
          error: "当前阶段不能提交核价，请先完成定商",
        };
      }

      if (stage === "SUPPLIER_SELECTED") {
        const verified = await applyTransition(
          tx,
          actor,
          opportunityId,
          "VERIFIED",
          null,
        );
        if (!verified.ok) return verified;
        stage = verified.data.stage;
      }

      const quote = await loadSelectedQuote(
        tx,
        opportunityId,
        opportunity.selectedQuoteId,
      );

      const approval = await tx.approval.create({
        data: {
          opportunityId,
          type: "FINAL_PRICE",
          status: "PENDING",
          requestedBy: actor.id,
          requestedByName: actor.name,
          payloadJson: stringifyJson({
            cost,
            supplierName: groupedSupplierName ?? quote?.supplier.name ?? null,
          }),
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "cost.submit_approval",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `提交最终核价审批：${opportunity.title}`,
          before: { stage: opportunity.stage },
          after: {
            stage,
            approvalId: approval.id,
            landedCost: cost.landedCost,
            suggestedPrice: cost.suggestedPrice,
          },
        },
        tx,
      );

      return {
        ok: true,
        data: { approvalId: approval.id.toString(), stage },
      };
    });
  } catch (error) {
    console.error("[submitCostForApproval] 提交核价失败", error);
    return { ok: false, error: "提交核价审批失败，请稍后重试" };
  }
}

/** 选定组合里的供应商，图片列表为空则不能提交审批。 */
async function suppliersMissingPhotos(
  tx: DbClient,
  opportunity: {
    selectedQuoteId: number | null;
    groupSelectionsJson: string | null;
  },
): Promise<Array<{ id: string; name: string }>> {
  const supplierIds = new Set<number>();
  for (const selection of readGroupSelections(opportunity.groupSelectionsJson)) {
    const supplierId = Number(selection.supplierId);
    if (Number.isInteger(supplierId) && supplierId > 0) supplierIds.add(supplierId);
  }
  if (supplierIds.size === 0) {
    const quoteIds = readGroupSelections(opportunity.groupSelectionsJson)
      .map((item) => Number(item.quoteId))
      .filter((id) => Number.isInteger(id) && id > 0);
    if (quoteIds.length > 0) {
      const quotes = await tx.supplierQuote.findMany({
        where: { id: { in: quoteIds } },
        select: { supplierId: true },
      });
      for (const quote of quotes) supplierIds.add(quote.supplierId);
    }
  }
  if (supplierIds.size === 0 && opportunity.selectedQuoteId) {
    const quote = await tx.supplierQuote.findUnique({
      where: { id: opportunity.selectedQuoteId },
      select: { supplierId: true },
    });
    if (quote) supplierIds.add(quote.supplierId);
  }
  if (supplierIds.size === 0) return [];

  const rows = await tx.supplier.findMany({
    where: { id: { in: [...supplierIds] } },
    select: { id: true, name: true, photos: true },
  });
  return rows
    .filter((row) => !readSupplierPhotos(row.photos).some((photo) => photo.path.trim()))
    .map((row) => ({ id: row.id.toString(), name: row.name }));
}
