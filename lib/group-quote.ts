/**
 * 按物料组询价与定商。
 * 一家供应商仍是一条报价；明细行带上组，比价和定商按组进行。
 */
import { parseJson } from "./json";
import type { MaterialTable, QuoteItem } from "./types";

export interface InquiryGroupSnapshot {
  groupId: string;
  groupName: string;
  rowIndexes: number[];
  supplierIds: string[];
}

export interface GroupQuoteSelection {
  groupId: string;
  groupName: string;
  quoteId: string;
  supplierId: string;
  supplierName: string;
  amount: number;
}

export interface GroupQuoteCost {
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  landedCost: number;
  supplierId: string;
  supplierName: string;
  quoteId: string;
}

interface StoredGroupItem {
  line_no: number;
  name: string;
  spec: string;
  unit: string;
  qty: number;
  unit_price: number;
  base_price: number | null;
  comprehensive_fee: number | null;
  tax_rate: number;
  amount: number;
  lead_days: number;
  remark: string;
  brand: string;
  delivery_date: string;
  package_no: string;
  group_id: string;
  group_name: string;
  row_index: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function columnIndex(columns: string[], patterns: RegExp[]): number {
  return columns.findIndex((column) => {
    const normalized = column.replace(/\s+/g, "").replace(/[（(].*?[）)]/g, "");
    return patterns.some((pattern) => pattern.test(normalized));
  });
}

function cellNumber(value: string): number {
  const num = Number(String(value ?? "").replace(/[,，\s]/g, ""));
  return Number.isFinite(num) ? num : 0;
}

export function readInquiryGroups(raw: string | null | undefined): InquiryGroupSnapshot[] {
  const value = parseJson<unknown>(raw, []);
  if (!Array.isArray(value)) return [];
  const groups: InquiryGroupSnapshot[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const groupId = typeof row.groupId === "string" ? row.groupId : "";
    if (!groupId) continue;
    const rowIndexes = Array.isArray(row.rowIndexes)
      ? row.rowIndexes.map((index) => Number(index)).filter((index) => Number.isInteger(index) && index >= 0)
      : [];
    const supplierIds = Array.isArray(row.supplierIds)
      ? row.supplierIds.map((id) => String(id)).filter(Boolean)
      : [];
    groups.push({
      groupId,
      groupName: typeof row.groupName === "string" && row.groupName ? row.groupName : "未命名组",
      rowIndexes,
      supplierIds,
    });
  }
  return groups;
}

export function readGroupSelections(raw: string | null | undefined): GroupQuoteSelection[] {
  const value = parseJson<unknown>(raw, []);
  if (!Array.isArray(value)) return [];
  const selections: GroupQuoteSelection[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const groupId = typeof row.groupId === "string" ? row.groupId : "";
    const quoteId = typeof row.quoteId === "string" ? row.quoteId : "";
    if (!groupId || !quoteId) continue;
    selections.push({
      groupId,
      groupName: typeof row.groupName === "string" ? row.groupName : "",
      quoteId,
      supplierId: typeof row.supplierId === "string" ? row.supplierId : "",
      supplierName: typeof row.supplierName === "string" ? row.supplierName : "",
      amount: Number.isFinite(Number(row.amount)) ? round2(Number(row.amount)) : 0,
    });
  }
  return selections;
}

export function selectionsComplete(
  groups: InquiryGroupSnapshot[],
  selections: GroupQuoteSelection[],
): boolean {
  if (groups.length === 0) return false;
  return groups.every((group) => selections.some((item) => item.groupId === group.groupId));
}

/** 按询价快照，为一家供应商生成只含其被选中组的报价行。 */
export function buildGroupQuoteItems(
  table: MaterialTable,
  groups: InquiryGroupSnapshot[],
  supplierId: string,
): StoredGroupItem[] {
  const columns = table.columns;
  const nameIndex = columnIndex(columns, [/物资名称/, /物料名称/, /名称/, /品名/]);
  const specIndex = columnIndex(columns, [
    /产品细节/,
    /规格型号/,
    /规格/,
    /型号/,
    /材质/,
    /技术标准/,
  ]);
  const unitIndex = columnIndex(columns, [/计量单位/, /^单位$/]);
  const qtyIndex = columnIndex(columns, [/数量/, /采购数量/]);
  const lineIndex = columnIndex(columns, [/序号/, /行号/]);
  const remarkIndex = columnIndex(columns, [/备注/]);
  const items: StoredGroupItem[] = [];
  for (const group of groups) {
    if (!group.supplierIds.includes(supplierId)) continue;
    for (const rowIndex of group.rowIndexes) {
      const row = table.rows[rowIndex];
      if (!row) continue;
      const name = (nameIndex >= 0 ? row[nameIndex] : "")?.trim() ?? "";
      if (!name) continue;
      const lineNo = Number(lineIndex >= 0 ? row[lineIndex] : rowIndex + 1);
      items.push({
        line_no: Number.isFinite(lineNo) && lineNo > 0 ? Math.trunc(lineNo) : rowIndex + 1,
        name,
        spec: specIndex >= 0 ? (row[specIndex] ?? "").trim() : "",
        unit: unitIndex >= 0 && row[unitIndex] ? row[unitIndex].trim() : "批",
        qty: qtyIndex >= 0 ? cellNumber(row[qtyIndex] ?? "") : 0,
        unit_price: 0,
        base_price: null,
        comprehensive_fee: null,
        tax_rate: 0,
        amount: 0,
        lead_days: 0,
        remark: remarkIndex >= 0 ? (row[remarkIndex] ?? "").trim() : "",
        brand: "",
        delivery_date: "",
        package_no: "",
        group_id: group.groupId,
        group_name: group.groupName,
        row_index: rowIndex,
      });
    }
  }
  return items;
}

export function groupLineAmount(items: QuoteItem[], groupId: string): number {
  return round2(
    items
      .filter((item) => item.groupId === groupId)
      .reduce((sum, item) => sum + (Number.isFinite(item.amount) ? item.amount : 0), 0),
  );
}

export function formatSelectionLabel(selections: GroupQuoteSelection[]): string {
  const bySupplier = new Map<string, { name: string; groups: string[] }>();
  for (const selection of selections) {
    const current = bySupplier.get(selection.supplierId) ?? {
      name: selection.supplierName,
      groups: [],
    };
    current.groups.push(selection.groupName || "未命名组");
    bySupplier.set(selection.supplierId, current);
  }
  return [...bySupplier.values()]
    .map((item) => `${item.name}（${item.groups.join("、")}）`)
    .join("、");
}

export interface SelectionQuoteInput {
  id: string;
  supplierId: string;
  supplierName: string;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  items: QuoteItem[];
}

/** 各组中标行金额合计，运费税费按该组货值占供应商全部行金额的比例分摊。 */
export function costFromSelections(
  groups: InquiryGroupSnapshot[],
  selections: GroupQuoteSelection[],
  quotes: SelectionQuoteInput[],
): GroupQuoteCost | null {
  if (!selectionsComplete(groups, selections)) return null;
  let goodsCost = 0;
  let freightCost = 0;
  let taxCost = 0;
  let otherCost = 0;
  let bestQuoteId = selections[0]?.quoteId ?? "";
  let bestAmount = -1;
  const refreshed: GroupQuoteSelection[] = [];
  for (const group of groups) {
    const selection = selections.find((item) => item.groupId === group.groupId);
    if (!selection) return null;
    const quote = quotes.find((item) => item.id === selection.quoteId);
    if (!quote) return null;
    const lineTotal = round2(quote.items.reduce((sum, item) => sum + item.amount, 0));
    const groupGoods = groupLineAmount(quote.items, group.groupId);
    const base = quote.goodsCost > 0 ? quote.goodsCost : lineTotal;
    const ratio = lineTotal > 0 ? groupGoods / lineTotal : 0;
    goodsCost += base * ratio;
    freightCost += quote.freightCost * ratio;
    taxCost += quote.taxCost * ratio;
    otherCost += quote.otherCost * ratio;
    refreshed.push({ ...selection, amount: round2(groupGoods), supplierName: quote.supplierName });
    if (groupGoods > bestAmount) {
      bestAmount = groupGoods;
      bestQuoteId = quote.id;
    }
  }
  const representative = quotes.find((item) => item.id === bestQuoteId) ?? quotes[0];
  if (!representative) return null;
  const goods = round2(goodsCost);
  const freight = round2(freightCost);
  const tax = round2(taxCost);
  const other = round2(otherCost);
  return {
    goodsCost: goods,
    freightCost: freight,
    taxCost: tax,
    otherCost: other,
    landedCost: round2(goods + freight + tax + other),
    supplierId: representative.supplierId,
    supplierName: formatSelectionLabel(refreshed),
    quoteId: representative.id,
  };
}

export function stitchSelectedItems(
  groups: InquiryGroupSnapshot[],
  selections: GroupQuoteSelection[],
  quotes: SelectionQuoteInput[],
): QuoteItem[] {
  const lines: QuoteItem[] = [];
  for (const group of groups) {
    const selection = selections.find((item) => item.groupId === group.groupId);
    if (!selection) continue;
    const quote = quotes.find((item) => item.id === selection.quoteId);
    if (!quote) continue;
    for (const item of quote.items) {
      if (item.groupId !== group.groupId) continue;
      lines.push(item);
    }
  }
  return lines;
}
