"use client";

/**
 * 成本卡 / 报价文件的「接线层」。
 *
 * 页面只依赖本文件导出的函数，签名与 `docs/demo-contracts.md` 第 5 节一致：
 *   getCost({ opportunityId })        -> CostSheet
 *   saveCost({ opportunityId, ... })  -> CostSheet
 *   signCost({ opportunityId })       -> { stage, signedAt }
 *   getDocuments({ opportunityId })   -> { files, compliance, passed }
 *   generateDocument({ opportunityId }) -> { fileUrl, fileName, generatedAt }
 *   runCompliance({ opportunityId })  -> { items, passed }
 *
 * 职责：
 * 1) 转调真实 Server Action（lib/actions/cost.ts、document.ts）；
 * 2) 把返回值归一化成页面稳定形状：Decimal 字符串 → number、毛利率 12 → 0.12、
 *    items 缺 passed 时按「全部通过」推导、文件字段兜底。
 *
 * 页面不直接 import lib/actions/*，后端拆文件时只改这里。
 */

import {
  getCost as actionGetCost,
  saveCost as actionSaveCost,
  signCost as actionSignCost,
  submitCostForApproval as actionSubmitCostForApproval,
} from "@/lib/actions/cost";
import {
  generateBidDocument as actionGenerateBidDocument,
  generateDocument as actionGenerateDocument,
  submitBid as actionSubmitBid,
  getDocuments as actionGetDocuments,
  runCompliance as actionRunCompliance,
} from "@/lib/actions/document";
import type {
  ActionResult,
  ComplianceItem,
  ComplianceResult,
  CostSheet,
  DemoFile,
  DemoFileType,
  DocumentsState,
  GenerateDocumentResult,
  SaveCostInput,
  SignCostResult,
} from "@/components/cost-types";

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

