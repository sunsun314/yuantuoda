"use server";

/**
 * 报价文件生成与合规自检。
 *
 * - 生成物为 PDF，写到共享存储 generated/{opportunityId}-{caseNo}.pdf，通过 /files 路由访问；
 * - 使用业务员选择的投标公司信息与公章；
 * - bidFiles 以 JSON 数组存于 opportunity.bid_files，重复生成覆盖同路径条目；
 * - 合规自检覆盖 6 项，全部通过才允许 DOC_READY → SUBMITTED。
 */
import type { Opportunity, Supplier, SupplierQuote } from "@prisma/client";

import { prisma } from "../db";
import { decimalToNumber, pickId } from "../convert";
import { readCostJson } from "../cost";
import { stringifyJson } from "../json";
import { readParsed, readFiles, readQuoteItems, readSupplierQualifications } from "../mappers";
import {
  readBidDocumentSpec,
  type BidDocumentSpec,
  type BidDocumentTable,
} from "../bid-document-spec";
import { htmlToPdf } from "../pdf";
import { renderBidFromDocx, type DocxQuoteRow } from "../docx-template";
import {
  readStorageFile,
  removeStorageFile,
  safeFileName,
  toStorageKey,
  writeStorageFile,
} from "../storage";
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
  ParsedFields,
  RequirementLine,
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

