"use server";

import { prisma } from "../db";
import { effectiveTenderCode } from "../tender-title";
import { daysLeft, decimalToNumber, idToString, pickId } from "../convert";
import { isEffectiveQuote, isTerminal, stageLabel } from "../flow";
import { regionName } from "../dictionaries";
import { resolveCategoryName } from "../category-dict";
import {
  costFromSelections,
  readGroupSelections,
  readInquiryGroups,
  stitchSelectedItems,
} from "../group-quote";
import {
  deriveRequirements,
  normalizeRequirements,
  readFiles,
  readNoticeStatus,
  readParsed,
  readQuoteItems,
  withDeadlineFallback,
} from "../mappers";
import type {
  ActionResult,
  AdvanceToSourcingInput,
  IdInput,
  OpportunityDetail,
  ParsedNotice,
  RequirementDraft,
  RequirementLine,
  SelectedQuoteBrief,
  Stage,
  TransitionInput,
  TransitionResult,
} from "../types";
import { stringifyJson } from "../json";
import { readMaterialTable } from "../material-table";
import { readBidDocumentSpec } from "../bid-document-spec";
import { resolveActor, writeLog } from "./log";
import { applyTransition } from "./opportunity-core";

/** 金额只在服务端算：单价 × 数量，保留 2 位。 */
function calcAmount(unitPrice: number | null, qty: number): number | null {
  if (unitPrice === null) return null;
  return Math.round(unitPrice * qty * 100) / 100;
}

function withAmounts(lines: RequirementLine[]): RequirementLine[] {
  return lines.map((line) => ({
    ...line,
    amount: calcAmount(line.unitPrice ?? null, line.qty),
  }));
}

/** 商机详情：getOpportunity({ id }) */
export async function getOpportunity(
  input: { id: IdInput } | IdInput,
): Promise<ActionResult<OpportunityDetail>> {
  try {
    const id = pickId(input, "id");
    if (id === null) {
      return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
    }

    const row = await prisma.opportunity.findUnique({
      where: { id },
      include: {
        owner: true,
        quotes: {
          include: { supplier: true },
          orderBy: [{ finalCost: "asc" }, { id: "asc" }],
        },
      },
    });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const parsed = withDeadlineFallback(readParsed(row.parsedJson), row.bidDeadline);
    const noticeStatus = readNoticeStatus(row.parsedJson);
    const validQuoteCount = row.quotes.filter((quote) =>
      isEffectiveQuote(quote.status),
    ).length;

    const selectedRow =
      row.quotes.find(
        (quote) => row.selectedQuoteId !== null && quote.id === row.selectedQuoteId,
      ) ?? row.quotes.find((quote) => quote.isSelected);

    const inquiryGroups = readInquiryGroups(row.inquiryGroupsJson);
    const groupSelections = readGroupSelections(row.groupSelectionsJson);
    const selectionQuotes = row.quotes.map((quote) => ({
      id: quote.id.toString(),
      supplierId: quote.supplierId.toString(),
      supplierName: quote.supplier.name,
      goodsCost: decimalToNumber(quote.goodsCost) ?? 0,
      freightCost: decimalToNumber(quote.freightCost) ?? 0,
      taxCost: decimalToNumber(quote.taxCost) ?? 0,
      otherCost: decimalToNumber(quote.otherCost) ?? 0,
      items: readQuoteItems(quote.items),
    }));
    const groupedCost = costFromSelections(inquiryGroups, groupSelections, selectionQuotes);

    const selectedQuote: SelectedQuoteBrief | null = groupedCost
      ? {
          id: groupedCost.quoteId,
          supplierId: groupedCost.supplierId,
          supplierName: groupedCost.supplierName,
          finalCost: groupedCost.landedCost,
          quotedTotal: groupedCost.goodsCost,
          items: stitchSelectedItems(inquiryGroups, groupSelections, selectionQuotes),
        }
      : selectedRow
        ? {
            id: selectedRow.id.toString(),
            supplierId: selectedRow.supplierId.toString(),
            supplierName: selectedRow.supplier.name,
            finalCost: decimalToNumber(selectedRow.finalCost) ?? 0,
            quotedTotal:
              decimalToNumber(selectedRow.quotedTotal) ??
              decimalToNumber(selectedRow.finalCost) ??
              0,
            items: readQuoteItems(selectedRow.items),
          }
        : null;

    const caseNo =
      parsed?.notice?.caseNo ??
      (row.projectCode && row.projectCode.startsWith("BID-")
        ? row.projectCode
        : null);

    const categoryLabel = await resolveCategoryName(row.categoryCode);
    const detail: OpportunityDetail = {
      id: row.id.toString(),
      title: row.title,
      projectCode: row.projectCode,
      tenderCode: effectiveTenderCode(row),
      caseNo,
      externalId: row.externalId,
      source: row.source,
      sourceUrl: row.sourceUrl,
      purchaser: row.purchaser,
      agency: row.agency,
      regionCode: row.regionCode,
      regionName: regionName(row.regionCode),
      categoryCode: row.categoryCode,
      categoryName: categoryLabel,
      budgetAmount: decimalToNumber(row.budgetAmount),
      bidDeadline: row.bidDeadline ? row.bidDeadline.toISOString() : null,
      daysLeft: daysLeft(row.bidDeadline),
      publishAt: row.publishAt ? row.publishAt.toISOString() : null,
      stage: row.stage as Stage,
      stageLabel: stageLabel(row.stage),
      noticeStatus,
      classification: parsed?.classification ?? null,
      confidence: parsed?.confidence ?? decimalToNumber(row.parseConfidence),
      files: readFiles(row.files),
      parsed,
      requirements: deriveRequirements(parsed),
      ownerId: idToString(row.ownerId),
      ownerName: row.owner?.displayName ?? null,
      nextDueAt: row.nextDueAt ? row.nextDueAt.toISOString() : null,
      selectedQuoteId: groupedCost
        ? groupedCost.quoteId
        : idToString(row.selectedQuoteId),
      selectedQuote,
      inquiryGroups: inquiryGroups.map((group) => ({
        groupId: group.groupId,
        groupName: group.groupName,
        supplierIds: group.supplierIds,
      })),
      groupSelections,
      materialTable: readMaterialTable(row.materialTableJson),
      quoteColumns:
        readBidDocumentSpec(row.bidDocumentSpecJson, row.id.toString())
          ?.quoteTable?.columns ?? [],
      bidPrice: decimalToNumber(row.bidPrice),
      quoteCount: row.quotes.length,
      validQuoteCount,
      remark: row.remark,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };

    return { ok: true, data: detail };
  } catch (error) {
    console.error("[getOpportunity] 查询商机详情失败", error);
    return { ok: false, error: "商机详情加载失败，请稍后重试" };
  }
}

