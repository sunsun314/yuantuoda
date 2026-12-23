import type { Page } from "@playwright/test";

export interface ExtractedItem {
  lineNo: number;
  name: string;
  spec: string;
  unit: string;
  qty: number;
  remark?: string;
}

export interface PageTableSnapshot {
  rows: string[][];
  /** 表格附近标题 / 容器文本，用于识别“物资需求一览表 / 询价采购文件” */
  context: string;
}

function cleanHeader(value: string): string {
  return value.replace(/\s+/g, "").replace(/[（(].*?[）)]/g, "");
}

function text(value: unknown): string {
  return String(value ?? "").replace(/\r?\n/g, " ").trim();
}

function findColumn(headers: string[], patterns: RegExp[]): number {
  for (const pattern of patterns) {
    const index = headers.findIndex((header) => pattern.test(header));
    if (index >= 0) return index;
  }
  return -1;
}

function parseQty(value: string): number {
  const normalized = text(value).replace(/,/g, "");
  const match = normalized.match(/-?\d+(?:\.\d+)?/);
  if (!match) return 0;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : 0;
}

/** 将任意二维表格解析为标的明细，兼容不同表头和合并表头行。 */
export function parseExtractedItemsFromRows(rows: string[][]): ExtractedItem[] {
  if (!Array.isArray(rows) || rows.length < 2) return [];
  const cleanedRows = rows
    .map((row) => (Array.isArray(row) ? row.map((cell) => text(cell)) : []))
    .filter((row) => row.some((cell) => cell.length > 0));
  if (cleanedRows.length < 2) return [];

  let headerIndex = -1;
  let nameIndex = -1;
  let specIndex = -1;
  let stdIndex = -1;
  let unitIndex = -1;
  let qtyIndex = -1;
  let noIndex = -1;
  let remarkIndex = -1;
  let leadIndex = -1;
  let addressIndex = -1;

  for (let index = 0; index < Math.min(cleanedRows.length, 4); index += 1) {
    const headers = cleanedRows[index].map(cleanHeader);
    const trustedName = findColumn(headers, [
      /^标的名称$/,
      /^物资名称$/,
      /^物料名称$/,
      /^产品名称$/,
      /^材料名称$/,
      /^货物名称$/,
      /^设备名称$/,
      /^品名$/,
      /^标的物名称$/,
    ]);
    // 排除“文件名称 / 附件名称”等非标的名称列
    const resolvedNameIndex =
      trustedName >= 0
        ? trustedName
        : headers.findIndex(
            (header) =>
              /名称/.test(header) &&
              !/文件名称|附件名称|图片名称|单位名称|项目名称|供应商名称/.test(header),
          );
    const candidateQty = findColumn(headers, [/需求数量/, /采购数量/, /数量/]);
    const candidateUnit = findColumn(headers, [/计量单位/, /^单位$/]);
    const candidateSpec = findColumn(headers, [
      /规格型号/,
      /型号规格/,
      /^规格$/,
      /^型号$/,
      /规格/,
      /型号/,
      /材质/,
    ]);
    const candidateStd = findColumn(headers, [
      /技术标准及要求/,
      /技术标准/,
      /技术参数/,
      /质量标准/,
      /质量要求/,
      /执行标准/,
    ]);
    const hasMaterialColumns =
      candidateQty >= 0 || candidateUnit >= 0 || candidateSpec >= 0 || candidateStd >= 0;
    const isFileTable = headers.some((header) => /文件名称|文件类型|附件名称/.test(header));
    if (
      resolvedNameIndex >= 0 &&
      !isFileTable &&
      (hasMaterialColumns || trustedName >= 0)
    ) {
      headerIndex = index;
      nameIndex = resolvedNameIndex;
      specIndex = candidateSpec;
      stdIndex = candidateStd;
      unitIndex = candidateUnit;
      qtyIndex = candidateQty;
      noIndex = findColumn(headers, [
        /^序号$/,
        /^行号$/,
        /物资序号/,
        /标的编号/,
        /物资编号/,
        /^编号$/,
        /^NO$/i,
      ]);
      remarkIndex = findColumn(headers, [/^备注$/, /备注/, /^说明$/, /说明/]);
      leadIndex = findColumn(headers, [
        /交货期/,
        /交货日期/,
        /到货时间/,
        /供货周期/,
        /交付时间/,
      ]);
      addressIndex = findColumn(headers, [/送货地址/, /交货地点/, /交货地址/]);
      break;
    }
  }
  if (headerIndex < 0 || nameIndex < 0) return [];

  const items: ExtractedItem[] = [];
  for (const row of cleanedRows.slice(headerIndex + 1)) {
    if (!row || row.length === 0) continue;
    const joined = row.join("");
    if (!joined.trim()) continue;
    if (/^(合计|总计|小计)/.test(row[0] ?? "") || /^(合计|总计|小计)/.test(joined)) {
      if (row.slice(0, 2).some((cell) => /合计|总计|小计/.test(cell))) continue;
    }
    const name = nameIndex >= 0 ? text(row[nameIndex]) : "";
    if (!name || name === "暂无数据" || /^(序号|名称|物资名称|物料名称|标的名称)$/.test(name)) {
      continue;
    }

    const specParts = [
      specIndex >= 0 ? text(row[specIndex]) : "",
      stdIndex >= 0 && stdIndex !== specIndex ? text(row[stdIndex]) : "",
    ].filter(Boolean);
    const remarkParts = [
      remarkIndex >= 0 ? text(row[remarkIndex]) : "",
      leadIndex >= 0 && text(row[leadIndex])
        ? `交货期：${text(row[leadIndex])}`
        : "",
      addressIndex >= 0 && text(row[addressIndex])
        ? `送货地址：${text(row[addressIndex])}`
        : "",
    ].filter(Boolean);
    const unit = (unitIndex >= 0 ? text(row[unitIndex]) : "") || "批";
    const qty = qtyIndex >= 0 ? parseQty(row[qtyIndex] ?? "") : 0;
    const lineNoRaw = noIndex >= 0 ? text(row[noIndex]).replace(/\D/g, "") : "";
    const lineNo = Number(lineNoRaw);

    items.push({
      lineNo: Number.isFinite(lineNo) && lineNo > 0 ? Math.trunc(lineNo) : items.length + 1,
      name: name.slice(0, 500),
      spec: specParts.join("；").slice(0, 1000),
      unit: unit.slice(0, 50),
      qty,
      ...(remarkParts.length > 0 ? { remark: remarkParts.join("；").slice(0, 1500) } : {}),
    });
    if (items.length >= 500) break;
  }
  return items;
}