/** 金额保留 2 位，避免 0.1 + 0.2 之类的浮点尾数。 */
function money(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 毛利率契约是 0-1；后端若按百分数返回（12），这里统一折回 0.12。 */
function toMargin(value: unknown): number {
  const parsed = num(value, 0);
  const ratio = parsed > 1 ? parsed / 100 : parsed;
  return Math.min(Math.max(ratio, 0), 0.99);
}

function toFileType(value: unknown): DemoFileType {
  return value === "TENDER" || value === "QUOTE" || value === "BID_DOC" || value === "TEMPLATE" || value === "OTHER"
    ? value
    : "OTHER";
}

function toFiles(value: unknown): DemoFile[] {
  if (!Array.isArray(value)) return [];
  const files: DemoFile[] = [];
  for (const raw of value) {
    const row = asRow(raw);
    const path = text(row.path ?? row.url, "");
    if (!path) continue;
    files.push({
      name: text(row.name ?? row.fileName, path.split("/").pop() ?? "报价文件"),
      type: toFileType(row.type),
      path,
      size: num(row.size, 0),
      generatedAt: textOrNull(row.generatedAt ?? row.generated_at ?? row.createdAt),
    });
  }
  return files;
}

export function toComplianceItem(raw: unknown): ComplianceItem {
  const row = asRow(raw);
  const hint = textOrNull(row.hint ?? row.reason ?? row.message);
  return {
    key: text(row.key, text(row.label, "check")),
    label: text(row.label, "自检项"),
    pass: Boolean(row.pass ?? row.ok ?? row.passed),
    ...(hint ? { hint } : {}),
  };
}

export function toComplianceItems(value: unknown): ComplianceItem[] {
  if (!Array.isArray(value)) return [];
  return value.map(toComplianceItem);
}

export function toCostSheet(raw: unknown, opportunityId: string): CostSheet {
  const row = asRow(raw);
  const goodsCost = num(row.goodsCost ?? row.goods_cost, 0);
  const freightCost = num(row.freightCost ?? row.freight_cost, 0);
  const taxCost = num(row.taxCost ?? row.tax_cost, 0);
  const otherCost = num(row.otherCost ?? row.other_cost, 0);
  const landedCost = num(row.landedCost ?? row.landed_cost, money(goodsCost + freightCost + taxCost + otherCost));
  const targetMargin = toMargin(row.targetMargin ?? row.target_margin);
  const suggested = numOrNull(row.suggestedPrice ?? row.suggested_price);
  const computed =
    targetMargin >= 0.99 ? landedCost : money(landedCost / (1 - targetMargin));

  return {
    opportunityId: text(row.opportunityId ?? row.opportunity_id, opportunityId),
    supplierId: textOrNull(row.supplierId ?? row.supplier_id),
    supplierName: textOrNull(row.supplierName ?? row.supplier_name),
    quoteId: textOrNull(row.quoteId ?? row.quote_id),
    goodsCost: money(goodsCost),
    freightCost: money(freightCost),
    taxCost: money(taxCost),
    otherCost: money(otherCost),
    landedCost: money(landedCost),
    targetMargin,
    suggestedPrice: money(suggested ?? computed),
    signedAt: textOrNull(row.signedAt ?? row.signed_at),
    signedBy: textOrNull(row.signedBy ?? row.signed_by ?? row.signer),
    persisted: row.persisted === true,
    pendingApprovalId: textOrNull(row.pendingApprovalId ?? row.pending_approval_id),
  };
}

export function toDocumentsState(raw: unknown): DocumentsState {
  const row = asRow(raw);
  const files = toFiles(row.files ?? row.documents);
  const compliance = toComplianceItems(row.compliance ?? row.items);
  const passed =
    typeof row.passed === "boolean"
      ? row.passed
      : compliance.length > 0 && compliance.every((item) => item.pass);

  return { files, compliance, passed };
}

// ------------------------------------------------------------
// Action 转调
// ------------------------------------------------------------

export async function fetchCost(input: {
  opportunityId: string;
}): Promise<ActionResult<CostSheet>> {
  try {
    const result = await actionGetCost({ opportunityId: input.opportunityId });
    if (!result.ok) return result;
    return { ok: true, data: toCostSheet(result.data, input.opportunityId) };
  } catch {
    return { ok: false, error: "成本卡加载失败，请稍后重试" };
  }
}

export async function persistCost(
  input: SaveCostInput,
): Promise<ActionResult<CostSheet>> {
  try {
    const result = await actionSaveCost({
      opportunityId: input.opportunityId,
      goodsCost: input.goodsCost,
      freightCost: input.freightCost,
      taxCost: input.taxCost,
      otherCost: input.otherCost,
      targetMargin: input.targetMargin,
    });
    if (!result.ok) return result;

    const raw = asRow(result.data);
    // 契约允许 saveCost 只回 { opportunityId }，此时前端用本地值补齐展示
    if (Object.keys(raw).length <= 1) {
      const landedCost = money(
        input.goodsCost + input.freightCost + input.taxCost + input.otherCost,
      );
      return {
        ok: true,
        data: {
          opportunityId: text(raw.opportunityId, input.opportunityId),
          supplierId: null,
          supplierName: null,
          quoteId: null,
          goodsCost: money(input.goodsCost),
          freightCost: money(input.freightCost),
          taxCost: money(input.taxCost),
          otherCost: money(input.otherCost),
          landedCost,
          targetMargin: input.targetMargin,
          suggestedPrice: money(landedCost / (1 - input.targetMargin)),
          signedAt: null,
          signedBy: null,
        },
      };
    }
    return { ok: true, data: toCostSheet(result.data, input.opportunityId) };
  } catch {
    return { ok: false, error: "成本卡保存失败，请稍后重试" };
  }
}

export async function signCostSheet(input: {
  opportunityId: string;
}): Promise<ActionResult<SignCostResult>> {
  try {
    const result = await actionSignCost({ opportunityId: input.opportunityId });
    if (!result.ok) return result;
    const row = asRow(result.data);
    return {
      ok: true,
      data: {
        stage: text(row.stage, "PRICED"),
        signedAt: textOrNull(row.signedAt ?? row.signed_at),
      },
    };
  } catch {
    return { ok: false, error: "签署成本卡失败，请稍后重试" };
  }
}

export async function fetchDocuments(input: {
  opportunityId: string;
}): Promise<ActionResult<DocumentsState>> {
  try {
    const result = await actionGetDocuments({ opportunityId: input.opportunityId });
    if (!result.ok) return result;
    return { ok: true, data: toDocumentsState(result.data) };
  } catch {
    return { ok: false, error: "报价文件加载失败，请稍后重试" };
  }
}

export async function generateQuoteDocument(input: {
  opportunityId: string;
}): Promise<ActionResult<GenerateDocumentResult>> {
  try {
    const result = await actionGenerateDocument({ opportunityId: input.opportunityId });
    if (!result.ok) return result;
    const row = asRow(result.data);
    const fileUrl = text(row.fileUrl ?? row.url, "");
    return {
      ok: true,
      data: {
        fileUrl,
        fileName: text(row.fileName ?? row.name, fileUrl.split("/").pop() ?? "报价文件.pdf"),
        generatedAt: text(row.generatedAt, new Date().toISOString()),
      },
    };
  } catch {
    return { ok: false, error: "报价文件生成失败，请稍后重试" };
  }
}

export async function generateBidDocument(input: {
  opportunityId: string;
}): Promise<ActionResult<GenerateDocumentResult>> {
  try {
    const result = await actionGenerateBidDocument({ opportunityId: input.opportunityId });
    if (!result.ok) return result;
    const row = asRow(result.data);
    const fileUrl = text(row.fileUrl ?? row.url, "");
    return {
      ok: true,
      data: {
        fileUrl,
        fileName: text(row.fileName ?? row.name, fileUrl.split("/").pop() ?? "标书文件.html"),
        generatedAt: text(row.generatedAt, new Date().toISOString()),
      },
    };
  } catch {
    return { ok: false, error: "标书文件生成失败，请稍后重试" };
  }
}

export async function checkCompliance(input: {
  opportunityId: string;
}): Promise<ActionResult<ComplianceResult>> {
  try {
    const result = await actionRunCompliance({ opportunityId: input.opportunityId });
    if (!result.ok) return result;
    const row = asRow(result.data);
    const items = toComplianceItems(row.items ?? row.compliance);
    const passed =
      typeof row.passed === "boolean"
        ? row.passed
        : items.length > 0 && items.every((item) => item.pass);
    return { ok: true, data: { items, passed } };
  } catch {
    return { ok: false, error: "合规自检失败，请稍后重试" };
  }
}

export async function submitBid(input: {
  opportunityId: string;
  actorId?: string;
}): Promise<ActionResult<{ stage: string }>> {
  try {
    const result = await actionSubmitBid({
      opportunityId: input.opportunityId,
      actorId: input.actorId,
    });
    if (!result.ok) return result;
    return { ok: true, data: { stage: result.data.stage } };
  } catch {
    return { ok: false, error: "完成投标失败，请稍后重试" };
  }
}

export async function submitCostApproval(input: {
  opportunityId: string;
  actorId?: string;
}): Promise<ActionResult<{ approvalId: string; stage: string }>> {
  try {
    const result = await actionSubmitCostForApproval({
      opportunityId: input.opportunityId,
      actorId: input.actorId,
    });
    if (!result.ok) return result;
    return {
      ok: true,
      data: {
        approvalId: result.data.approvalId,
        stage: result.data.stage,
      },
    };
  } catch {
    return { ok: false, error: "提交核价审批失败，请稍后重试" };
  }
}