/**
 * 更新需求行：updateRequirements({ opportunityId, lines })
 * 需求行存于 parsed_json.requirements（不新增表），金额由服务端重算。
 */
export async function updateRequirements(input: {
  opportunityId: IdInput;
  lines: RequirementDraft[];
  actorId?: IdInput;
}): Promise<ActionResult<{ opportunityId: string }>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  if (!Array.isArray(input.lines)) {
    return { ok: false, code: "INVALID_INPUT", error: "需求行格式不正确" };
  }

  const normalized = withAmounts(normalizeRequirements(input.lines));
  if (input.lines.length > 0 && normalized.length === 0) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "需求行缺少名称或规格，请补全后再保存",
    };
  }

  try {
    const actor = await resolveActor(input.actorId);

    return await prisma.$transaction(async (tx) => {
      const row = await tx.opportunity.findUnique({ where: { id: opportunityId } });
      if (!row) {
        return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
      }

      const parsed = readParsed(row.parsedJson);
      const previous = deriveRequirements(parsed);
      const baseParsed: ParsedNotice = parsed ?? {
        classification: "UNKNOWN",
        fields: {},
        missing: [],
      };
      const nextParsed: ParsedNotice = {
        ...baseParsed,
        requirements: normalized,
      };

      const now = new Date();
      await tx.opportunity.update({
        where: { id: opportunityId },
        data: {
          parsedJson: stringifyJson(nextParsed),
          updatedAt: now,
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "opportunity.update_requirements",
          bizType: "OPPORTUNITY",
          bizId: row.id,
          summary: `更新需求行：共 ${normalized.length} 行`,
          before: { requirements: previous },
          after: { requirements: normalized },
        },
        tx,
      );

      return { ok: true, data: { opportunityId: row.id.toString() } };
    });
  } catch (error) {
    console.error("[updateRequirements] 更新需求行失败", error);
    return { ok: false, error: "需求行保存失败，请稍后重试" };
  }
}

// ------------------------------------------------------------
// 状态流转（内核见 opportunity-core.ts，供 cost.ts 同事务复用）
// ------------------------------------------------------------

/** 通用阶段流转：transition({ opportunityId, to, reason? }) */
export async function transition(
  input: TransitionInput,
): Promise<ActionResult<TransitionResult>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  if (!input.to) {
    return { ok: false, code: "INVALID_INPUT", error: "目标阶段不能为空" };
  }

  try {
    const actor = await resolveActor(input.actorId);
    return await prisma.$transaction((tx) =>
      applyTransition(tx, actor, opportunityId, input.to, input.reason ?? null),
    );
  } catch (error) {
    console.error("[transition] 阶段流转失败", error);
    return { ok: false, error: "阶段流转失败，请稍后重试" };
  }
}

/**
 * 便捷推进：advanceToSourcing({ opportunityId })
 * NEW → SHORTLISTED → SOURCING，每步写日志；已过 SOURCING 则幂等返回当前阶段。
 */
export async function advanceToSourcing(
  input: AdvanceToSourcingInput,
): Promise<ActionResult<TransitionResult>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const actor = await resolveActor(input.actorId);
    return await prisma.$transaction(async (tx) => {
      const row = await tx.opportunity.findUnique({ where: { id: opportunityId } });
      if (!row) {
        return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
      }

      let stage = row.stage as Stage;
      if (isTerminal(stage)) {
        return {
          ok: false,
          code: "INVALID_STAGE",
          error: "当前商机已结束，不能发起询价",
        };
      }
      if (stage === "NEW") {
        const step = await applyTransition(tx, actor, opportunityId, "SHORTLISTED", null);
        if (!step.ok) return step;
        stage = step.data.stage;
      }
      if (stage === "SHORTLISTED") {
        const step = await applyTransition(tx, actor, opportunityId, "SOURCING", null);
        if (!step.ok) return step;
        stage = step.data.stage;
      }
      return { ok: true, data: { stage } };
    });
  } catch (error) {
    console.error("[advanceToSourcing] 推进询价失败", error);
    return { ok: false, error: "推进询价失败，请稍后重试" };
  }
}
