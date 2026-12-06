"use server";

/**
 * 报价文件生成与合规自检。
 *
 * - 生成物写到共享存储 generated/{opportunityId}-{caseNo}.html，通过 /files 路由访问；
 * - bidFiles 以 JSON 数组存于 opportunity.bid_files，重复生成覆盖同路径条目；
 * - 合规自检覆盖 6 项，全部通过才允许 DOC_READY → SUBMITTED。
 */
import type { Opportunity, Supplier, SupplierQuote } from "@prisma/client";

import { prisma } from "../db";
import { decimalToNumber, pickId } from "../convert";
import { readCostJson } from "../cost";
import { stringifyJson } from "../json";
import { readParsed, readFiles, readQuoteItems, readSupplierQualifications } from "../mappers";
import { safeFileName, writeStorageFile } from "../storage";
import type {
  ActionResult,
  ComplianceItem,
  DemoFile,
  DocumentState,
  GenerateDocumentInput,
  GenerateDocumentResult,
  GetDocumentsInput,
  IdInput,
  RunComplianceInput,
  RunComplianceResult,
} from "../types";
import { resolveActor, writeLog } from "./log";
import { transition } from "./opportunity";

type SelectedQuote = SupplierQuote & { supplier: Supplier };

async function loadSelectedQuote(
  opportunityId: number,
  selectedQuoteId: number | null,
): Promise<SelectedQuote | null> {
  if (selectedQuoteId === null) return null;
  return prisma.supplierQuote.findFirst({
    where: { id: selectedQuoteId, opportunityId },
    include: { supplier: true },
  });
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function money(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `¥ ${value.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDate(value: Date | string | null): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function buildHtml(params: {
  projectName: string;
  projectCode: string;
  purchaser: string;
  supplierName: string;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  landedCost: number;
  bidPrice: number;
  signedBy: string | null;
  signedAt: string | null;
  generatedAt: Date;
}): string {
  const rows: Array<[string, string]> = [
    ["货值", money(params.goodsCost)],
    ["运费", money(params.freightCost)],
    ["税费", money(params.taxCost)],
    ["其他费用", money(params.otherCost)],
    ["落地成本", money(params.landedCost)],
    ["投标价", money(params.bidPrice)],
  ];

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>报价单 - ${escapeHtml(params.projectName)}</title>
<style>
  body { margin: 0; padding: 32px; background: #f8fafc; color: #0f172a;
         font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 14px; }
  .sheet { max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #e5e7eb;
           border-radius: 8px; padding: 32px 40px; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  .sub { color: #64748b; font-size: 13px; margin-bottom: 24px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { border-bottom: 1px solid #e5e7eb; padding: 10px 8px; text-align: left; font-size: 13px; }
  th { width: 140px; color: #64748b; font-weight: 500; background: #f8fafc; }
  .total { font-weight: 600; color: #2563eb; }
  .footer { margin-top: 28px; color: #64748b; font-size: 12px; line-height: 1.8; }
</style>
</head>
<body>
  <div class="sheet">
    <h1>投标报价单</h1>
    <div class="sub">项目编号：${escapeHtml(params.projectCode)}</div>

    <table>
      <tr><th>项目名称</th><td>${escapeHtml(params.projectName)}</td></tr>
      <tr><th>项目编号</th><td>${escapeHtml(params.projectCode)}</td></tr>
      <tr><th>采购人</th><td>${escapeHtml(params.purchaser)}</td></tr>
      <tr><th>供应商</th><td>${escapeHtml(params.supplierName)}</td></tr>
      ${rows
        .map(
          ([label, value]) =>
            `<tr><th>${escapeHtml(label)}</th><td${label === "投标价" ? ' class="total"' : ""}>${escapeHtml(value)}</td></tr>`,
        )
        .join("\n      ")}
    </table>

    <div class="footer">
      <div>成本卡签署：${escapeHtml(params.signedBy ?? "—")}　${escapeHtml(formatDate(params.signedAt))}</div>
      <div>生成时间：${escapeHtml(formatDate(params.generatedAt))}</div>
      <div>本报价单由演示系统自动生成，仅用于流程演示。</div>
    </div>
  </div>
</body>
</html>
`;
}

/**
 * 生成报价文件：generateDocument({ opportunityId })
 * 前置：已定商 + 成本卡已签署；重复生成覆盖同一路径，bidFiles 不重复。
 */
export async function generateDocument(
  input: GenerateDocumentInput,
): Promise<ActionResult<GenerateDocumentResult>> {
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
    if (opportunity.selectedQuoteId === null) {
      return {
        ok: false,
        code: "GATE_BLOCKED",
        error: "还没有选定供应商报价，请先完成定商",
      };
    }

    const quote = await loadSelectedQuote(opportunityId, opportunity.selectedQuoteId);
    if (!quote) {
      return {
        ok: false,
        code: "NOT_FOUND",
        error: "选定的报价不存在，请重新定商",
      };
    }

    const cost = readCostJson(opportunity.costJson);
    if (!cost?.signedAt) {
      return {
        ok: false,
        code: "GATE_BLOCKED",
        error: "成本卡未签署，请先完成成本卡签署",
      };
    }

    const parsed = readParsed(opportunity.parsedJson);
    const caseNo =
      parsed?.notice?.caseNo ??
      opportunity.projectCode ??
      opportunity.id.toString();
    const fileName = `${opportunity.id}-${safeFileName(caseNo)}.html`;
    const storageKey = `generated/${fileName}`;

    const bidPrice =
      decimalToNumber(opportunity.bidPrice) ?? cost.suggestedPrice;
    const generatedAt = new Date();

    const html = buildHtml({
      projectName: opportunity.title,
      projectCode: caseNo,
      purchaser: opportunity.purchaser ?? "—",
      supplierName: quote.supplier.name,
      goodsCost: cost.goodsCost,
      freightCost: cost.freightCost,
      taxCost: cost.taxCost,
      otherCost: cost.otherCost,
      landedCost: cost.landedCost,
      bidPrice,
      signedBy: cost.signedBy,
      signedAt: cost.signedAt,
      generatedAt,
    });

    const stored = await writeStorageFile(storageKey, html, {
      contentType: "text/html; charset=utf-8",
      upsert: true,
    });
    const fileUrl = stored.url;

    const file: DemoFile = {
      name: fileName,
      type: "QUOTE",
      path: fileUrl,
      size: stored.size,
    };
    const previousFiles = readFiles(opportunity.bidFiles);
    const nextFiles: DemoFile[] = [
      file,
      ...previousFiles.filter((item) => item.type !== "QUOTE"),
    ];

    const actor = await resolveActor(input.actorId);
    await prisma.$transaction(async (tx) => {
      await tx.opportunity.update({
        where: { id: opportunityId },
        data: {
          bidFiles: stringifyJson(nextFiles),
          updatedAt: generatedAt,
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "document.generate",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `生成报价文件 ${fileName}（${stored.size} 字节）`,
          before: { bidFiles: previousFiles },
          after: {
            bidFiles: nextFiles,
            fileUrl,
            bidPrice,
            generatedAt: generatedAt.toISOString(),
          },
        },
        tx,
      );
    });

    return {
      ok: true,
      data: { fileUrl, fileName, generatedAt: generatedAt.toISOString() },
    };
  } catch (error) {
    console.error("[generateDocument] 生成报价文件失败", error);
    return { ok: false, error: "报价文件生成失败，请稍后重试" };
  }
}


/** 合规自检：6 项，全部通过才 passed。 */

function evaluateCompliance(
  opportunity: Opportunity,
  quote: SelectedQuote | null,
): ComplianceItem[] {
  const cost = readCostJson(opportunity.costJson);
  const files = readFiles(opportunity.bidFiles);
  const bidPrice = decimalToNumber(opportunity.bidPrice);
  const now = Date.now();

  let qualificationPass = false;
  let qualificationHint: string | undefined;
  if (!quote) {
    qualificationHint = "还没有选定供应商";
  } else {
    const qualifications = readSupplierQualifications(quote.supplier.qualifications);
    if (qualifications.length === 0) {
      qualificationHint = "供应商未登记资质信息";
    } else {
      const expired: string[] = [];
      let invalidDate = false;
      for (const item of qualifications) {
        if (!item.expires_at) continue;
        const time = new Date(item.expires_at).getTime();
        if (!Number.isFinite(time)) {
          invalidDate = true;
          continue;
        }
        if (time < now) {
          expired.push(`${item.type}（${item.expires_at}）`);
        }
      }
      if (expired.length > 0) {
        qualificationHint = `资质已过期：${expired.join("、")}`;
      } else if (invalidDate) {
        qualificationHint = "资质有效期格式异常，请人工核对";
      } else {
        qualificationPass = true;
      }
    }
  }

  const deadlinePass = Boolean(
    opportunity.bidDeadline && opportunity.bidDeadline.getTime() > now,
  );

  return [
    {
      key: "supplier_selected",
      label: "已选定供应商",
      pass: Boolean(opportunity.selectedQuoteId),
      hint: opportunity.selectedQuoteId ? undefined : "请先在询价页完成定商",
    },
    {
      key: "cost_signed",
      label: "成本卡已签署",
      pass: Boolean(cost?.signedAt),
      hint: cost?.signedAt ? undefined : "请先保存成本卡并完成签署",
    },
    {
      key: "bid_price",
      label: "投标价已生成",
      pass: bidPrice !== null,
      hint: bidPrice !== null ? undefined : "定商后请确认投标价",
    },
    {
      key: "document_generated",
      label: "报价文件已生成",
      pass: files.some((file) => file.type === "QUOTE"),
      hint: files.some((file) => file.type === "QUOTE") ? undefined : "请生成报价文件",
    },
    {
      key: "supplier_qualified",
      label: "供应商资质有效",
      pass: qualificationPass,
      hint: qualificationHint,
    },
    {
      key: "deadline",
      label: "投标截止未过",
      pass: deadlinePass,
      hint: deadlinePass
        ? undefined
        : opportunity.bidDeadline
          ? `投标截止时间为 ${formatDate(opportunity.bidDeadline)}`
          : "未设置投标截止时间",
    },
  ];
}

/** 合规自检：runCompliance({ opportunityId }) */
export async function runCompliance(
  input: RunComplianceInput,
): Promise<ActionResult<RunComplianceResult>> {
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
    const quote = await loadSelectedQuote(opportunityId, opportunity.selectedQuoteId);
    const items = evaluateCompliance(opportunity, quote);
    return {
      ok: true,
      data: { items, passed: items.every((item) => item.pass) },
    };
  } catch (error) {
    console.error("[runCompliance] 合规自检失败", error);
    return { ok: false, error: "合规自检失败，请稍后重试" };
  }
}

