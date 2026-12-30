"use server";

/**
 * 审批中心：立项审批 + 最终核价审批。
 * 投标负责人、部门负责人或管理员可以审批。
 */
import type { Prisma } from "@prisma/client";

import { prisma } from "../db";
import { requireBidLead } from "../authz";
import { decimalToNumber, pickId, shanghaiYmd } from "../convert";
import { regionName } from "../dictionaries";
import { loadCategoryNameMap } from "../category-dict";
import { nextDueFor } from "../flow";
import { stringifyJson, parseJson } from "../json";
import { readMaterialTable } from "../material-table";
import {
  mapQuoteSummary,
  normalizeRequirements,
  readFiles,
  readParsed,
  readQuoteItems,
} from "../mappers";
import {
  readGroupSelections,
  readInquiryGroups,
  stitchSelectedItems,
} from "../group-quote";
import {
  buildCostJson,
  computeSuggestedPrice,
  isValidMargin,
  readCostJson,
  toMoney,
  type CostJson,
} from "../cost";
import { readMarginAdvice } from "../margin-advice";
import type {
  ActionResult,
  ApprovalListItem,
  ApprovalStatus,
  ListApprovalsParams,
  ListResult,
  ParsedNotice,
  QuoteItem,
  ReopenFinalPriceApprovalInput,
  ReopenFinalPriceApprovalResult,
  Stage,
} from "../types";
import { writeLog } from "./log";
import { applyTransition } from "./opportunity-core";

async function nextCaseNo(tx: Prisma.TransactionClient): Promise<string> {
  const prefix = `BID-${shanghaiYmd(new Date())}-`;
  const last = await tx.opportunity.findFirst({
    where: { projectCode: { startsWith: prefix } },
    orderBy: { projectCode: "desc" },
    select: { projectCode: true },
  });
  const sequence = last?.projectCode
    ? Number(last.projectCode.slice(prefix.length)) + 1
    : 1;
  return `${prefix}${String(Number.isFinite(sequence) ? sequence : 1).padStart(4, "0")}`;
}