async function storageImageDataUri(
  pathValue: string | null,
  options?: { maxWidth?: number; format?: "jpeg" | "png"; quality?: number },
): Promise<string | null> {
  if (!pathValue) return null;
  try {
    const data = await readStorageFile(pathValue);
    // 营业执照/银行账户常见为几 MB 的手机照片，直接内嵌会让 PDF 膨胀到 10MB+。
    // 统一限宽并转码，公章保留透明 PNG。
    const { default: sharp } = await import("sharp");
    const pipeline = sharp(data).rotate();
    if (options?.maxWidth) {
      pipeline.resize({ width: options.maxWidth, withoutEnlargement: true });
    }
    if (options?.format === "png") {
      const output = await pipeline.png({ compressionLevel: 9 }).toBuffer();
      return `data:image/png;base64,${output.toString("base64")}`;
    }
    const output = await pipeline
      .jpeg({ quality: options?.quality ?? 82, mozjpeg: true })
      .toBuffer();
    return `data:image/jpeg;base64,${output.toString("base64")}`;
  } catch {
    return null;
  }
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

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function chineseAmount(value: number): string {
  const fraction = ["角", "分"];
  const digit = ["零", "壹", "贰", "叁", "肆", "伍", "陆", "柒", "捌", "玖"];
  const unit: string[][] = [
    ["元", "万", "亿", "兆"],
    ["", "拾", "佰", "仟"],
  ];
  let num = Math.round(Math.max(0, value) * 100);
  let str = "";
  for (let i = 0; i < fraction.length; i += 1) {
    str += (digit[Math.floor(num % 10)] + fraction[i]).replace(/零./, "");
    num = Math.floor(num / 10);
  }
  str = str || "整";
  for (let i = 0; i < unit[0].length && num > 0; i += 1) {
    let part = "";
    for (let j = 0; j < unit[1].length && num > 0; j += 1) {
      part = digit[num % 10] + unit[1][j] + part;
      num = Math.floor(num / 10);
    }
    str =
      part.replace(/零(仟|佰|拾)/g, "$1").replace(/零+/g, "零").replace(/零$/, "") +
      unit[0][i] +
      str;
  }
  return `人民币${str.replace(/零元/, "元").replace(/^整$/, "零元整")}`;
}

interface QuoteLine {
  no: number;
  name: string;
  spec: string;
  unit: string;
  qty: number | null;
  unitPrice: number | null;
  amount: number;
  remark: string;
  brand: string;
  deliveryDate: string;
}

function buildHtml(params: {
  projectName: string;
  projectCode: string;
  purchaser: string;
  bidDeadline: string;
  company: {
    name: string;
    creditCode: string | null;
    legalPerson: string | null;
    address: string | null;
    contactName: string | null;
    contactPhone: string | null;
  };
  sealDataUri: string | null;
  quoteHeaderText: string | null;
  quoteFooterText: string | null;
  lines: QuoteLine[];
  bidPrice: number;
  generatedAt: Date;
}): string {
  const itemRows = params.lines
    .map(
      (line) => `<tr>
        <td class="center">${line.no}</td>
        <td>${escapeHtml(line.name)}</td>
        <td>${escapeHtml(line.spec || "—")}</td>
        <td class="center">${escapeHtml(line.unit || "—")}</td>
        <td class="num">${line.qty === null ? "—" : line.qty}</td>
        <td class="num">${line.unitPrice === null ? "—" : line.unitPrice.toFixed(2)}</td>
        <td class="num">${line.amount.toFixed(2)}</td>
        <td>${escapeHtml(line.remark || "")}</td>
      </tr>`,
    )
    .join("\n");

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>报价文件 - ${escapeHtml(params.projectName)}</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  html, body { margin: 0; padding: 0; }
  body {
    color: #111827;
    font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC",
      "Source Han Sans SC", "WenQuanYi Micro Hei", sans-serif;
    font-size: 12px;
    line-height: 1.6;
  }
  h1 { margin: 0 0 4px; text-align: center; font-size: 22px; letter-spacing: 6px; }
  .sub { margin-bottom: 14px; text-align: center; color: #4b5563; font-size: 11.5px; }
  table { width: 100%; border-collapse: collapse; }
  .meta { margin-bottom: 10px; }
  .meta th, .meta td { border: 1px solid #374151; padding: 5px 7px; font-size: 11.5px; }
  .meta th { width: 17%; background: #f3f4f6; text-align: left; font-weight: 600; }
  .section-title { margin: 14px 0 6px; font-size: 13px; font-weight: 700; }
  .items th, .items td { border: 1px solid #374151; padding: 5px 6px; font-size: 11px; vertical-align: middle; }
  .items th { background: #f3f4f6; font-weight: 600; }
  .template-text { margin: 8px 0 10px; padding: 8px 10px; border: 1px solid #d1d5db; background: #fafafa; font-size: 11px; line-height: 1.8; white-space: pre-wrap; }
  .center { text-align: center; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .total td { font-weight: 700; background: #f9fafb; }
  .sign { position: relative; margin-top: 28px; min-height: 140px; }
  .sign p { margin: 0 0 10px; }
  .seal { position: absolute; right: 30px; top: 8px; width: 120px; height: 120px; object-fit: contain; opacity: 0.92; }
  .note { margin-top: 18px; color: #4b5563; font-size: 10.5px; line-height: 1.7; }
  .foot { margin-top: 12px; color: #6b7280; font-size: 10px; }
</style>
</head>
<body>
  <h1>报价文件</h1>
  <div class="sub">项目名称：${escapeHtml(params.projectName)}　项目编号：${escapeHtml(params.projectCode)}</div>

  <table class="meta">
    <tr><th>采购人</th><td>${escapeHtml(params.purchaser)}</td><th>项目编号</th><td>${escapeHtml(params.projectCode)}</td></tr>
    <tr><th>投标截止</th><td>${escapeHtml(params.bidDeadline)}</td><th>投标人</th><td>${escapeHtml(params.company.name)}</td></tr>
  </table>

  <div class="section-title">一、投标人信息</div>
  <table class="meta">
    <tr><th>投标人全称</th><td>${escapeHtml(params.company.name)}</td><th>统一社会信用代码</th><td>${escapeHtml(params.company.creditCode ?? "—")}</td></tr>
    <tr><th>法定代表人</th><td>${escapeHtml(params.company.legalPerson ?? "—")}</td><th>联系人 / 电话</th><td>${escapeHtml(
      [params.company.contactName, params.company.contactPhone].filter(Boolean).join(" / ") || "—",
    )}</td></tr>
    <tr><th>注册地址</th><td colspan="3">${escapeHtml(params.company.address ?? "—")}</td></tr>
  </table>

  <div class="section-title">二、报价明细</div>
  ${params.quoteHeaderText ? `<div class="template-text">${escapeHtml(params.quoteHeaderText)}</div>` : ""}
  <table class="items">
    <thead>
      <tr>
        <th style="width:6%">序号</th>
        <th style="width:19%">名称</th>
        <th style="width:23%">规格型号</th>
        <th style="width:7%">单位</th>
        <th style="width:8%">数量</th>
        <th style="width:12%">单价（元）</th>
        <th style="width:13%">金额（元）</th>
        <th>备注</th>
      </tr>
    </thead>
    <tbody>
      ${itemRows}
      <tr class="total">
        <td colspan="6" class="num">合计</td>
        <td class="num">${params.bidPrice.toFixed(2)}</td>
        <td></td>
      </tr>
      <tr>
        <td colspan="6" class="num">人民币（大写）</td>
        <td colspan="2">${escapeHtml(chineseAmount(params.bidPrice))}</td>
      </tr>
    </tbody>
  </table>

  ${params.quoteFooterText ? `<div class="template-text">${escapeHtml(params.quoteFooterText)}</div>` : ""}

  <div class="note">
    说明：本报价文件按招标文件要求编制，报价包含完成本项目所需的全部费用；最终以采购人确认的合同条款为准。
  </div>

  <div class="sign">
    <p>投标人（盖章）：${escapeHtml(params.company.name)}</p>
    <p>法定代表人或授权代表（签字）：</p>
    <p>日期：${escapeHtml(formatDate(params.generatedAt).slice(0, 10))}</p>
    ${params.sealDataUri ? `<img class="seal" src="${params.sealDataUri}" alt="公司公章" />` : ""}
  </div>

  <div class="foot">生成时间：${escapeHtml(formatDate(params.generatedAt))}　本文件由投标作业系统生成。</div>
</body>
</html>
`;
}

function specCells(
  columns: string[],
  line: QuoteLine,
  fields: ParsedFields,
  taxAware: boolean,
): string[] {
  const remark = line.remark ?? "";
  const packageNo = remark.match(/包件号[：:]\s*([A-Za-z0-9_-]+)/)?.[1] ?? "";
  const text = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : "";

  return columns.map((column) => {
    const key = column.replace(/\s+/g, "");
    if (/包件号/.test(key)) return packageNo || text(fields.batch) || "—";
    if (/服务名称|^名称$|品名/.test(key)) return line.name || "—";
    if (/服务明细|规格型号|规格/.test(key)) return line.spec || remark || "—";
    if (/单位/.test(key)) return line.unit || "—";
    if (/数量/.test(key)) return line.qty === null ? "—" : String(line.qty);
    if (/不含税.*单价/.test(key)) {
      // 报价数据没有税率时，无法可靠拆分含税/不含税，宁可留空也不填错。
      if (taxAware) return "—";
      return line.unitPrice === null ? "—" : line.unitPrice.toFixed(2);
    }
    if (/含税.*单价/.test(key)) {
      return line.unitPrice === null ? "—" : line.unitPrice.toFixed(2);
    }
    if (/单价/.test(key)) {
      return line.unitPrice === null ? "—" : line.unitPrice.toFixed(2);
    }
    if (/税率/.test(key)) return "—";
    if (/不含税.*(总价|金额)/.test(key)) return taxAware ? "—" : line.amount.toFixed(2);
    if (/(含税.*)?(总价|金额)/.test(key)) return line.amount.toFixed(2);
    if (/到货时间|交货期|交付/.test(key)) {
      return text(fields.delivery) || "—";
    }
    if (/交货地点|送货地址|地点/.test(key)) {
      return text(fields.projectLocation) || "—";
    }
    if (/备注/.test(key)) return remark || "—";
    return "—";
  });
}

function bidStartMarker(title: string): string {
  const normalized = title.replace(/\s+/g, " ").trim();
  const chapter = normalized.match(/^第[一二三四五六七八九十百]+章\s*\S+/);
  if (chapter) return chapter[0];
  return normalized.split(" ")[0] || normalized;
}

function templateQuoteRows(
  columns: string[],
  lines: QuoteLine[],
  requirements: RequirementLine[],
  fields: ParsedFields,
): DocxQuoteRow[] {
  const taxAware = columns.some((column) => /含税/.test(column));
  const text = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : "";

  return lines.map((line, index) => {
    const requirement = requirements[index];
    const row: DocxQuoteRow = {};
    columns.forEach((column, columnIndex) => {
      const key = column.replace(/\s+/g, "");
      let value = "";
      if (/包件号/.test(key)) value = text(fields.batch);
      else if (/服务名称|物资名称|物料名称|^名称$|品名/.test(key)) {
        value = requirement?.name || line.name;
      } else if (/服务明细|规格型号|规格/.test(key)) {
        value = requirement?.spec || line.spec;
      } else if (/单位/.test(key)) value = requirement?.unit || line.unit;
      else if (/数量/.test(key)) {
        const qty = requirement?.qty ?? line.qty;
        value = qty === null || qty === undefined ? "" : String(qty);
      } else if (/不含税.*单价/.test(key)) value = taxAware ? "" : line.unitPrice?.toFixed(2) ?? "";
      else if (/含税.*单价|^单价/.test(key)) value = line.unitPrice?.toFixed(2) ?? "";
      else if (/税率/.test(key)) value = "";
      else if (/不含税.*(总价|金额|合价)/.test(key)) value = taxAware ? "" : line.amount.toFixed(2);
      else if (/(含税.*)?(总价|金额|合价)/.test(key)) value = line.amount.toFixed(2);
      else if (/到货时间|交货期|交货日期|交付/.test(key)) {
        value = line.deliveryDate || text(fields.delivery);
      }
      else if (/品牌/.test(key)) value = line.brand || line.remark;
      row[String(columnIndex)] = value;
    });
    return row;
  });
}

function specTableHtml(
  table: BidDocumentTable,
  lines: QuoteLine[],
  fields: ParsedFields,
  quote: boolean,
): string {
  const rows = quote && lines.length > 0
    ? lines
        .map(
          (line) =>
            `<tr>${specCells(table.columns, line, fields, table.columns.some((column) => /含税/.test(column)))
              .map((cell) => `<td>${escapeHtml(cell)}</td>`)
              .join("")}</tr>`,
        )
        .join("")
    : `<tr>${table.columns.map(() => "<td>—</td>").join("")}</tr>`;

  return `
  ${table.headerText ? `<div class="template-text">${escapeHtml(table.headerText)}</div>` : ""}
  <table class="items${table.columns.length > 9 ? " dense" : ""}">
    <thead><tr>${table.columns
      .map((column) => `<th>${escapeHtml(column)}</th>`)
      .join("")}</tr></thead>
    <tbody>${rows}</tbody>
  </table>
  ${table.footerText ? `<div class="template-text">${escapeHtml(table.footerText)}</div>` : ""}`;
}

function buildSpecHtml(params: {
  projectName: string;
  projectCode: string;
  purchaser: string;
  bidDeadline: string;
  company: {
    name: string;
    creditCode: string | null;
    legalPerson: string | null;
    address: string | null;
    contactName: string | null;
    contactPhone: string | null;
  };
  sealDataUri: string | null;
  licenseDataUri: string | null;
  bankAccountDataUri: string | null;
  lines: QuoteLine[];
  bidPrice: number;
  generatedAt: Date;
  spec: BidDocumentSpec;
  fields: ParsedFields;
}): string {
  const quoteTable = params.spec.quoteTable;
  const chapters = params.spec.chapters
    .filter(
      (chapter) =>
        chapter.partOfBid !== false &&
        Boolean(
          chapter.templateText ||
            chapter.tables.length > 0 ||
            chapter.requiredAttachments.length > 0,
        ),
    )
    .map((chapter) => {
      const tableHtml = chapter.tables
        .map((table) =>
          specTableHtml(
            table,
            params.lines,
            params.fields,
            table.title === quoteTable?.title,
          ),
        )
        .join("\n");
      const tableHeaders = new Set(
        chapter.tables
          .map((table) => (table.headerText ?? "").trim())
          .filter(Boolean),
      );
      const templateText =
        chapter.templateText && !tableHeaders.has(chapter.templateText.trim())
          ? chapter.templateText
          : null;
      return `
    <section class="chapter">
      <div class="chapter-title">${escapeHtml(chapter.title)}</div>
      ${templateText ? `<div class="template-text">${escapeHtml(templateText)}</div>` : ""}
      ${tableHtml}
      ${chapter.requiredAttachments.length > 0 ? `<div class="attach-note">本章附件：${chapter.requiredAttachments.map(escapeHtml).join("、")}</div>` : ""}
    </section>`;
    });

  const quoteInChapters = params.spec.chapters.some((chapter) =>
    chapter.tables.some((table) => table.title === quoteTable?.title),
  );
  const quoteSection =
    quoteTable && !quoteInChapters
      ? `<section class="chapter"><div class="chapter-title">${escapeHtml(quoteTable.title)}</div>${specTableHtml(quoteTable, params.lines, params.fields, true)}</section>`
      : "";

  const imageSection = [
    params.licenseDataUri
      ? `<section class="chapter"><div class="chapter-title">营业执照</div><img class="attachment-image" src="${params.licenseDataUri}" alt="营业执照" /></section>`
      : "",
    params.bankAccountDataUri
      ? `<section class="chapter"><div class="chapter-title">公司银行账户</div><img class="attachment-image" src="${params.bankAccountDataUri}" alt="公司银行账户" /></section>`
      : "",
  ].filter(Boolean).join("\n");

  const missingAttachments = params.spec.requiredAttachments.filter(
    (item) => !/营业执照|银行账户/.test(item),
  );

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>报价文件 - ${escapeHtml(params.projectName)}</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  html, body { margin: 0; padding: 0; }
  body { color: #111827; font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Micro Hei", sans-serif; font-size: 12px; line-height: 1.7; }
  h1 { margin: 0 0 4px; text-align: center; font-size: 22px; letter-spacing: 5px; }
  .sub { margin-bottom: 14px; text-align: center; color: #4b5563; font-size: 11.5px; }
  .meta { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
  .meta th, .meta td { border: 1px solid #374151; padding: 5px 7px; font-size: 11.5px; }
  .meta th { width: 17%; background: #f3f4f6; text-align: left; font-weight: 600; }
  .chapter { margin-top: 16px; break-inside: avoid; }
  .chapter-title { margin: 0 0 7px; font-size: 14px; font-weight: 700; }
  .template-text { margin: 8px 0 10px; white-space: pre-wrap; font-size: 11.5px; line-height: 1.9; }
  .items { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .items th, .items td { border: 1px solid #374151; padding: 4px 5px; font-size: 9.5px; vertical-align: top; word-break: break-word; }
  .items.dense th, .items.dense td { padding: 3px 3px; font-size: 8px; line-height: 1.45; }
  .items th { background: #f3f4f6; font-weight: 600; }
  .attach-note { margin-top: 6px; color: #4b5563; font-size: 10.5px; }
  .attachment-image { display: block; max-width: 100%; max-height: 620px; margin: 10px auto; object-fit: contain; }
  .total-note { margin-top: 8px; font-size: 11.5px; font-weight: 600; text-align: right; }
  .sign { margin-top: 28px; min-height: 120px; position: relative; }
  .sign p { margin: 0 0 10px; }
  .seal { position: absolute; right: 30px; top: 0; width: 120px; height: 120px; object-fit: contain; opacity: 0.92; }
  .note { margin-top: 16px; color: #4b5563; font-size: 10.5px; line-height: 1.7; }
  .foot { margin-top: 12px; color: #6b7280; font-size: 10px; }
</style>
</head>
<body>
  <h1>报价文件</h1>
  <div class="sub">项目名称：${escapeHtml(params.projectName)}　项目编号：${escapeHtml(params.projectCode)}</div>
  <table class="meta">
    <tr><th>采购人</th><td>${escapeHtml(params.purchaser)}</td><th>投标截止</th><td>${escapeHtml(params.bidDeadline)}</td></tr>
    <tr><th>投标人</th><td>${escapeHtml(params.company.name)}</td><th>统一社会信用代码</th><td>${escapeHtml(params.company.creditCode ?? "—")}</td></tr>
    <tr><th>法定代表人</th><td>${escapeHtml(params.company.legalPerson ?? "—")}</td><th>联系人 / 电话</th><td>${escapeHtml([params.company.contactName, params.company.contactPhone].filter(Boolean).join(" / ") || "—")}</td></tr>
    <tr><th>注册地址</th><td colspan="3">${escapeHtml(params.company.address ?? "—")}</td></tr>
  </table>

  ${chapters.join("\n")}
  ${quoteSection}
  <div class="total-note">合计（含税）：${money(params.bidPrice)}　${escapeHtml(chineseAmount(params.bidPrice))}</div>

  ${missingAttachments.length > 0 ? `<div class="attach-note">招标文件还要求：${missingAttachments.map(escapeHtml).join("、")}（请人工补充）</div>` : ""}
  ${imageSection}

  <div class="sign">
    <p>投标人（盖章）：${escapeHtml(params.company.name)}</p>
    <p>法定代表人或授权代表（签字）：</p>
    <p>日期：${escapeHtml(formatDate(params.generatedAt).slice(0, 10))}</p>
    ${params.sealDataUri ? `<img class="seal" src="${params.sealDataUri}" alt="公司公章" />` : ""}
  </div>
  <div class="foot">生成时间：${escapeHtml(formatDate(params.generatedAt))}　格式来源：${escapeHtml(params.spec.sourceFile ?? "招标文件")}</div>
</body>
</html>`;
}

/**
 * 生成报价文件：generateDocument({ opportunityId, companyId })
 * 前置：已定商 + 成本卡已签署 + 选择投标公司；
 * 输出 PDF，重复生成覆盖同一路径并清理旧的报价文件。
 */
export async function generateDocument(
  input: GenerateDocumentInput,
): Promise<ActionResult<GenerateDocumentResult>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  const companyId = pickId(input, "companyId");
  if (companyId === null) {
    return { ok: false, code: "INVALID_ID", error: "请选择用于报价的投标公司" };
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

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    if (!company) {
      return { ok: false, code: "NOT_FOUND", error: "所选公司不存在，请重新选择" };
    }
    if (company.status !== "ACTIVE") {
      return { ok: false, code: "GATE_BLOCKED", error: "所选公司已停用，请更换公司" };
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
    const fileName = `${opportunity.id}-${safeFileName(caseNo)}.pdf`;
    const storageKey = `generated/${fileName}`;

    const bidPrice =
      decimalToNumber(opportunity.bidPrice) ?? cost.suggestedPrice;
    const generatedAt = new Date();

    const requirements = parsed?.requirements ?? [];
    const quoteItems = readQuoteItems(quote.items);
    const baseAmounts =
      requirements.length > 0
        ? requirements.map((_item, index) => quoteItems[index]?.amount ?? 0)
        : quoteItems.map((item) => item.amount);
    const baseTotal = baseAmounts.reduce((sum, value) => sum + value, 0);

    let lines: QuoteLine[];
    if (baseTotal <= 0) {
      lines = [
        {
          no: 1,
          name: "项目报价",
          spec: "",
          unit: "项",
          qty: 1,
          unitPrice: round2(bidPrice),
          amount: round2(bidPrice),
          remark: "",
          brand: "",
          deliveryDate: "",
        },
      ];
    } else {
      const factor = bidPrice / baseTotal;
      const sources =
        requirements.length > 0
          ? requirements.map((item, index) => ({
              name: item.name,
              spec: item.spec,
              unit: item.unit,
              qty: item.qty,
              remark: item.remark ?? "",
              brand: quoteItems[index]?.brand ?? "",
              deliveryDate: quoteItems[index]?.deliveryDate ?? "",
            }))
          : quoteItems.map((item) => ({
              name: item.name,
              spec: item.spec,
              unit: item.unit || "",
              qty: item.qty,
              remark: item.remark || "",
              brand: item.brand || "",
              deliveryDate: item.deliveryDate || "",
            }));

      lines = sources.map((item, index) => {
        const amount = round2((baseAmounts[index] ?? 0) * factor);
        const qty = item.qty || null;
        return {
          no: index + 1,
          name: item.name,
          spec: item.spec,
          unit: item.unit,
          qty,
          unitPrice: qty ? round2(amount / qty) : null,
          amount,
          remark: item.remark,
          brand: item.brand,
          deliveryDate: item.deliveryDate,
        };
      });

      const diff = round2(bidPrice - lines.reduce((sum, line) => sum + line.amount, 0));
      if (lines.length > 0) {
        const last = lines[lines.length - 1];
        last.amount = round2(last.amount + diff);
        if (last.qty) last.unitPrice = round2(last.amount / last.qty);
      }
    }

    const [sealDataUri, licenseDataUri, bankAccountDataUri] = await Promise.all([
      storageImageDataUri(company.sealPath, { maxWidth: 600, format: "png" }),
      storageImageDataUri(company.businessLicensePath, { maxWidth: 1600, quality: 82 }),
      storageImageDataUri(company.bankAccountPath, { maxWidth: 1600, quality: 82 }),
    ]);

    const documentSpec = readBidDocumentSpec(
      opportunity.bidDocumentSpecJson,
      opportunity.id.toString(),
    );
    const quoteChapter = documentSpec?.chapters.find((chapter) =>
      chapter.tables.some((table) => table.title === documentSpec.quoteTable?.title),
    );
    const quoteHeaderText =
      documentSpec?.quoteTable?.headerText ?? quoteChapter?.templateText ?? null;
    const quoteFooterText = documentSpec?.quoteTable?.footerText ?? null;
    const companyInfo = {
      name: company.name,
      creditCode: company.creditCode,
      legalPerson: company.legalPerson,
      address: company.address,
      contactName: company.contactName,
      contactPhone: company.contactPhone,
    };

    const html = documentSpec
      ? buildSpecHtml({
          projectName: opportunity.title,
          projectCode: caseNo,
          purchaser: opportunity.purchaser ?? "—",
          bidDeadline: opportunity.bidDeadline
            ? formatDate(opportunity.bidDeadline)
            : "未设置",
          company: companyInfo,
          sealDataUri,
          licenseDataUri,
          bankAccountDataUri,
          lines,
          bidPrice,
          generatedAt,
          spec: documentSpec,
          fields: parsed?.fields ?? {},
        })
      : buildHtml({
          projectName: opportunity.title,
          projectCode: caseNo,
          purchaser: opportunity.purchaser ?? "—",
          bidDeadline: opportunity.bidDeadline
            ? formatDate(opportunity.bidDeadline)
            : "未设置",
          company: companyInfo,
          sealDataUri,
          quoteHeaderText,
          quoteFooterText,
          lines,
          bidPrice,
          generatedAt,
        });

    const previousFiles = readFiles(opportunity.bidFiles);
    for (const oldFile of previousFiles) {
      if (oldFile.type !== "QUOTE") continue;
      const oldKey = toStorageKey(oldFile.path);
      if (oldKey?.startsWith("generated/")) {
        await removeStorageFile(oldKey).catch(() => undefined);
      }
    }

    let pdf: Buffer | null = null;
    let renderer = "html";
    if (documentSpec && documentSpec.quoteTable) {
      const sourceFile = readFiles(opportunity.files).find(
        (file) =>
          file.type === "TENDER" && /\.docx?$/i.test(file.path),
      );
      const startChapter =
        documentSpec.chapters.find(
          (chapter) =>
            chapter.partOfBid !== false && /报价|投标|响应/.test(chapter.title),
        ) ?? documentSpec.chapters.find((chapter) => chapter.partOfBid !== false);
      if (sourceFile && startChapter) {
        try {
          const result = await renderBidFromDocx({
            sourceFile: sourceFile.path,
            startMarker: bidStartMarker(startChapter.title),
            company: companyInfo,
            quote: {
              columns: documentSpec.quoteTable.columns,
              rows: templateQuoteRows(
                documentSpec.quoteTable.columns,
                lines,
                requirements,
                parsed?.fields ?? {},
              ),
            },
            images: {
              seal: company.sealPath,
              license: company.businessLicensePath,
              bankAccount: company.bankAccountPath,
            },
            generatedAt,
          });
          pdf = result.pdf;
          renderer = "docx";
        } catch (error) {
          console.warn("[generateDocument] 原版式生成失败，回退 HTML 模板", error);
        }
      }
    }
    if (!pdf) {
      pdf = await htmlToPdf(html);
    }
    const stored = await writeStorageFile(storageKey, pdf, {
      contentType: "application/pdf",
      upsert: true,
    });
    const fileUrl = stored.url;

    const file: DemoFile = {
      name: fileName,
      type: "QUOTE",
      path: fileUrl,
      size: stored.size,
    };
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
          documentCompanyId: company.id,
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
          summary: `生成报价文件 ${fileName}（${stored.size} 字节，投标公司：${company.name}，渲染：${renderer}）`,
          before: { bidFiles: previousFiles },
          after: {
            bidFiles: nextFiles,
            fileUrl,
            bidPrice,
            companyId: company.id,
            companyName: company.name,
            renderer,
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
    return {
      ok: false,
      error: "报价文件生成失败，请稍后重试（如持续失败请联系管理员检查 Chromium）",
    };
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
        documentCompanyId:
          opportunity.documentCompanyId === null
            ? null
            : opportunity.documentCompanyId.toString(),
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