/** 报价文件与自检汇总：getDocuments({ opportunityId }) */
export async function getDocuments(
  input: GetDocumentsInput,
): Promise<ActionResult<DocumentState>> {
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
    const quote = await loadSelectedQuote(opportunityId, opportunity.selectedQuoteId);
    const compliance = evaluateCompliance(opportunity, quote);

    return {
      ok: true,
      data: {
        files: readFiles(opportunity.bidFiles),
        compliance,
        passed: compliance.every((item) => item.pass),
      },
    };
  } catch (error) {
    console.error("[getDocuments] 加载报价文件失败", error);
    return { ok: false, error: "报价文件加载失败，请稍后重试" };
  }
}

/**
 * 完成投标：submitBid({ opportunityId })
 * 前置：阶段为 DOC_READY 且 6 项合规自检全部通过。
 * 成功后阶段推进为 SUBMITTED，并记录 bidAt 与 bid.submit 日志。
 */
export async function submitBid(input: {
  opportunityId: IdInput;
  actorId?: IdInput;
}): Promise<ActionResult<{ stage: string }>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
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
    if (opportunity.stage === "SUBMITTED") {
      return { ok: true, data: { stage: opportunity.stage } };
    }
    if (opportunity.stage !== "DOC_READY") {
      return {
        ok: false,
        code: "INVALID_STAGE",
        error: "请先完成报价文件与合规自检，并标记文件就绪",
      };
    }

    const quote = await loadSelectedQuote(
      opportunityId,
      opportunity.selectedQuoteId,
    );
    const items = evaluateCompliance(opportunity, quote);
    const failed = items.filter((item) => !item.pass).length;
    if (failed > 0) {
      return {
        ok: false,
        code: "GATE_BLOCKED",
        error: `还有 ${failed} 项合规自检未通过，请先处理`,
      };
    }

    const result = await transition({
      opportunityId,
      to: "SUBMITTED",
      actorId: input.actorId,
    });
    if (!result.ok) return result;

    const actor = await resolveActor(input.actorId);
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.opportunity.update({
        where: { id: opportunityId },
        data: { bidAt: now, updatedAt: now },
      });
      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "bid.submit",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `完成投标：${opportunity.title}`,
          before: { stage: "DOC_READY", bidAt: null },
          after: {
            stage: "SUBMITTED",
            bidAt: now.toISOString(),
            bidPrice: decimalToNumber(opportunity.bidPrice),
          },
        },
        tx,
      );
    });

    return { ok: true, data: { stage: "SUBMITTED" } };
  } catch (error) {
    console.error("[submitBid] 完成投标失败", error);
    return { ok: false, error: "完成投标失败，请稍后重试" };
  }
}