export async function listApprovals(
  input: ListApprovalsParams,
): Promise<ActionResult<ListResult<ApprovalListItem>>> {
  const guard = await requireBidLead(input.actorId);
  if (!guard.ok) return guard;

  try {
    const page = Math.max(1, Math.trunc(Number(input.page ?? 1)) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Math.trunc(Number(input.pageSize ?? 20)) || 20),
    );
    const where: Prisma.ApprovalWhereInput = {};
    if (input.type && input.type !== "ALL") where.type = input.type;
    where.status =
      input.status && input.status !== "ALL" ? input.status : "PENDING";

    const [total, rows] = await prisma.$transaction([
      prisma.approval.count({ where }),
      prisma.approval.findMany({
        where,
        include: {
          opportunity: {
            select: {
              title: true,
              purchaser: true,
              marginAdviceJson: true,
              projectCode: true,
              tenderCode: true,
              regionCode: true,
              categoryCode: true,
              publishAt: true,
              bidDeadline: true,
              files: true,
              rawText: false,
              parsedJson: true,
              materialTableJson: true,
              selectedQuoteId: true,
              costJson: true,
              inquiryGroupsJson: true,
              groupSelectionsJson: true,
              quotes: {
                include: { supplier: { select: { id: true, name: true } } },
              },
            },
          },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const categoryNameMap = await loadCategoryNameMap();
    return {
      ok: true,
      data: {
        items: rows.map((row) => {
          const payload = parseJson<unknown>(row.payloadJson, null);
          const payloadRecord =
            payload && typeof payload === "object"
              ? (payload as Record<string, unknown>)
              : {};
          const opportunity = row.opportunity;
          let rawInfo: ApprovalListItem["rawInfo"] = null;

          if (row.type === "FINAL_PRICE") {
            const parsed = readParsed(opportunity.parsedJson);
            const parsedFields = parsed?.fields ?? {};
            const fields: Record<string, string> = {};
            for (const [key, value] of Object.entries(parsedFields)) {
              if (value === null || value === undefined || value === "") continue;
              fields[key] = String(value);
            }
            const material = readMaterialTable(opportunity.materialTableJson);
            const requirements = normalizeRequirements(parsed?.requirements ?? []);
            const productColumns =
              material?.columns ?? ["序号", "产品名称", "规格型号", "单位", "数量", "备注"];
            const productRows = material
              ? material.rows.slice(0, 500)
              : requirements.slice(0, 500).map((line) => [
                  String(line.lineNo),
                  line.name,
                  line.spec || "",
                  line.unit || "",
                  String(line.qty ?? 0),
                  line.remark || "",
                ]);

            const groups = readInquiryGroups(opportunity.inquiryGroupsJson);
            const selections = readGroupSelections(opportunity.groupSelectionsJson);
            const quoteInputs = opportunity.quotes.map((quote) => ({
              id: quote.id.toString(),
              supplierId: quote.supplierId.toString(),
              supplierName: quote.supplier.name,
              goodsCost: decimalToNumber(quote.goodsCost) ?? 0,
              freightCost: decimalToNumber(quote.freightCost) ?? 0,
              taxCost: decimalToNumber(quote.taxCost) ?? 0,
              otherCost: decimalToNumber(quote.otherCost) ?? 0,
              items: readQuoteItems(quote.items),
            }));
            let quoteItems: QuoteItem[] = [];
            let supplierNames: string[] = [];
            if (groups.length > 0 && selections.length > 0) {
              quoteItems = stitchSelectedItems(groups, selections, quoteInputs);
              supplierNames = [
                ...new Set(selections.map((item) => item.supplierName).filter(Boolean)),
              ];
            } else {
              const selected = opportunity.quotes.find(
                (quote) =>
                  quote.isSelected ||
                  (opportunity.selectedQuoteId !== null &&
                    quote.id === opportunity.selectedQuoteId),
              );
              if (selected) {
                quoteItems = readQuoteItems(selected.items);
                supplierNames = [selected.supplier.name];
              }
            }
            const fallbackSupplier =
              typeof payloadRecord.supplierName === "string"
                ? payloadRecord.supplierName
                : null;
            const quoteInfo =
              supplierNames.length > 0 || quoteItems.length > 0
                ? {
                    supplierName:
                      supplierNames.join("、") || fallbackSupplier,
                    groups: selections.map((item) => ({
                      groupName: item.groupName,
                      supplierName: item.supplierName,
                      amount: item.amount,
                    })),
                    items: quoteItems,
                  }
                : null;

            const payloadCost =
              payloadRecord.cost && typeof payloadRecord.cost === "object"
                ? (payloadRecord.cost as Record<string, unknown>)
                : null;
            const storedCost = readCostJson(opportunity.costJson);
            const payloadLandedCost = Number(payloadCost?.landedCost) || 0;
            const payloadTargetMargin = Number(payloadCost?.targetMargin) || 0;
            const priceInfo = payloadCost
              ? {
                  goodsCost: Number(payloadCost.goodsCost) || 0,
                  freightCost: Number(payloadCost.freightCost) || 0,
                  taxCost: Number(payloadCost.taxCost) || 0,
                  otherCost: Number(payloadCost.otherCost) || 0,
                  landedCost: payloadLandedCost,
                  targetMargin: payloadTargetMargin,
                  suggestedPrice: computeSuggestedPrice(
                    payloadLandedCost,
                    payloadTargetMargin,
                  ),
                }
              : storedCost
                ? {
                    goodsCost: storedCost.goodsCost,
                    freightCost: storedCost.freightCost,
                    taxCost: storedCost.taxCost,
                    otherCost: storedCost.otherCost,
                    landedCost: storedCost.landedCost,
                    targetMargin: storedCost.targetMargin,
                    suggestedPrice: storedCost.suggestedPrice,
                  }
                : null;

            const selectedGroupNames = new Map<string, string[]>();
            for (const selection of selections) {
              const list = selectedGroupNames.get(selection.quoteId) ?? [];
              list.push(selection.groupName);
              selectedGroupNames.set(selection.quoteId, list);
            }
            const selectedIds = new Set<string>([
              ...selections.map((item) => item.quoteId),
              ...(opportunity.selectedQuoteId !== null
                ? [opportunity.selectedQuoteId.toString()]
                : []),
            ]);
            const rawQuotes = opportunity.quotes
              .filter((quote) => quote.status !== "DRAFT")
              .map((quote) => {
                const summary = mapQuoteSummary(quote);
                return {
                  id: summary.id,
                  supplierId: summary.supplierId,
                  supplierName: summary.supplierName,
                  quotedTotal: summary.quotedTotal,
                  finalCost: summary.finalCost,
                  goodsCost: summary.goodsCost,
                  freightCost: summary.freightCost,
                  taxCost: summary.taxCost,
                  otherCost: summary.otherCost,
                  taxIncluded: summary.taxIncluded ?? null,
                  status: summary.status,
                  isSelected: selectedIds.has(summary.id) || summary.isSelected,
                  selectedGroups: selectedGroupNames.get(summary.id) ?? [],
                  submittedForReview: true,
                  items: summary.items.map((item) => ({
                    lineNo: item.lineNo,
                    name: item.name,
                    spec: item.spec,
                    unit: item.unit,
                    qty: item.qty,
                    unitPrice: item.unitPrice,
                    taxFactoryPrice: item.taxFactoryPrice,
                    taxFreightFee: item.taxFreightFee,
                    taxArrivalPrice: item.taxArrivalPrice,
                    taxIncluded: item.taxIncluded,
                    taxRate: item.taxRate,
                    amount: item.amount,
                    remark: item.remark,
                    brand: item.brand,
                    deliveryDate: item.deliveryDate,
                    groupName: item.groupName ?? null,
                  })),
                };
              });

            rawInfo = {
              tender: {
                title: opportunity.title,
                purchaser: opportunity.purchaser,
                tenderCode: opportunity.tenderCode,
                projectCode: opportunity.projectCode,
                regionName: regionName(opportunity.regionCode),
                categoryName: opportunity.categoryCode
                  ? categoryNameMap.get(opportunity.categoryCode) ?? null
                  : null,
                publishAt: opportunity.publishAt
                  ? opportunity.publishAt.toISOString()
                  : null,
                bidDeadline: opportunity.bidDeadline
                  ? opportunity.bidDeadline.toISOString()
                  : null,
                fields,
                productColumns,
                productRows,
                files: readFiles(opportunity.files).map((file) => ({
                  name: file.name,
                  path: file.path,
                  size: file.size,
                })),
              },
              quote: quoteInfo,
              quotes: rawQuotes,
              price: priceInfo,
            };
          }

          return {
            id: row.id.toString(),
            opportunityId: row.opportunityId.toString(),
            type: row.type as ApprovalListItem["type"],
            status: row.status as ApprovalStatus,
            title: row.opportunity.title,
            purchaser: row.opportunity.purchaser,
            requestedByName: row.requestedByName,
            createdAt: row.createdAt.toISOString(),
            decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
            decisionNote: row.decisionNote,
            marginAdviceReason:
              readMarginAdvice(row.opportunity.marginAdviceJson)?.reason ?? null,
            rawInfo,
            payload,
          };
        }),
        total,
      },
    };
  } catch (error) {
    console.error("[listApprovals] 查询审批失败", error);
    return { ok: false, error: "审批列表加载失败，请稍后重试" };
  }
}

export async function approveApproval(input: {
  approvalId: unknown;
  actorId: unknown;
  note?: string;
  /** 负责人更正后的成本数据；传入时直接按更正数据通过审批 */
  cost?: {
    goodsCost: number;
    freightCost: number;
    taxCost: number;
    otherCost: number;
    targetMargin: number;
  };
}): Promise<ActionResult<{ opportunityId: string; stage?: Stage }>> {
  const guard = await requireBidLead(input.actorId);
  if (!guard.ok) return guard;
  const approvalId = pickId(input.approvalId, "approvalId");
  if (approvalId === null) {
    return { ok: false, code: "INVALID_ID", error: "审批 ID 不合法" };
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const approval = await tx.approval.findUnique({
        where: { id: approvalId },
        include: { opportunity: true },
      });
      if (!approval) {
        return { ok: false, code: "NOT_FOUND", error: "审批不存在" };
      }
      if (approval.status !== "PENDING") {
        return { ok: false, code: "ALREADY_DECIDED", error: "该审批已处理" };
      }
      if (approval.requestedBy === guard.actor.id && approval.type !== "FINAL_PRICE") {
        return {
          ok: false,
          code: "SELF_APPROVAL",
          error: "不能审批自己提交的申请",
        };
      }

      const now = new Date();
      const opportunity = approval.opportunity;

      if (approval.type === "PROJECT_CREATE") {
        let caseNo =
          opportunity.projectCode?.startsWith("BID-")
            ? opportunity.projectCode
            : await nextCaseNo(tx);
        const parsed = readParsed(opportunity.parsedJson);
        const nextParsed: ParsedNotice = {
          ...(parsed ?? { classification: "UNKNOWN", fields: {}, missing: [] }),
          notice: {
            ...(parsed?.notice ?? {}),
            status: "PROJECT_CREATED",
            caseNo,
            convertedAt: now.toISOString(),
            convertedBy: guard.actor.displayName,
          },
        };
        await tx.opportunity.update({
          where: { id: opportunity.id },
          data: {
            projectCode: caseNo,
            stage: "SHORTLISTED",
            ownerId: approval.requestedBy ?? opportunity.ownerId,
            nextDueAt: nextDueFor("SHORTLISTED", now),
            parsedJson: stringifyJson(nextParsed),
            updatedAt: now,
          },
        });
        await tx.approval.update({
          where: { id: approval.id },
          data: {
            status: "APPROVED",
            decidedBy: guard.actor.id,
            decidedByName: guard.actor.displayName,
            decidedAt: now,
            decisionNote: input.note ?? null,
          },
        });
        await writeLog(
          {
            userId: guard.actor.id,
            userName: guard.actor.displayName,
            action: "approval.project_approved",
            bizType: "OPPORTUNITY",
            bizId: opportunity.id,
            summary: `立项审批通过：${opportunity.title}`,
            before: { noticeStatus: "PROJECT_PENDING", projectCode: opportunity.projectCode },
            after: { noticeStatus: "PROJECT_CREATED", projectCode: caseNo, stage: "SHORTLISTED" },
          },
          tx,
        );
        return {
          ok: true,
          data: { opportunityId: opportunity.id.toString(), stage: "SHORTLISTED" as Stage },
        };
      }

      if (approval.type === "FINAL_PRICE") {
        const payload = parseJson<{ cost?: unknown }>(approval.payloadJson, {});
        const originalCost =
          readCostJson(
            payload && typeof payload === "object" && "cost" in payload
              ? stringifyJson((payload as { cost?: unknown }).cost)
              : opportunity.costJson,
          ) ?? readCostJson(opportunity.costJson);
        const corrected = input.cost;
        if (!corrected && !originalCost) {
          return { ok: false, code: "NO_COST", error: "缺少最终确认卡，无法核价" };
        }

        let signed: CostJson;
        if (corrected) {
          if (!isValidMargin(corrected.targetMargin)) {
            return {
              ok: false,
              code: "INVALID_INPUT",
              error: "目标毛利率不能为负数",
            };
          }
          signed = buildCostJson(
            {
              goodsCost: toMoney(corrected.goodsCost),
              freightCost: toMoney(corrected.freightCost),
              taxCost: toMoney(corrected.taxCost),
              otherCost: toMoney(corrected.otherCost),
            },
            corrected.targetMargin,
            {
              signedAt: now.toISOString(),
              signedBy: guard.actor.displayName,
            },
          );
        } else {
          signed = {
            ...originalCost!,
            signedAt: now.toISOString(),
            signedBy: guard.actor.displayName,
          };
        }

        const alreadyAfterPrice = ["PRICED", "DOC_READY", "SUBMITTED", "WON", "LOST"].includes(
          opportunity.stage,
        );
        const nextStage: Stage = alreadyAfterPrice
          ? (opportunity.stage as Stage)
          : "PRICED";
        const decisionNote =
          input.note ?? (corrected ? "负责人更正后通过" : null);
        await tx.opportunity.update({
          where: { id: opportunity.id },
          data: {
            costJson: stringifyJson(signed),
            bidPrice: signed.suggestedPrice,
            updatedAt: now,
          },
        });
        await tx.approval.update({
          where: { id: approval.id },
          data: {
            status: "APPROVED",
            decidedBy: guard.actor.id,
            decidedByName: guard.actor.displayName,
            decidedAt: now,
            decisionNote,
          },
        });

        // 通过 applyTransition 推进阶段，统一写阶段日志与下次节点时间。
        if (!alreadyAfterPrice) {
          const applied = await applyTransition(
            tx,
            { id: guard.actor.id, name: guard.actor.displayName },
            opportunity.id,
            "PRICED",
            decisionNote,
          );
          if (!applied.ok) return applied;
        }

        await writeLog(
          {
            userId: guard.actor.id,
            userName: guard.actor.displayName,
            action: corrected
              ? "approval.price_corrected"
              : "approval.price_approved",
            bizType: "OPPORTUNITY",
            bizId: opportunity.id,
            summary: corrected
              ? `更正核价并通过：${opportunity.title}`
              : `最终核价通过：${opportunity.title}`,
            before: {
              stage: opportunity.stage,
              bidPrice: opportunity.bidPrice?.toString(),
              ...(corrected && originalCost ? { cost: originalCost } : {}),
            },
            after: {
              stage: nextStage,
              bidPrice: signed.suggestedPrice,
              ...(corrected ? { cost: signed } : {}),
            },
          },
          tx,
        );
        return {
          ok: true,
          data: {
            opportunityId: opportunity.id.toString(),
            stage: nextStage,
          },
        };
      }

      return { ok: false, code: "UNKNOWN_TYPE", error: "未知审批类型" };
    });
  } catch (error) {
    console.error("[approveApproval] 审批失败", error);
    return { ok: false, error: "审批失败，请稍后重试" };
  }
}

/**
 * 修改审批结果（撤回已通过的最终核价）：
 * - 仅 BID_LEAD / MANAGER / ADMIN，且阶段为 PRICED / DOC_READY、尚未完成投递；
 * - 复用最新一条 FINAL_PRICE 审批记录，重置为 PENDING；
 * - 清除最终确认卡签署、清空已生成报价文件、阶段回退到 VERIFIED；
 * - 历史通过 operation_log 留存（approval.price_reopened）。
 */
export async function reopenFinalPriceApproval(
  input: ReopenFinalPriceApprovalInput,
): Promise<ActionResult<ReopenFinalPriceApprovalResult>> {
  const guard = await requireBidLead(input?.actorId);
  if (!guard.ok) return guard;
  const opportunityId = pickId(input?.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  const reason = typeof input?.reason === "string" ? input.reason.trim() : "";
  if (!reason) {
    return { ok: false, code: "INVALID_INPUT", error: "请填写修改审批结果的原因" };
  }

  try {
    return await prisma.$transaction(
      async (tx): Promise<ActionResult<ReopenFinalPriceApprovalResult>> => {
        const opportunity = await tx.opportunity.findUnique({
          where: { id: opportunityId },
        });
        if (!opportunity) {
          return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
        }
        const fromStage = opportunity.stage as Stage;
        if (
          !["PRICED", "DOC_READY"].includes(fromStage) ||
          opportunity.bidAt
        ) {
          return {
            ok: false,
            code: "INVALID_STAGE",
            error: "只有已审批通过且尚未完成投递的项目，才能修改审批结果",
          };
        }
        const approval = await tx.approval.findFirst({
          where: { opportunityId, type: "FINAL_PRICE" },
          orderBy: [{ id: "desc" }],
        });
        if (!approval || approval.status !== "APPROVED") {
          return {
            ok: false,
            code: "INVALID_STAGE",
            error: "当前没有已通过的最终核价审批记录",
          };
        }

        const now = new Date();
        const oldPayload = parseJson<Record<string, unknown>>(
          approval.payloadJson,
          {},
        );
        const oldPayloadCost =
          oldPayload &&
          typeof oldPayload === "object" &&
          "cost" in oldPayload
            ? readCostJson(stringifyJson((oldPayload as { cost?: unknown }).cost))
            : null;
        const currentCost = readCostJson(opportunity.costJson) ?? oldPayloadCost;
        if (!currentCost) {
          return { ok: false, code: "NO_COST", error: "缺少最终确认卡，无法重新核价" };
        }
        const unsignedCost: CostJson = {
          ...currentCost,
          signedAt: null,
          signedBy: null,
        };
        const supplierName =
          typeof (oldPayload as { supplierName?: unknown })?.supplierName ===
          "string"
            ? ((oldPayload as { supplierName?: string }).supplierName ?? null)
            : null;
        const nextPayload = {
          ...(oldPayload && typeof oldPayload === "object" ? oldPayload : {}),
          cost: unsignedCost,
          ...(supplierName ? { supplierName } : {}),
        };
        const beforeFiles = readFiles(opportunity.bidFiles);

        await tx.approval.update({
          where: { id: approval.id },
          data: {
            status: "PENDING",
            requestedBy: guard.actor.id,
            requestedByName: guard.actor.displayName,
            payloadJson: stringifyJson(nextPayload),
            decisionNote: null,
            decidedBy: null,
            decidedByName: null,
            decidedAt: null,
            createdAt: now,
          },
        });
        const nextDueAt = nextDueFor("VERIFIED", now);
        await tx.opportunity.update({
          where: { id: opportunity.id },
          data: {
            stage: "VERIFIED",
            costJson: stringifyJson(unsignedCost),
            bidPrice: null,
            bidFiles: "[]",
            nextDueAt,
            updatedAt: now,
          },
        });

        await writeLog(
          {
            userId: guard.actor.id,
            userName: guard.actor.displayName,
            action: "opportunity.stage_change",
            bizType: "OPPORTUNITY",
            bizId: opportunity.id,
            summary: "阶段 投递 → 核实（修改审批结果）",
            before: {
              stage: fromStage,
              nextDueAt: opportunity.nextDueAt?.toISOString() ?? null,
            },
            after: {
              stage: "VERIFIED",
              reason,
              reopenedApproval: true,
              nextDueAt: nextDueAt?.toISOString() ?? null,
            },
          },
          tx,
        );
        await writeLog(
          {
            userId: guard.actor.id,
            userName: guard.actor.displayName,
            action: "approval.price_reopened",
            bizType: "OPPORTUNITY",
            bizId: opportunity.id,
            summary: `修改审批结果：${opportunity.title}`,
            before: {
              approvalId: approval.id,
              status: approval.status,
              requestedBy: approval.requestedBy,
              requestedByName: approval.requestedByName,
              decidedBy: approval.decidedBy,
              decidedByName: approval.decidedByName,
              decidedAt: approval.decidedAt?.toISOString() ?? null,
              decisionNote: approval.decisionNote,
              payload: oldPayload,
              stage: fromStage,
              bidPrice: opportunity.bidPrice?.toString() ?? null,
              cost: currentCost,
              files: beforeFiles.map((file) => file.name),
            },
            after: {
              approvalId: approval.id,
              status: "PENDING",
              requestedBy: guard.actor.id,
              requestedByName: guard.actor.displayName,
              reason,
              stage: "VERIFIED",
              cost: unsignedCost,
              files: [],
            },
          },
          tx,
        );

        return {
          ok: true,
          data: {
            opportunityId: opportunity.id.toString(),
            stage: "VERIFIED",
          },
        };
      },
    );
  } catch (error) {
    console.error("[reopenFinalPriceApproval] 修改审批结果失败", error);
    return { ok: false, error: "修改审批结果失败，请稍后重试" };
  }
}

export async function rejectApproval(input: {
  approvalId: unknown;
  actorId: unknown;
  note: string;
}): Promise<ActionResult<{ opportunityId: string }>> {
  const guard = await requireBidLead(input.actorId);
  if (!guard.ok) return guard;
  const approvalId = pickId(input.approvalId, "approvalId");
  if (approvalId === null) {
    return { ok: false, code: "INVALID_ID", error: "审批 ID 不合法" };
  }
  if (!input.note?.trim()) {
    return { ok: false, code: "INVALID_INPUT", error: "请填写驳回原因" };
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const approval = await tx.approval.findUnique({
        where: { id: approvalId },
        include: { opportunity: true },
      });
      if (!approval) {
        return { ok: false, code: "NOT_FOUND", error: "审批不存在" };
      }
      if (approval.status !== "PENDING") {
        return { ok: false, code: "ALREADY_DECIDED", error: "该审批已处理" };
      }
      if (approval.requestedBy === guard.actor.id) {
        return {
          ok: false,
          code: "SELF_APPROVAL",
          error: "不能审批自己提交的申请",
        };
      }

      const now = new Date();
      if (approval.type === "PROJECT_CREATE") {
        const parsed = readParsed(approval.opportunity.parsedJson);
        const nextParsed: ParsedNotice = {
          ...(parsed ?? { classification: "UNKNOWN", fields: {}, missing: [] }),
          notice: {
            ...(parsed?.notice ?? {}),
            status: "PROJECT_REJECTED",
            rejectedReason: input.note.trim(),
          },
        };
        await tx.opportunity.update({
          where: { id: approval.opportunityId },
          data: { parsedJson: stringifyJson(nextParsed), updatedAt: now },
        });
      }

      await tx.approval.update({
        where: { id: approval.id },
        data: {
          status: "REJECTED",
          decidedBy: guard.actor.id,
          decidedByName: guard.actor.displayName,
          decidedAt: now,
          decisionNote: input.note.trim(),
        },
      });

      await writeLog(
        {
          userId: guard.actor.id,
          userName: guard.actor.displayName,
          action:
            approval.type === "PROJECT_CREATE"
              ? "approval.project_rejected"
              : "approval.price_rejected",
          bizType: "OPPORTUNITY",
          bizId: approval.opportunityId,
          summary: `审批驳回：${approval.opportunity.title}`,
          before: { status: "PENDING" },
          after: { status: "REJECTED", note: input.note.trim() },
        },
        tx,
      );

      return { ok: true, data: { opportunityId: approval.opportunityId.toString() } };
    });
  } catch (error) {
    console.error("[rejectApproval] 驳回失败", error);
    return { ok: false, error: "驳回失败，请稍后重试" };
  }
}
