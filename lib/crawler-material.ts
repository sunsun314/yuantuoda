/**
 * 爬虫来源明细兜底：
 * - 大企汇：明细来自详情网页 / 详情接口的采购清单；
 * - 铁建云链（中建云采）：明细可能来自详情网页表格，也可能在采购文件附件中；
 * - 鲁班网：明细来自页面标的明细，并会生成「标的明细」附件。
 *
 * 附件解析优先；附件中没有可用物料表时，用爬虫已抓到的网页明细构造物料表。
 */
import type { MaterialTable, RequirementLine } from "./types";
import { normalizeRequirements } from "./mappers";
import { extractAcceptanceMethod } from "./material-acceptance";
import { standardizeMaterialTable } from "./material-standard";

const CRAWLER_SOURCES = new Set(["daqihui", "crccep", "crecgec"]);

const SOURCE_LABEL: Record<string, string> = {
  daqihui: "大企汇网页采购清单",
  crccep: "铁建云链详情页明细",
  crecgec: "鲁班网标的明细",
};

export function isCrawlerMaterialSource(source: string | null | undefined): boolean {
  return Boolean(source && CRAWLER_SOURCES.has(source));
}

function cell(value: unknown): string {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseQtyUnit(value: string): { qty: number; unit: string } {
  const normalized = value.trim();
  if (!normalized) return { qty: 0, unit: "批" };
  const match = normalized.match(/^([\d,]+(?:\.\d+)?)\s*(.*)$/);
  if (!match) return { qty: 0, unit: normalized.slice(0, 20) || "批" };
  const qty = Number(match[1].replace(/,/g, ""));
  return {
    qty: Number.isFinite(qty) ? qty : 0,
    unit: (match[2] || "批").trim() || "批",
  };
}

/**
 * 把网页 DOM 表格（二维数组）转换为需求行，识别常见物料表头。
 */
export function requirementsFromDomTables(
  tables: string[][][] | null | undefined,
): RequirementLine[] {
  if (!Array.isArray(tables)) return [];
  const result: RequirementLine[] = [];
  for (const table of tables.slice(0, 20)) {
    if (!Array.isArray(table) || table.length < 2) continue;
    const rows = table
      .map((row) =>
        Array.isArray(row) ? row.map((item) => cell(item)) : [],
      )
      .filter((row) => row.some((item) => item.length > 0));
    if (rows.length < 2) continue;

    let headerIndex = -1;
    let mapping: Record<string, number> = {};
    for (let index = 0; index < Math.min(rows.length, 3); index += 1) {
      const header = rows[index];
      const found: Record<string, number> = {};
      header.forEach((name, column) => {
        if (found.name === undefined && /物资名称|物料名称|标的名称|材料名称|货物名称|设备名称|产品名称|品名|名称/.test(name)) found.name = column;
        if (found.spec === undefined && /规格型号|型号规格|规格|型号|技术标准|技术参数/.test(name)) found.spec = column;
        if (found.unit === undefined && /计量单位|单位/.test(name)) found.unit = column;
        if (found.qty === undefined && /数量/.test(name)) found.qty = column;
        if (found.lineNo === undefined && /^序号$|^编号$|^行号$/.test(name)) found.lineNo = column;
        if (found.remark === undefined && /备注|说明|技术要求|交货期|送货地址/.test(name)) found.remark = column;
      });
      if (found.name !== undefined || found.spec !== undefined) {
        headerIndex = index;
        mapping = found;
        break;
      }
    }
    if (headerIndex < 0) continue;

    const block: Array<Record<string, unknown>> = [];
    for (const row of rows.slice(headerIndex + 1)) {
      const joined = row.join("");
      if (!joined) continue;
      if (/^(合计|总计|小计)/.test(row[0] ?? "") || /合计|总计/.test(joined) && row.length <= 2) continue;
      const name = mapping.name !== undefined ? row[mapping.name] ?? "" : "";
      const spec = mapping.spec !== undefined ? row[mapping.spec] ?? "" : "";
      if (!name && !spec) continue;
      if (/^(序号|名称|物资名称|物料名称)$/.test(name)) continue;
      const qtyRaw = mapping.qty !== undefined ? row[mapping.qty] ?? "" : "";
      const qtyParsed = parseQtyUnit(qtyRaw);
      const lineNoRaw = mapping.lineNo !== undefined ? Number(row[mapping.lineNo]) : NaN;
      block.push({
        lineNo: Number.isFinite(lineNoRaw) && lineNoRaw > 0
          ? Math.trunc(lineNoRaw)
          : result.length + block.length + 1,
        name: name || spec,
        spec,
        unit: mapping.unit !== undefined ? row[mapping.unit] || "批" : qtyParsed.unit,
        qty: qtyParsed.qty,
        remark: mapping.remark !== undefined ? row[mapping.remark] || null : null,
      });
      if (block.length >= 500) break;
    }
    if (block.length > 0) result.push(...normalizeRequirements(block));
    if (result.length >= 500) break;
  }
  return normalizeRequirements(result).slice(0, 500);
}

function parseHtmlTables(rawText: string): string[][][] {
  const tables: string[][][] = [];
  const tableMatches = rawText.match(/<table[\s\S]*?<\/table>/gi) ?? [];
  for (const tableHtml of tableMatches.slice(0, 20)) {
    const rows: string[][] = [];
    const rowMatches = tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
    for (const rowHtml of rowMatches) {
      const cells = [...rowHtml.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((match) =>
        cell(
          match[1]
            .replace(/<br\s*\/?>/gi, " ")
            .replace(/<[^>]+>/g, "")
            .replace(/&nbsp;/gi, " ")
            .replace(/&amp;/gi, "&")
            .replace(/&lt;/gi, "<")
            .replace(/&gt;/gi, ">")
            .replace(/&quot;/gi, '"')
            .replace(/&#39;/gi, "'"),
        ),
      );
      if (cells.length > 0) rows.push(cells);
    }
    if (rows.length > 0) tables.push(rows);
  }
  return tables;
}

/**
 * 从爬虫抓到的详情文字中解析采购清单：
 * 1) HTML 表格；
 * 2) 大企汇「1. 名称｜规格｜数量单位」清单行；
 * 3) 制表符 / 竖线分隔的文字表格。
 */
export function requirementsFromText(
  rawText: string | null | undefined,
): RequirementLine[] {
  const text = rawText ?? "";
  if (!text.trim()) return [];

  const htmlTables = parseHtmlTables(text);
  if (htmlTables.length > 0) {
    const fromHtml = requirementsFromDomTables(htmlTables);
    if (fromHtml.length > 0) return fromHtml;
  }

  const lines = text
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  // 大企汇清单：1. 盘圆钢筋｜Φ8mm｜7吨
  const pipeItems: Array<Record<string, unknown>> = [];
  for (const line of lines) {
    const match = line.match(/^(\d+)\s*[.、．)]\s*(.+)$/);
    if (!match) continue;
    const body = match[2].trim();
    if (!/[｜|]/.test(body)) continue;
    const parts = body.split(/\s*[｜|]\s*/).map((item) => item.trim());
    if (parts.length < 2) continue;
    const qtyUnit = parts.length >= 3 ? parseQtyUnit(parts[parts.length - 1]) : { qty: 0, unit: "批" };
    const spec = parts.length >= 3 ? parts[1] : parts[1] ?? "";
    const lineNo = Number(match[1]);
    pipeItems.push({
      lineNo: Number.isFinite(lineNo) && lineNo > 0 ? lineNo : pipeItems.length + 1,
      name: parts[0] || spec,
      spec: parts.length >= 3 ? spec : "",
      unit: qtyUnit.unit,
      qty: qtyUnit.qty,
      remark: parts.length > 3 ? parts.slice(2, -1).join("；") : null,
    });
  }
  if (pipeItems.length > 0) return normalizeRequirements(pipeItems).slice(0, 500);

  // 制表符或竖线分隔的表头 + 数据行
  const textTables: string[][][] = [];
  let current: string[][] = [];
  for (const line of lines) {
    const cells = line
      .split(/\t|\s*\|\s*/)
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    if (cells.length >= 3) {
      current.push(cells);
    } else if (current.length > 0) {
      if (current.length >= 2) textTables.push(current);
      current = [];
    }
  }
  if (current.length >= 2) textTables.push(current);
  if (textTables.length > 0) {
    return requirementsFromDomTables(textTables);
  }

  return [];
}

export function crawlerRequirements(input: {
  source: string | null | undefined;
  parsedRequirements?: RequirementLine[] | null;
  rawText?: string | null;
}): RequirementLine[] {
  if (!isCrawlerMaterialSource(input.source)) return [];
  const fromParsed = normalizeRequirements(input.parsedRequirements ?? []);
  if (fromParsed.length > 0) return fromParsed;
  return requirementsFromText(input.rawText);
}

/** 用爬虫网页明细构造物料表。 */
export function requirementsToMaterialTable(
  requirements: RequirementLine[],
  input: {
    source: string;
    extractedAt?: string;
    acceptanceMethod?: string | null;
  },
): MaterialTable | null {
  const rows = normalizeRequirements(requirements);
  if (rows.length === 0) return null;
  const sourceFile = SOURCE_LABEL[input.source] ?? "网页采购清单";
  const columns = ["序号", "物料名称", "规格型号", "单位", "数量", "备注"];
  const tableRows = rows.map((row) => [
    String(row.lineNo),
    row.name,
    row.spec || "",
    row.unit || "批",
    String(row.qty ?? 0),
    [
      row.remark ?? "",
      row.leadDays !== null && row.leadDays !== undefined
        ? `交货期：${row.leadDays}天`
        : "",
    ]
      .filter(Boolean)
      .join("；"),
  ]);
  // 表头含 物料名称/规格型号/单位/数量，基础分 6；大企汇网页清单是主数据源，略加权。
  const score = input.source === "daqihui" ? 8 : 6;
  return standardizeMaterialTable({
    id: `crawler:${input.source}#0`,
    columns,
    rows: tableRows,
    summaryRow: null,
    sourceFile,
    tableIndex: 0,
    page: null,
    score,
    extractedAt: input.extractedAt ?? new Date().toISOString(),
    acceptanceMethod: input.acceptanceMethod ?? null,
  });
}

export function crawlerMaterialTable(input: {
  source: string | null | undefined;
  parsedRequirements?: RequirementLine[] | null;
  rawText?: string | null;
}): MaterialTable | null {
  if (!isCrawlerMaterialSource(input.source)) return null;
  const requirements = crawlerRequirements(input);
  if (requirements.length === 0) return null;
  return requirementsToMaterialTable(requirements, {
    source: input.source ?? "",
    acceptanceMethod: extractAcceptanceMethod(input.rawText),
  });
}

type ProductField =
  | "lineNo"
  | "name"
  | "spec"
  | "unit"
  | "qty"
  | "remark"
  | "brand"
  | "delivery"
  | "basePrice"
  | "comprehensiveFee"
  | "unitPrice"
  | "taxRate"
  | "amount"
  | "location";

function normalizeProductHeader(value: string): string {
  return cell(value).replace(/[（(].*?[）)]/g, "").replace(/\s+/g, "").toUpperCase();
}

function productFieldOfHeader(value: string): ProductField | null {
  const header = normalizeProductHeader(value);
  if (!header) return null;
  if (/物资序号|^序号$|^行号$|^NO$/.test(header)) return "lineNo";
  if (/物资名称|物料名称|产品名称|标的名称|材料名称|货物名称|设备名称|品名|^名称$/.test(header)) return "name";
  if (/产品细节|规格型号|型号规格|^规格$|^型号$|规格/.test(header)) return "spec";
  if (/计量单位|^单位$/.test(header)) return "unit";
  if (/数量/.test(header)) return "qty";
  if (/基准价|信息价|网价/.test(header)) return "basePrice";
  if (/综合费|加工费|运费|服务费|浮动价/.test(header)) return "comprehensiveFee";
  if (/不含税.*单价/.test(header)) return null;
  if (/含税.*单价|到站.*单价|^单价$|报价/.test(header)) return "unitPrice";
  if (/税率|增值税率/.test(header)) return "taxRate";
  if (/不含税.*(合价|金额|总价)/.test(header)) return null;
  if (/含税.*(合价|金额|总价)|合价|金额|总价/.test(header)) return "amount";
  if (/交货期|交货日期|到货时间|交付时间/.test(header)) return "delivery";
  if (/交货地点|交货地址/.test(header)) return "location";
  if (/品牌/.test(header)) return "brand";
  if (/备注|说明/.test(header)) return "remark";
  return null;
}

function mapSourceRowToBase(
  baseColumns: string[],
  baseFields: Array<ProductField | null>,
  sourceColumns: string[],
  sourceFields: Array<ProductField | null>,
  row: string[],
): string[] {
  return baseColumns.map((baseColumn, baseIndex) => {
    const field = baseFields[baseIndex];
    if (field) {
      const sourceIndex = sourceFields.findIndex((item) => item === field);
      if (sourceIndex >= 0) return cell(row[sourceIndex]);
    }
    const normalized = normalizeProductHeader(baseColumn);
    const sourceIndex = sourceColumns.findIndex(
      (sourceColumn) => normalizeProductHeader(sourceColumn) === normalized,
    );
    return sourceIndex >= 0 ? cell(row[sourceIndex]) : "";
  });
}

function productKeyOfRow(
  sourceFields: Array<ProductField | null>,
  row: string[],
): string {
  const nameIndex = sourceFields.findIndex((field) => field === "name");
  const specIndex = sourceFields.findIndex((field) => field === "spec");
  const name = nameIndex >= 0 ? cell(row[nameIndex]) : "";
  const spec = specIndex >= 0 ? cell(row[specIndex]) : "";
  if (!name && !spec) return "";
  return `${name.replace(/\s+/g, "").toLowerCase()}||${spec.replace(/\s+/g, "").toLowerCase()}`;
}

/**
 * 大企汇产品明细合并：
 * - 多个附件/网页明细合并为一张表，当前页面只展示一个版本；
 * - 附件优先（有附件时以附件为准），网页明细仅补充附件中没有的产品；
 * - 按「名称 + 规格」去重，名称规格一致时保留附件里的行。
 */
export function mergeDaqihuiMaterialTables(
  tables: MaterialTable[],
  webTableId?: string | null,
): MaterialTable | null {
  if (tables.length === 0) return null;
  if (tables.length === 1) return tables[0] ?? null;

  const isWebTable = (table: MaterialTable) =>
    table.id === webTableId || table.sourceFile === "大企汇网页采购清单";
  const hasProductColumns = (table: MaterialTable) => {
    const fields = table.columns.map(productFieldOfHeader);
    return fields.some((field) => field === "name" || field === "spec");
  };
  const normalized = [...tables].sort((a, b) => {
    const aWeb = isWebTable(a) ? 1 : 0;
    const bWeb = isWebTable(b) ? 1 : 0;
    if (aWeb !== bWeb) return aWeb - bWeb;
    return b.score - a.score;
  });
  const usable = normalized.filter(hasProductColumns);
  const candidates = usable.length > 0 ? usable : normalized;
  const primary = candidates[0] ?? null;
  if (!primary) return null;
  if (candidates.length === 1) return primary;

  const baseColumns = [...primary.columns];
  const baseFields = baseColumns.map(productFieldOfHeader);
  const rows: string[][] = [];
  const seen = new Set<string>();

  for (const table of candidates) {
    const sourceFields = table.columns.map(productFieldOfHeader);
    for (const row of table.rows) {
      const key = productKeyOfRow(sourceFields, row);
      if (!key) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(
        mapSourceRowToBase(baseColumns, baseFields, table.columns, sourceFields, row),
      );
    }
  }

  if (rows.length === 0) return primary;
  return standardizeMaterialTable({
    ...primary,
    items: undefined,
    columns: baseColumns,
    rows,
    summaryRow: primary.summaryRow,
    acceptanceMethod:
      primary.acceptanceMethod ??
      candidates.find((table) => table.acceptanceMethod)?.acceptanceMethod ??
      null,
    groups: undefined,
    groupsSource: null,
    groupsSavedAt: null,
    groupsModel: null,
  });
}
