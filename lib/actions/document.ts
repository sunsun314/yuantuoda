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


/** 标书文件：按 Demo 模板生成，内容为演示占位，不追求真实投标格式。 */
function buildBidHtml(params: {
  projectName: string;
  projectCode: string;
  purchaser: string;
  supplierName: string;
  bidPrice: number | null;
  leadDays: number | null;
  paymentTerms: string | null;
  requirements: Array<{
    name: string;
    spec: string;
    unit: string;
    qty: number;
    unitPrice?: number | null;
    amount?: number | null;
  }>;
  quoteItems: Array<{ name: string; spec: string; qty: number; unitPrice: number; amount: number }>;
  generatedAt: Date;
}): string {
  const bidder = {
    name: "演示投标企业有限公司",
    creditCode: "91440101DEMO0000X",
    address: "广东省广州市演示路 1 号",
    contact: "张伟　138****0000",
  };

  const requirementRows =
    params.requirements.length > 0
      ? params.requirements
          .map(
            (line, index) =>
              `<tr><td>${index + 1}</td><td>${escapeHtml(line.name)}</td><td>${escapeHtml(line.spec || "—")}</td><td>${escapeHtml(line.unit)}</td><td>${line.qty}</td><td>满足</td></tr>`,
          )
          .join("")
      : `<tr><td>1</td><td>按招标文件要求</td><td>详见采购清单</td><td>批</td><td>1</td><td>满足</td></tr>`;

  const quoteRows =
    params.quoteItems.length > 0
      ? params.quoteItems
          .map(
            (item, index) =>
              `<tr><td>${index + 1}</td><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.spec || "—")}</td><td>${item.qty}</td><td>${money(item.unitPrice)}</td><td>${money(item.amount)}</td></tr>`,
          )
          .join("")
      : `<tr><td>1</td><td>项目报价</td><td>—</td><td>1</td><td>${money(params.bidPrice)}</td><td>${money(params.bidPrice)}</td></tr>`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>投标文件 - ${escapeHtml(params.projectName)}</title>
<style>
  @page { size: A4; margin: 18mm; }
  body { margin: 0; background: #f1f5f9; color: #0f172a;
         font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 13px; line-height: 1.7; }
  .sheet { max-width: 860px; margin: 24px auto; background: #fff; padding: 40px 48px; box-shadow: 0 1px 3px rgba(15,23,42,.1); }
  .cover { min-height: 720px; display: flex; flex-direction: column; justify-content: center; text-align: center; page-break-after: always; }
  .cover h1 { font-size: 40px; letter-spacing: 8px; margin: 0 0 40px; }
  .cover .project { font-size: 22px; font-weight: 600; margin-bottom: 8px; }
  .cover .meta { color: #475569; margin-top: 48px; font-size: 14px; }
  .cover .badge { display: inline-block; margin-top: 28px; padding: 4px 12px; border: 1px solid #cbd5e1; border-radius: 999px; color: #64748b; font-size: 12px; }
  h2 { font-size: 18px; margin: 32px 0 12px; padding-left: 10px; border-left: 4px solid #2563eb; }
  h3 { font-size: 15px; margin: 20px 0 8px; }
  p { margin: 8px 0; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0 18px; }
  th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; vertical-align: top; }
  th { background: #f8fafc; color: #475569; font-weight: 500; }
  .muted { color: #64748b; }
  .price { color: #2563eb; font-weight: 700; font-size: 16px; }
  .toc li { margin: 4px 0; }
  .page-break { page-break-before: always; }
  @media print { body { background: #fff; } .sheet { box-shadow: none; margin: 0; max-width: none; padding: 0; } }
</style>
</head>
<body>
<div class="sheet">
  <section class="cover">
    <h1>投标文件</h1>
    <div class="project">${escapeHtml(params.projectName)}</div>
    <div class="muted">项目编号：${escapeHtml(params.projectCode)}</div>
    <div class="meta">
      <div>采购人：${escapeHtml(params.purchaser)}</div>
      <div>投标人：${escapeHtml(bidder.name)}</div>
      <div>日期：${escapeHtml(formatDate(params.generatedAt))}</div>
    </div>
    <div class="badge">演示生成 · 仅用于流程演示</div>
  </section>

  <section>
    <h2>目录</h2>
    <ol class="toc">
      <li>投标函</li>
      <li>资格证明文件</li>
      <li>商务响应</li>
      <li>技术响应</li>
      <li>报价明细</li>
      <li>附件清单</li>
    </ol>
  </section>

  <section class="page-break">
    <h2>一、投标函</h2>
    <p>致：${escapeHtml(params.purchaser)}</p>
    <p>根据贵方招标文件，我方经认真研究，愿意按照招标文件的全部要求参加投标，并提交本投标文件。</p>
    <p>我方投标总价为：<span class="price">${money(params.bidPrice)}</span>（含税、含运）。</p>
    <p>工期/交货期：${params.leadDays === null ? "按招标文件要求" : `${params.leadDays} 天`}；投标有效期：90 天。</p>
    <p>付款方式：${escapeHtml(params.paymentTerms ?? "按招标文件及合同约定执行")}。</p>
    <p>我方承诺：所提交的资料真实、完整，若中标将严格履行合同义务。</p>
    <p class="muted">投标人：${escapeHtml(bidder.name)}（盖章）<br/>法定代表人或授权代表：${escapeHtml(bidder.contact)}<br/>日期：${escapeHtml(formatDate(params.generatedAt))}</p>
  </section>

  <section class="page-break">
    <h2>二、资格证明文件</h2>
    <table>
      <tr><th style="width:180px">文件名称</th><th>内容</th></tr>
      <tr><td>营业执照</td><td>${escapeHtml(bidder.name)}　统一社会信用代码：${escapeHtml(bidder.creditCode)}</td></tr>
      <tr><td>法定代表人证明</td><td>已提供（演示占位）</td></tr>
      <tr><td>授权委托书</td><td>已提供（演示占位）</td></tr>
      <tr><td>资质证书</td><td>已提供（演示占位）</td></tr>
      <tr><td>信用承诺</td><td>无重大违法失信记录（演示占位）</td></tr>
    </table>
    <p class="muted">正式版将自动关联供应商资质档案与有效期校验。</p>
  </section>

  <section class="page-break">
    <h2>三、商务响应</h2>
    <table>
      <tr><th style="width:180px">条款</th><th>响应内容</th></tr>
      <tr><td>投标报价</td><td>${money(params.bidPrice)}（含税、含运）</td></tr>
      <tr><td>交货期</td><td>${params.leadDays === null ? "按招标文件要求" : `${params.leadDays} 天`}</td></tr>
      <tr><td>付款方式</td><td>${escapeHtml(params.paymentTerms ?? "按合同约定")}</td></tr>
      <tr><td>质保与售后</td><td>按国家及行业标准执行，质保期内免费更换</td></tr>
      <tr><td>投标有效期</td><td>90 天</td></tr>
    </table>
  </section>

  <section class="page-break">
    <h2>四、技术响应</h2>
    <table>
      <tr><th style="width:50px">序号</th><th>品名</th><th>规格要求</th><th style="width:70px">单位</th><th style="width:70px">数量</th><th style="width:90px">响应</th></tr>
      ${requirementRows}
    </table>
    <p class="muted">以上需求逐项响应，无负偏离；具体参数以投标报价明细及产品资料为准。</p>
  </section>

  <section class="page-break">
    <h2>五、报价明细</h2>
    <table>
      <tr><th style="width:50px">序号</th><th>品名</th><th>规格</th><th style="width:70px">数量</th><th style="width:110px">单价</th><th style="width:120px">金额</th></tr>
      ${quoteRows}
    </table>
    <p>投标总价：<span class="price">${money(params.bidPrice)}</span></p>
    <p class="muted">本页金额与报价单、成本卡保持一致；正式版支持电子签章与版本留痕。</p>
  </section>

  <section class="page-break">
    <h2>六、附件清单</h2>
    <table>
      <tr><th style="width:60px">序号</th><th>附件名称</th><th>说明</th></tr>
      <tr><td>1</td><td>投标报价单</td><td>系统生成，见报价文件</td></tr>
      <tr><td>2</td><td>营业执照及资质证书</td><td>演示占位</td></tr>
      <tr><td>3</td><td>业绩证明</td><td>演示占位</td></tr>
      <tr><td>4</td><td>技术参数说明</td><td>演示占位</td></tr>
    </table>
    <p class="muted">投标人：${escapeHtml(bidder.name)}　地址：${escapeHtml(bidder.address)}</p>
    <p class="muted">本文件由演示系统生成，仅用于流程演示，不作为真实投标材料。</p>
  </section>
</div>
</body>
</html>
`;
}

/**
 * 生成标书文件：generateBidDocument({ opportunityId })
 * 前置：已定商 + 成本卡已签署；内容为 Demo 模板（封面、投标函、资格、商务、技术、报价、附件）。
 */
export async function generateBidDocument(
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
      return { ok: false, code: "NOT_FOUND", error: "选定的报价不存在，请重新定商" };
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
      parsed?.notice?.caseNo ?? opportunity.projectCode ?? opportunity.id.toString();
    const fileName = `${opportunity.id}-${safeFileName(caseNo)}-bid.html`;
    const storageKey = `generated/${fileName}`;
    const bidPrice = decimalToNumber(opportunity.bidPrice) ?? cost.suggestedPrice;
    const generatedAt = new Date();

    const html = buildBidHtml({
      projectName: opportunity.title,
      projectCode: caseNo,
      purchaser: opportunity.purchaser ?? "—",
      supplierName: quote.supplier.name,
      bidPrice,
      leadDays: quote.leadDays ?? null,
      paymentTerms: quote.paymentTerms ?? quote.supplier.paymentTerms ?? null,
      requirements: parsed?.requirements ?? [],
      quoteItems: readQuoteItems(quote.items),
      generatedAt,
    });

    const stored = await writeStorageFile(storageKey, html, {
      contentType: "text/html; charset=utf-8",
      upsert: true,
    });
    const fileUrl = stored.url;

    const file: DemoFile = {
      name: fileName,
      type: "BID_DOC",
      path: fileUrl,
      size: stored.size,
    };
    const previousFiles = readFiles(opportunity.bidFiles);
    const nextFiles: DemoFile[] = [
      file,
      ...previousFiles.filter((item) => item.type !== "BID_DOC"),
    ];

    const actor = await resolveActor(input.actorId);
    await prisma.$transaction(async (tx) => {
      await tx.opportunity.update({
        where: { id: opportunityId },
        data: { bidFiles: stringifyJson(nextFiles), updatedAt: generatedAt },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "document.generate_bid",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `生成标书文件 ${fileName}（${stored.size} 字节）`,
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
    console.error("[generateBidDocument] 生成标书文件失败", error);
    return { ok: false, error: "标书文件生成失败，请稍后重试" };
  }
}

/** 合规自检：7 项，全部通过才 passed。 */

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
      key: "bid_document_generated",
      label: "标书文件已生成",
      pass: files.some((file) => file.type === "BID_DOC"),
      hint: files.some((file) => file.type === "BID_DOC") ? undefined : "请生成标书文件",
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
 * 前置：阶段为 DOC_READY 且 7 项合规自检全部通过。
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
        error: "请先完成报价文件、标书文件与合规自检，并标记文件就绪",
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
