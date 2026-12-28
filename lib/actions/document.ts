"use server";

/**
 * 报价文件生成。
 *
 * - 生成物为 DOCX，写到共享存储 generated/{opportunityId}-{caseNo}.docx，通过 /files 路由访问；
 * - 使用业务员选择的投标公司信息与公章；
 * - bidFiles 以 JSON 数组存于 opportunity.bid_files，重复生成覆盖同路径条目；
 * - DOC_READY 且已生成报价文件后允许提交投标。
 */
import type { Opportunity, Supplier, SupplierQuote } from "@prisma/client";

import { prisma } from "../db";
import { decimalToNumber, pickId } from "../convert";
import { readCostJson } from "../cost";
import { stringifyJson } from "../json";
import {
  readGroupSelections,
  readInquiryGroups,
  selectionsComplete,
  stitchSelectedItems,
} from "../group-quote";
import { readParsed, readFiles, readQuoteItems } from "../mappers";
import {
  readBidDocumentSpec,
  type BidDocumentSpec,
  type BidDocumentTable,
} from "../bid-document-spec";
import { quoteColumnRole, usesBaseAndFee } from "../quote-columns";
import {
  openBidDocx,
  readQuoteTableColumns,
  renderBidFromDocx,
  type DocxQuoteRow,
} from "../docx-template";
import {
  readStorageFile,
  removeStorageFile,
  safeFileName,
  storageUrl,
  toStorageKey,
  writeStorageFile,
} from "../storage";
import type {
  ActionResult,
  DemoFile,
  DocumentState,
  GenerateDocumentInput,
  GenerateDocumentResult,
  GetDocumentsInput,
  IdInput,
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
  const digit = ["零", "壹", "贰", "叁", "肆", "伍", "陆", "柒", "捌", "玖"];
  const unit: string[][] = [
    ["元", "万", "亿", "兆"],
    ["", "拾", "佰", "仟"],
  ];
  let num = Math.round(Math.max(0, value) * 100);
  const fen = num % 10;
  const jiao = Math.floor(num / 10) % 10;
  num = Math.floor(num / 100);
  let str = "";
  if (jiao === 0 && fen === 0) {
    str = "整";
  } else {
    if (jiao > 0) str += `${digit[jiao]}角`;
    if (fen > 0) str += `${digit[fen]}分`;
  }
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
  basePrice: number | null;
  comprehensiveFee: number | null;
  taxRate: number | null;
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
      const role = quoteColumnRole(column);
      let value = "";
      const taxRate = line.taxRate ?? 0;
      const taxFactor = 1 + taxRate / 100;
      if (role === "unitPriceExclTax" && line.unitPrice !== null && taxFactor > 0) {
        value = (line.unitPrice / taxFactor).toFixed(2);
      } else if (role === "amountExclTax" && taxFactor > 0) {
        value = (line.amount / taxFactor).toFixed(2);
      } else if (role === "taxAmount" && taxFactor > 0) {
        value = (line.amount - line.amount / taxFactor).toFixed(2);
      } else if (role === "basePrice" && line.basePrice !== null) {
        value = line.basePrice.toFixed(2);
      } else if (
        role === "comprehensiveFee" &&
        line.comprehensiveFee !== null
      ) {
        value = line.comprehensiveFee.toFixed(2);
      } else if (/包件号/.test(key)) value = text(fields.batch);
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
 * 前置：已定商 + 最终确认卡已签署 + 选择投标公司；
 * 输出 DOCX，重复生成覆盖同一路径并清理旧的报价文件。需要 PDF 时由人工另行转换。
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
        error: "最终确认卡未签署，请先完成最终确认卡签署",
      };
    }

    const parsed = readParsed(opportunity.parsedJson);
    const caseNo =
      parsed?.notice?.caseNo ??
      opportunity.projectCode ??
      opportunity.id.toString();
    const fileName = `${opportunity.id}-${safeFileName(caseNo)}.docx`;
    const storageKey = `generated/${fileName}`;

    let bidPrice =
      decimalToNumber(opportunity.bidPrice) ?? cost.suggestedPrice;
    const generatedAt = new Date();

    const inquiryGroups = readInquiryGroups(opportunity.inquiryGroupsJson);
    const groupSelections = readGroupSelections(opportunity.groupSelectionsJson);
    const grouped =
      selectionsComplete(inquiryGroups, groupSelections);
    const groupedQuotes = grouped
      ? await prisma.supplierQuote.findMany({
          where: { opportunityId },
          include: { supplier: { select: { name: true } } },
        })
      : [];
    const quoteItems = grouped
      ? stitchSelectedItems(
          inquiryGroups,
          groupSelections,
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
        )
      : readQuoteItems(quote.items);
    const requirements = grouped ? [] : (parsed?.requirements ?? []);
    const baseAmounts =
      requirements.length > 0
        ? requirements.map((_item, index) => quoteItems[index]?.amount ?? 0)
        : quoteItems.map((item) => item.amount);
    const baseTotal = baseAmounts.reduce((sum, value) => sum + value, 0);

    const documentSpec = readBidDocumentSpec(
      opportunity.bidDocumentSpecJson,
      opportunity.id.toString(),
    );

    const rawTemplateId = input.templateId;
    const hasTemplateId =
      rawTemplateId !== undefined &&
      rawTemplateId !== null &&
      String(rawTemplateId).trim() !== "";
    const templateId = hasTemplateId ? pickId(rawTemplateId, "templateId") : null;
    if (hasTemplateId && templateId === null) {
      return { ok: false, code: "INVALID_ID", error: "报价模板 ID 不合法" };
    }
    const template =
      templateId !== null
        ? await prisma.quoteTemplate.findUnique({ where: { id: templateId } })
        : null;
    if (templateId !== null && !template) {
      return { ok: false, code: "NOT_FOUND", error: "报价模板不存在或已删除" };
    }

    let templateColumns: string[] | null = null;
    if (template) {
      const openedTemplate = await openBidDocx(storageUrl(template.filePath));
      try {
        templateColumns = await readQuoteTableColumns(openedTemplate.docxPath);
      } finally {
        await openedTemplate.close();
      }
      if (templateColumns.length === 0) {
        return {
          ok: false,
          code: "GATE_BLOCKED",
          error: "报价模板中没有找到报价表，无法生成报价文件。",
        };
      }
    }

    const baseFeeSchema = templateColumns
      ? usesBaseAndFee(templateColumns)
      : documentSpec?.quoteTable
        ? usesBaseAndFee(documentSpec.quoteTable.columns)
        : false;
    const hasBaseFeeItems = quoteItems.some(
      (item) => item.basePrice !== null || item.comprehensiveFee !== null,
    );

    let lines: QuoteLine[];
    if (baseFeeSchema && hasBaseFeeItems) {
      // 基准价 + 综合费的报价表：基准价属于招标口径，不能按毛利率整体缩放。
      lines = quoteItems.map((item, index) => {
        const requirement = requirements[index];
        const qty = item.qty || requirement?.qty || 0;
        const basePrice = item.basePrice ?? 0;
        const comprehensiveFee = item.comprehensiveFee ?? 0;
        const unitPrice = round2(basePrice + comprehensiveFee);
        return {
          no: index + 1,
          name: requirement?.name || item.name,
          spec: requirement?.spec || item.spec,
          unit: requirement?.unit || item.unit || "",
          qty: qty || null,
          unitPrice,
          amount: round2(qty * unitPrice),
          remark: requirement?.remark || item.remark || "",
          brand: item.brand || "",
          deliveryDate: item.deliveryDate || "",
          basePrice,
          comprehensiveFee,
          taxRate: item.taxRate ?? null,
        };
      });
      const total = round2(lines.reduce((sum, line) => sum + line.amount, 0));
      if (total > 0) bidPrice = total;
    } else if (baseTotal <= 0) {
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
          basePrice: null,
          comprehensiveFee: null,
          taxRate: null,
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
              basePrice: quoteItems[index]?.basePrice ?? null,
              comprehensiveFee: quoteItems[index]?.comprehensiveFee ?? null,
              taxRate: quoteItems[index]?.taxRate ?? null,
            }))
          : quoteItems.map((item) => ({
              name: item.name,
              spec: item.spec,
              unit: item.unit || "",
              qty: item.qty,
              remark: item.remark || "",
              brand: item.brand || "",
              deliveryDate: item.deliveryDate || "",
              basePrice: item.basePrice ?? null,
              comprehensiveFee: item.comprehensiveFee ?? null,
              taxRate: item.taxRate ?? null,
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
          basePrice: item.basePrice,
          comprehensiveFee:
            item.basePrice !== null && qty
              ? round2(amount / qty - item.basePrice)
              : item.comprehensiveFee,
          taxRate: item.taxRate,
        };
      });

      const diff = round2(bidPrice - lines.reduce((sum, line) => sum + line.amount, 0));
      if (lines.length > 0) {
        const last = lines[lines.length - 1];
        last.amount = round2(last.amount + diff);
        if (last.qty) last.unitPrice = round2(last.amount / last.qty);
      }
    }

    const companyInfo = {
      name: company.name,
      creditCode: company.creditCode,
      legalPerson: company.legalPerson,
      address: company.address,
      contactName: company.contactName,
      contactPhone: company.contactPhone,
    };

    const previousFiles = readFiles(opportunity.bidFiles);
    for (const oldFile of previousFiles) {
      if (oldFile.type !== "QUOTE") continue;
      const oldKey = toStorageKey(oldFile.path);
      if (oldKey?.startsWith("generated/")) {
        await removeStorageFile(oldKey).catch(() => undefined);
      }
    }

    const dateText = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(generatedAt);
    const projectCodeText =
      opportunity.tenderCode ?? opportunity.projectCode ?? "";
    const amountChinese = chineseAmount(bidPrice);
    const placeholders: Record<string, string> = {
      项目名称: opportunity.title,
      projectName: opportunity.title,
      项目编号: projectCodeText,
      projectCode: projectCodeText,
      招标编号: opportunity.tenderCode ?? "",
      tenderCode: opportunity.tenderCode ?? "",
      采购人: opportunity.purchaser ?? "",
      purchaser: opportunity.purchaser ?? "",
      公司名称: company.name,
      投标人名称: company.name,
      companyName: company.name,
      统一社会信用代码: company.creditCode ?? "",
      creditCode: company.creditCode ?? "",
      法定代表人: company.legalPerson ?? "",
      legalPerson: company.legalPerson ?? "",
      地址: company.address ?? "",
      address: company.address ?? "",
      联系人: company.contactName ?? "",
      contactName: company.contactName ?? "",
      联系电话: company.contactPhone ?? "",
      contactPhone: company.contactPhone ?? "",
      日期: dateText,
      date: dateText,
      投标总价: bidPrice.toFixed(2),
      totalAmount: bidPrice.toFixed(2),
      投标总价大写: amountChinese,
      amountChinese,
    };

    let filled;
    if (template && templateColumns) {
      const columns = templateColumns;
      filled = await renderBidFromDocx({
        sourceFile: storageUrl(template.filePath),
        startMarker: "",
        projectName: opportunity.title,
        totalAmount: bidPrice,
        amountChinese,
        company: companyInfo,
        quote: {
          columns,
          rows: templateQuoteRows(
            columns,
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
        placeholders,
        generatedAt,
      });
    } else {
      const tenderFiles = readFiles(opportunity.files).filter((file) => file.type === "TENDER");
      const sourceFile =
        tenderFiles.find((file) => /\.docx?$/i.test(file.path)) ??
        tenderFiles.find((file) => /\.zip$/i.test(file.path));
      if (!sourceFile) {
        return {
          ok: false,
          code: "GATE_BLOCKED",
          error: "报价文件按招标 Word 原件填充。请先上传 DOC、DOCX，或包含 Word 的 ZIP。",
        };
      }
      const startChapter = documentSpec?.chapters.find(
        (chapter) =>
          chapter.partOfBid !== false && /报价|投标|响应/.test(chapter.title),
      ) ?? documentSpec?.chapters.find((chapter) => chapter.partOfBid !== false);
      const opened = await openBidDocx(sourceFile.path);
      try {
        const columns = documentSpec?.quoteTable?.columns?.length
          ? documentSpec.quoteTable.columns
          : await readQuoteTableColumns(opened.docxPath);
        if (columns.length === 0) {
          return {
            ok: false,
            code: "GATE_BLOCKED",
            error: "招标 Word 中没有找到报价表，无法生成报价文件。",
          };
        }
        filled = await renderBidFromDocx({
          sourceFile: opened.docxPath,
          startMarker: startChapter ? bidStartMarker(startChapter.title) : "",
          projectName: opportunity.title,
          totalAmount: bidPrice,
          amountChinese,
          company: companyInfo,
          quote: {
            columns,
            rows: templateQuoteRows(
              columns,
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
          placeholders,
          generatedAt,
        });
      } finally {
        await opened.close();
      }
    }
    const stored = await writeStorageFile(storageKey, filled.docx, {
      contentType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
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
          summary: `生成报价文件 ${fileName}（${stored.size} 字节，投标公司：${company.name}，方式：${
            template ? `固定模板「${template.name}」` : "招标原件"
          }，格式：docx）`,
          before: { bidFiles: previousFiles },
          after: {
            bidFiles: nextFiles,
            fileUrl,
            bidPrice,
            companyId: company.id,
            companyName: company.name,
            format: "docx",
            templateId: template?.id ?? null,
            templateName: template?.name ?? null,
            sourceMode: template ? "TEMPLATE" : "TENDER_ORIGINAL",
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
      error:
        error instanceof Error && error.message
          ? error.message
          : "报价文件生成失败，请稍后重试",
    };
  }
}

/** 报价文件汇总：getDocuments({ opportunityId }) */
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
    return {
      ok: true,
      data: {
        files: readFiles(opportunity.bidFiles),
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
 * 前置：阶段为 PRICED（已生成报价文件）或 DOC_READY。
 * 成功后阶段推进为 SUBMITTED，并记录 bidAt 与 bid.submit 日志。
 */
export async function submitBid(input: {
  opportunityId: IdInput;
  actorId?: IdInput;
  confirmations: {
    fileCorrect: boolean;
    systemUploaded: boolean;
    bidCompleted: boolean;
  };
}): Promise<ActionResult<{ stage: string }>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  if (
    !input.confirmations?.fileCorrect ||
    !input.confirmations?.systemUploaded ||
    !input.confirmations?.bidCompleted
  ) {
    return {
      ok: false,
      code: "CONFIRMATION_REQUIRED",
      error: "请依次确认投标文件、系统上传和完成投标三项后再提交",
    };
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
    if (opportunity.stage !== "DOC_READY" && opportunity.stage !== "PRICED") {
      return {
        ok: false,
        code: "INVALID_STAGE",
        error: "当前阶段还不能完成投标",
      };
    }
    if (opportunity.stage === "PRICED") {
      const hasQuoteFile = readFiles(opportunity.bidFiles).some(
        (file) => file.type === "QUOTE",
      );
      if (!hasQuoteFile) {
        return {
          ok: false,
          code: "GATE_BLOCKED",
          error: "请先生成报价文件",
        };
      }
    }

    if (opportunity.stage === "PRICED") {
      const docReady = await transition({
        opportunityId,
        to: "DOC_READY",
        actorId: input.actorId,
      });
      if (!docReady.ok) return docReady;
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
          before: { stage: opportunity.stage, bidAt: null },
          after: {
            stage: "SUBMITTED",
            bidAt: now.toISOString(),
            bidPrice: decimalToNumber(opportunity.bidPrice),
            confirmations: input.confirmations,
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