export function parseExtractedItemsFromTables(tables: string[][][]): ExtractedItem[] {
  for (const rows of tables) {
    const items = parseExtractedItemsFromRows(rows);
    if (items.length > 0) return items;
  }
  return [];
}

/** 抓取页面全部表格及附近标题文本。 */
export async function extractPageTablesWithContext(
  page: Page,
): Promise<PageTableSnapshot[]> {
  return page.locator("table").evaluateAll((tables) =>
    tables.map((table: Element) => {
      const rows = Array.from(table.querySelectorAll("tr")).map((row) =>
        Array.from(row.querySelectorAll("th,td")).map((cell) =>
          (cell.textContent ?? "").trim(),
        ),
      );
      const contextParts: string[] = [];
      let node: Element | null = table;
      for (let depth = 0; depth < 6 && node; depth += 1) {
        const current: Element = node;
        const parent: Element | null = current.parentElement;
        if (!parent) break;
        const headings = parent.querySelectorAll(
          "h1,h2,h3,h4,h5,h6,.title,.section-title,.ant-card-head,[class*='title'],[class*='header']",
        );
        for (const heading of Array.from(headings).slice(0, 5)) {
          const headingElement = heading as Element;
          const value = (headingElement.textContent ?? "").replace(/\s+/g, " ").trim();
          if (value) contextParts.push(value.slice(0, 120));
        }
        const previous = current.previousElementSibling;
        if (previous) {
          const value = (previous.textContent ?? "").replace(/\s+/g, " ").trim();
          if (value) contextParts.push(value.slice(0, 120));
        }
        node = parent;
      }
      return {
        rows,
        context: Array.from(new Set(contextParts)).join(" ").slice(0, 800),
      };
    }),
  );
}

/** 从询价详情页提取「标的明细」表（正文兜底）。 */
export async function extractLineItems(page: Page): Promise<ExtractedItem[]> {
  const tables = await page.locator("table").evaluateAll((elements) =>
    elements.map((table) =>
      Array.from(table.querySelectorAll("tr")).map((row) =>
        Array.from(row.querySelectorAll("th,td")).map((cell) =>
          (cell.textContent ?? "").trim(),
        ),
      ),
    ),
  );
  return parseExtractedItemsFromTables(tables);
}

export function formatQty(value: number): string {
  return Number.isInteger(value) ? String(value) : String(value);
}
