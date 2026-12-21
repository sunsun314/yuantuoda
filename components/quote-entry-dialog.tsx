"use client";

/**
 * 报价录入 / 编辑。
 *
 * 物料级报价：
 * - 默认从招标需求带出物料、规格、单位、数量；
 * - 支持手工逐行录入单价；
 * - 支持 Excel 导入/导出（物料名称/规格/单位/数量/单价或基准价+综合费/税率/备注）；
 * - 分项合计自动计算，报价总额默认等于分项合计，也允许人工修改。
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";

import { Button } from "@/components/button";
import { useToast } from "@/components/toast";
import type { SupplierOption } from "@/components/quote-data";
import { saveQuote } from "@/components/quote-data";
import { createSupplier, getSupplier } from "@/components/supplier-data";
import { SupplierFormDialog } from "@/components/supplier-form-dialog";
import type { SupplierDetail, SupplierInput } from "@/components/supplier-types";
import type {
  QuoteItemInput,
  QuoteSummary,
} from "@/components/quote-types";
import type { MaterialTable } from "@/lib/types";
import {
  quoteColumnByRole,
  quoteColumnRole,
  usesBaseAndFee,
  type QuoteColumnRole,
} from "@/lib/quote-columns";

interface QuoteRequirement {
  lineNo: number;
  name: string;
  spec: string;
  unit: string;
  qty: number;
  remark?: string;
}

interface QuoteEntryDialogProps {
  mode: "create" | "edit";
  opportunityId: string;
  initial?: QuoteSummary | null;
  suppliers: SupplierOption[];
  requirements?: QuoteRequirement[];
  materialTable?: MaterialTable | null;
  quoteColumns?: string[];
  onClose: () => void;
  onSaved: () => void;
  onSupplierCreated?: (supplier: SupplierOption) => void;
}

interface EditableItem {
  key: string;
  lineNo: string;
  name: string;
  spec: string;
  unit: string;
  qty: string;
  unitPrice: string;
  basePrice: string;
  comprehensiveFee: string;
  taxRate: string;
  remark: string;
  brand: string;
  brandRequired: boolean;
  brandHint: string;
  deliveryDate: string;
  deliveryRequired: boolean;
  deliveryHint: string;
  groupId?: string;
  groupName?: string;
  rowIndex?: number | null;
}

let itemSeed = 0;

function nextKey(): string {
  itemSeed += 1;
  return `item-${Date.now()}-${itemSeed}`;
}


function toNumber(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function money(value: number): string {
  return value.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function normalizeSupplierSearch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\s\-_（）()，,。.、/\\]+/g, "");
}

function isSubsequence(needle: string, haystack: string): boolean {
  if (!needle) return true;
  let index = 0;
  for (const char of haystack) {
    if (char === needle[index]) index += 1;
    if (index === needle.length) return true;
  }
  return false;
}

function supplierMatchesQuery(
  supplier: SupplierOption,
  query: string,
): boolean {
  const tokens = query
    .trim()
    .split(/\s+/)
    .map(normalizeSupplierSearch)
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const haystacks = [
    normalizeSupplierSearch(supplier.name),
    normalizeSupplierSearch(supplier.supplierCode ?? ""),
  ].filter(Boolean);
  return tokens.every((token) =>
    haystacks.some(
      (haystack) => haystack.includes(token) || isSubsequence(token, haystack),
    ),
  );
}

function emptyItem(lineNo: number): EditableItem {
  return {
    key: nextKey(),
    lineNo: String(lineNo),
    name: "",
    spec: "",
    unit: "",
    qty: "0",
    unitPrice: "",
    basePrice: "",
    comprehensiveFee: "",
    taxRate: "",
    remark: "",
    brand: "",
    brandRequired: false,
    brandHint: "",
    deliveryDate: "",
    deliveryRequired: false,
    deliveryHint: "",
  };
}

function itemsFromRequirements(requirements: QuoteRequirement[]): EditableItem[] {
  return requirements.map((item, index) => ({
    key: nextKey(),
    lineNo: String(item.lineNo || index + 1),
    name: item.name || "",
    spec: item.spec || "",
    unit: item.unit || "",
    qty: item.qty === null || item.qty === undefined ? "" : String(item.qty),
    unitPrice: "",
    basePrice: "",
    comprehensiveFee: "",
    taxRate: "",
    remark: item.remark || "",
    brand: "",
    brandRequired: false,
    brandHint: "",
    deliveryDate: "",
    deliveryRequired: false,
    deliveryHint: "",
  }));
}

function itemsFromInitial(items: QuoteSummary["items"]): EditableItem[] {
  return items.map((item, index) => ({
    key: nextKey(),
    lineNo: String(item.lineNo || index + 1),
    name: item.name || "",
    spec: item.spec || "",
    unit: item.unit || "",
    qty: String(item.qty ?? ""),
    unitPrice: item.unitPrice ? String(item.unitPrice) : "",
    basePrice:
      item.basePrice === null || item.basePrice === undefined
        ? ""
        : String(item.basePrice),
    comprehensiveFee:
      item.comprehensiveFee === null || item.comprehensiveFee === undefined
        ? ""
        : String(item.comprehensiveFee),
    taxRate:
      item.taxRate === null || item.taxRate === undefined
        ? ""
        : String(item.taxRate),
    remark: item.remark || "",
    brand: item.brand || "",
    brandRequired: false,
    brandHint: "",
    deliveryDate: item.deliveryDate || "",
    deliveryRequired: false,
    deliveryHint: "",
    groupId: item.groupId || "",
    groupName: item.groupName || "",
    rowIndex: item.rowIndex ?? null,
  }));
}

function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, "")
    .replace(/[（(].*?[）)]/g, "")
    .toUpperCase();
}

const HEADER_PATTERNS: Array<{
  field: keyof EditableItem | "amount";
  patterns: RegExp[];
}> = [
  { field: "lineNo", patterns: [/行号/, /序号/, /^NO$/] },
  {
    field: "name",
    patterns: [/物料名称/, /材料名称/, /产品名称/, /服务名称/, /名称/, /品名/],
  },
  { field: "spec", patterns: [/规格型号/, /规格/, /型号/, /服务明细/] },
  { field: "unit", patterns: [/^单位$/, /计量单位/] },
  { field: "qty", patterns: [/数量/, /采购数量/] },
  { field: "basePrice", patterns: [/基准价/, /信息价/, /网价/] },
  { field: "comprehensiveFee", patterns: [/综合费/, /加工费/, /服务费/, /浮动价/] },
  {
    field: "unitPrice",
    patterns: [/^(?!.*不含税).*含税.*单价/, /^(?!.*不含税).*到站.*单价/, /^(?!.*不含税).*单价/, /报价/],
  },
  { field: "taxRate", patterns: [/税率/] },
  {
    field: "amount",
    patterns: [/^(?!.*不含税).*含税.*(金额|合价|总价)/, /^(?!.*不含税).*(合价|金额|总价)/],
  },
  { field: "remark", patterns: [/备注/, /说明/] },
  { field: "brand", patterns: [/品牌/] },
  { field: "deliveryDate", patterns: [/交货日期/, /到货时间/, /交付时间/, /交货期/] },
];

function headerField(value: unknown): (typeof HEADER_PATTERNS)[number]["field"] | null {
  const normalized = normalizeHeader(value);
  if (!normalized) return null;
  for (const item of HEADER_PATTERNS) {
    if (item.patterns.some((pattern) => pattern.test(normalized))) {
      return item.field;
    }
  }
  return null;
}

function parseNumberCell(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const text = String(value ?? "")
    .replace(/[,，￥¥\s]/g, "")
    .replace(/%$/, "");
  const num = Number(text);
  return Number.isFinite(num) ? num : 0;
}

function parseTaxCell(value: unknown): number | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const num = parseNumberCell(value);
  if (!Number.isFinite(num) || num < 0) return null;
  if (text.includes("%")) return round2(num);
  return num > 0 && num <= 1 ? round2(num * 100) : round2(num);
}

interface ImportedRow {
  lineNo: string;
  name: string;
  spec: string;
  unit: string;
  qty: string;
  unitPrice: string;
  basePrice: string;
  comprehensiveFee: string;
  taxRate: string;
  remark: string;
  brand: string;
  deliveryDate: string;
}

function parseWorkbookRows(rows: unknown[][]): ImportedRow[] {
  const headerIndex = rows.findIndex((row) => {
    const matches = row.filter((cell) => headerField(cell) !== null).length;
    return matches >= 2;
  });
  if (headerIndex < 0) return [];

  const header = rows[headerIndex] ?? [];
  const columns = new Map<string, number>();
  header.forEach((cell, index) => {
    const field = headerField(cell);
    if (field && !columns.has(field)) columns.set(field, index);
  });

  const get = (row: unknown[], field: string): unknown => {
    const index = columns.get(field);
    return index === undefined ? "" : row[index];
  };

  const result: ImportedRow[] = [];
  for (const row of rows.slice(headerIndex + 1)) {
    if (!row || row.every((cell) => String(cell ?? "").trim() === "")) continue;
    const name = String(get(row, "name") ?? "").trim();
    const spec = String(get(row, "spec") ?? "").trim();
    const amount = parseNumberCell(get(row, "amount"));
    const qty = parseNumberCell(get(row, "qty"));
    const basePrice = parseNumberCell(get(row, "basePrice"));
    const comprehensiveFee = parseNumberCell(get(row, "comprehensiveFee"));
    let unitPrice = parseNumberCell(get(row, "unitPrice"));
    if (!unitPrice && amount > 0 && qty > 0) unitPrice = amount / qty;
    if (!name && !spec) continue;
    const taxRate = parseTaxCell(get(row, "taxRate"));
    result.push({
      lineNo: String(get(row, "lineNo") ?? "").trim(),
      name: name || spec,
      spec,
      unit: String(get(row, "unit") ?? "").trim(),
      qty: qty ? String(qty) : "",
      unitPrice: unitPrice ? String(round2(unitPrice)) : "",
      basePrice: basePrice ? String(round2(basePrice)) : "",
      comprehensiveFee: comprehensiveFee ? String(round2(comprehensiveFee)) : "",
      taxRate: taxRate === null ? "" : String(taxRate),
      remark: String(get(row, "remark") ?? "").trim(),
      brand: String(get(row, "brand") ?? "").trim(),
      deliveryDate: explicitDate(String(get(row, "deliveryDate") ?? "")),
    });
  }
  return result;
}

function materialColumnIndex(
  columns: string[],
  patterns: RegExp[],
): number {
  return columns.findIndex((column) => {
    const normalized = normalizeHeader(column);
    return patterns.some((pattern) => pattern.test(normalized));
  });
}

function parseTaxText(value: string): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const num = Number(text.replace(/[%％]/g, ""));
  if (!Number.isFinite(num)) return "";
  return String(num > 0 && num <= 1 && !text.includes("%") ? Math.round(num * 10000) / 100 : num);
}

function explicitDate(value: string): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const iso = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  }
  const cn = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (cn) {
    return `${cn[1]}-${cn[2].padStart(2, "0")}-${cn[3].padStart(2, "0")}`;
  }
  return "";
}

function itemsFromMaterialTable(table: MaterialTable): EditableItem[] {
  const columns = table.columns;
  const lineIndex = materialColumnIndex(columns, [/序号/, /行号/]);
  const nameIndex = materialColumnIndex(columns, [
    /物资名称/,
    /物料名称/,
    /名称/,
    /品名/,
  ]);
  const specIndex = materialColumnIndex(columns, [/规格型号/, /规格/, /型号/]);
  const unitIndex = materialColumnIndex(columns, [/计量单位/, /^单位$/]);
  const qtyIndex = materialColumnIndex(columns, [/数量/, /采购数量/]);
  const taxIndex = materialColumnIndex(columns, [/税率/]);
  const baseIndex = materialColumnIndex(columns, [/基准价/, /信息价/, /网价/]);
  const feeIndex = materialColumnIndex(columns, [/综合费/, /加工费/, /运费/]);
  const remarkIndex = materialColumnIndex(columns, [/备注/]);
  const brandIndex = materialColumnIndex(columns, [/品牌/]);
  const deliveryIndex = materialColumnIndex(columns, [
    /交货日期/,
    /到货时间/,
    /交付时间/,
    /交货期/,
    /供货时间/,
  ]);

  const groupByRow = new Map<number, { id: string; name: string }>();
  for (const group of table.groups ?? []) {
    for (const rowIndex of group.rowIndexes) {
      groupByRow.set(rowIndex, { id: group.id, name: group.name });
    }
  }

  return table.rows
    .map((row, index): EditableItem | null => {
      const name = nameIndex >= 0 ? row[nameIndex] ?? "" : "";
      if (!name.trim()) return null;
      const group = groupByRow.get(index);
      const brandText = brandIndex >= 0 ? (row[brandIndex] ?? "").trim() : "";
      const deliveryText =
        deliveryIndex >= 0 ? (row[deliveryIndex] ?? "").trim() : "";
      const brandRequired = /必填/.test(brandText);
      const cleanBrand = brandText
        .replace(/[（(]\s*必填\s*[）)]/g, "")
        .replace(/必填/g, "")
        .trim();
      const brandOptions = /[、,，]/.test(cleanBrand);
      return {
        key: nextKey(),
        lineNo: lineIndex >= 0 && row[lineIndex] ? row[lineIndex] : String(index + 1),
        name,
        spec: specIndex >= 0 ? row[specIndex] ?? "" : "",
        unit: unitIndex >= 0 ? row[unitIndex] ?? "" : "",
        qty: qtyIndex >= 0 ? row[qtyIndex] ?? "" : "",
        unitPrice: "",
        basePrice: baseIndex >= 0 ? (row[baseIndex] ?? "") : "",
        comprehensiveFee: feeIndex >= 0 ? (row[feeIndex] ?? "") : "",
        taxRate: taxIndex >= 0 ? parseTaxText(row[taxIndex] ?? "") : "",
        remark: remarkIndex >= 0 ? row[remarkIndex] ?? "" : "",
        brand: brandRequired || brandOptions ? "" : cleanBrand,
        brandRequired,
        brandHint: brandOptions
          ? `可选品牌：${cleanBrand}`
          : brandRequired
            ? "必填"
            : "",
        deliveryDate: explicitDate(deliveryText),
        deliveryRequired: Boolean(deliveryText),
        deliveryHint: deliveryText ? `需求：${deliveryText}` : "",
        groupId: group?.id ?? "",
        groupName: group?.name ?? "",
        rowIndex: group ? index : null,
      };
    })
    .filter((item): item is EditableItem => item !== null);
}

function mergeItemsWithMaterial(
  items: QuoteSummary["items"],
  table: MaterialTable,
): EditableItem[] {
  const rows = itemsFromMaterialTable(table);
  const used = new Set<number>();
  const merged = rows.map((row) => {
    let index = items.findIndex(
      (item) => item.lineNo > 0 && String(item.lineNo) === row.lineNo,
    );
    if (index < 0) {
      index = items.findIndex(
        (item, candidate) =>
          !used.has(candidate) &&
          item.name.trim() === row.name.trim() &&
          (!item.spec || !row.spec || item.spec.trim() === row.spec.trim()),
      );
    }
    if (index < 0) return row;
    used.add(index);
    const item = items[index];
    return {
      ...row,
      qty: item.qty > 0 ? String(item.qty) : row.qty,
      unitPrice: item.unitPrice ? String(item.unitPrice) : "",
      basePrice:
        item.basePrice !== null && item.basePrice !== undefined
          ? String(item.basePrice)
          : row.basePrice,
      comprehensiveFee:
        item.comprehensiveFee !== null && item.comprehensiveFee !== undefined
          ? String(item.comprehensiveFee)
          : item.unitPrice
            ? String(item.unitPrice)
            : row.comprehensiveFee,
      taxRate:
        item.taxRate === null || item.taxRate === undefined
          ? row.taxRate
          : String(item.taxRate),
      remark:
        row.remark ||
        (item.remark && item.remark !== "必填" ? item.remark : ""),
      brand: item.brand || row.brand,
      brandRequired: row.brandRequired,
      brandHint: row.brandHint,
      deliveryDate: item.deliveryDate || row.deliveryDate,
      deliveryRequired: row.deliveryRequired,
      deliveryHint: row.deliveryHint,
    };
  });

  const extras = items
    .map((item, index) => ({ item, index }))
    .filter(({ index }) => !used.has(index))
    .map(({ item }) => ({
      key: nextKey(),
      lineNo: String(item.lineNo || rows.length + 1),
      name: item.name || "",
      spec: item.spec || "",
      unit: item.unit || "",
      qty: String(item.qty ?? ""),
      unitPrice: item.unitPrice ? String(item.unitPrice) : "",
      basePrice:
        item.basePrice === null || item.basePrice === undefined
          ? ""
          : String(item.basePrice),
      comprehensiveFee:
        item.comprehensiveFee === null || item.comprehensiveFee === undefined
          ? ""
          : String(item.comprehensiveFee),
      taxRate:
        item.taxRate === null || item.taxRate === undefined
          ? ""
          : String(item.taxRate),
      remark: item.remark || "",
      brand: item.brand || "",
      brandRequired: false,
      brandHint: "",
      deliveryDate: item.deliveryDate || "",
      deliveryRequired: false,
      deliveryHint: "",
    }));

  return [...merged, ...extras];
}

function mergeItemsWithRequirements(
  items: QuoteSummary["items"],
  requirements: QuoteRequirement[],
): EditableItem[] {
  const used = new Set<number>();
  const rows = requirements.map((requirement, index) => {
    let itemIndex = items.findIndex(
      (item) => item.lineNo > 0 && item.lineNo === requirement.lineNo,
    );
    if (itemIndex < 0) {
      itemIndex = items.findIndex(
        (item, candidate) =>
          !used.has(candidate) &&
          item.name.trim() === requirement.name.trim() &&
          (!item.spec || !requirement.spec || item.spec.trim() === requirement.spec.trim()),
      );
    }
    const item = itemIndex >= 0 ? items[itemIndex] : null;
    if (itemIndex >= 0) used.add(itemIndex);
    return {
      key: nextKey(),
      lineNo: String(requirement.lineNo || index + 1),
      name: requirement.name || item?.name || "",
      spec: requirement.spec || item?.spec || "",
      unit: requirement.unit || item?.unit || "",
      qty:
        item?.qty !== undefined && item.qty !== null && item.qty > 0
          ? String(item.qty)
          : requirement.qty === null || requirement.qty === undefined
            ? ""
            : String(requirement.qty),
      unitPrice: item?.unitPrice ? String(item.unitPrice) : "",
      basePrice:
        item?.basePrice === null || item?.basePrice === undefined
          ? ""
          : String(item.basePrice),
      comprehensiveFee:
        item?.comprehensiveFee === null || item?.comprehensiveFee === undefined
          ? ""
          : String(item.comprehensiveFee),
      taxRate:
        item?.taxRate === null || item?.taxRate === undefined
          ? ""
          : String(item.taxRate),
      remark: item?.remark || requirement.remark || "",
      brand: item?.brand || "",
      brandRequired: false,
      brandHint: "",
      deliveryDate: item?.deliveryDate || "",
      deliveryRequired: false,
      deliveryHint: "",
    };
  });

  const extras = items
    .map((item, index) => ({ item, index }))
    .filter(({ index }) => !used.has(index))
    .map(({ item }, index) => ({
      key: nextKey(),
      lineNo: String(item.lineNo || requirements.length + index + 1),
      name: item.name || "",
      spec: item.spec || "",
      unit: item.unit || "",
      qty: String(item.qty ?? ""),
      unitPrice: item.unitPrice ? String(item.unitPrice) : "",
      basePrice:
        item.basePrice === null || item.basePrice === undefined
          ? ""
          : String(item.basePrice),
      comprehensiveFee:
        item.comprehensiveFee === null || item.comprehensiveFee === undefined
          ? ""
          : String(item.comprehensiveFee),
      taxRate:
        item.taxRate === null || item.taxRate === undefined
          ? ""
          : String(item.taxRate),
      remark: item.remark || "",
      brand: item.brand || "",
      brandRequired: false,
      brandHint: "",
      deliveryDate: item.deliveryDate || "",
      deliveryRequired: false,
      deliveryHint: "",
    }));

  return [...rows, ...extras];
}

export function QuoteEntryDialog({
  mode,
  opportunityId,
  initial,
  suppliers,
  requirements = [],
  materialTable = null,
  quoteColumns = [],
  onClose,
  onSaved,
  onSupplierCreated,
}: QuoteEntryDialogProps) {
  const { show } = useToast();
  const isDraft = initial?.status === "DRAFT";
  const fileRef = useRef<HTMLInputElement>(null);

  const initialItems = useMemo(() => {
    const grouped = initial?.items?.some((item) => item.groupId);
    if (grouped && initial?.items) {
      return itemsFromInitial(initial.items);
    }
    if (materialTable && materialTable.rows.length > 0) {
      if (initial?.items && initial.items.length > 0) {
        return mergeItemsWithMaterial(initial.items, materialTable);
      }
      return itemsFromMaterialTable(materialTable);
    }
    if (initial?.items && initial.items.length > 0) {
      if (requirements.length > 0) {
        return mergeItemsWithRequirements(initial.items, requirements);
      }
      return itemsFromInitial(initial.items);
    }
    if (requirements.length > 0) {
      return itemsFromRequirements(requirements);
    }
    return [] as EditableItem[];
  }, [initial, materialTable, requirements]);

  const [supplierId, setSupplierId] = useState(
    initial?.supplierId ?? suppliers[0]?.id ?? "",
  );
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [supplierQuery, setSupplierQuery] = useState("");
  const [addedSuppliers, setAddedSuppliers] = useState<SupplierOption[]>([]);
  const [supplierDetail, setSupplierDetail] = useState<SupplierDetail | null>(null);
  const [supplierDetailLoading, setSupplierDetailLoading] = useState(false);
  const [supplierFormOpen, setSupplierFormOpen] = useState(false);
  const [supplierSaving, setSupplierSaving] = useState(false);
  const [supplierError, setSupplierError] = useState<string | null>(null);
  const supplierOptions = useMemo(() => {
    const seen = new Set(suppliers.map((item) => item.id));
    return [...suppliers, ...addedSuppliers.filter((item) => !seen.has(item.id))];
  }, [addedSuppliers, suppliers]);
  const selectedSupplierOption = supplierOptions.find(
    (item) => item.id === supplierId,
  );
  const selectedSupplierLabel = selectedSupplierOption
    ? `${selectedSupplierOption.name}${
        selectedSupplierOption.supplierCode
          ? `（${selectedSupplierOption.supplierCode}）`
          : ""
      }`
    : "";
  const filteredSupplierOptions = useMemo(() => {
    const selectedLabelMatches =
      supplierId !== "" && supplierQuery === selectedSupplierLabel;
    if (!supplierQuery.trim() || selectedLabelMatches) return supplierOptions;
    return supplierOptions.filter((item) =>
      supplierMatchesQuery(item, supplierQuery),
    );
  }, [selectedSupplierLabel, supplierOptions, supplierId, supplierQuery]);
  useEffect(() => {
    if (!supplierOpen) setSupplierQuery(selectedSupplierLabel);
  }, [selectedSupplierLabel, supplierOpen]);
  useEffect(() => {
    let alive = true;
    if (!supplierId) {
      setSupplierDetail(null);
      setSupplierDetailLoading(false);
      return;
    }
    setSupplierDetailLoading(true);
    getSupplier({ id: supplierId })
      .then((result) => {
        if (!alive) return;
        setSupplierDetail(result.ok ? result.data : null);
      })
      .catch(() => {
        if (alive) setSupplierDetail(null);
      })
      .finally(() => {
        if (alive) setSupplierDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [supplierId, addedSuppliers]);

  const [items, setItems] = useState<EditableItem[]>(initialItems);
  const materialOptions = useMemo(() => {
    if (!materialTable || materialTable.rows.length === 0) return [];
    return itemsFromMaterialTable(materialTable).filter(
      (option) =>
        !items.some(
          (item) =>
            item.name.trim() === option.name.trim() &&
            item.spec.trim() === option.spec.trim(),
        ),
    );
  }, [items, materialTable]);
  const showBrand = useMemo(
    () =>
      Boolean(materialTable?.columns.some((column) => /品牌/.test(column))) ||
      items.some((item) => item.brandRequired || item.brand),
    [items, materialTable],
  );
  const baseFeeMode = useMemo(
    () =>
      usesBaseAndFee(
        quoteColumns.length > 0
          ? quoteColumns
          : materialTable?.columns ?? [],
      ),
    [quoteColumns, materialTable],
  );
  const effectiveUnitPrice = (item: EditableItem) =>
    baseFeeMode
      ? round2(toNumber(item.basePrice) + toNumber(item.comprehensiveFee))
      : toNumber(item.unitPrice);

  const showDelivery = useMemo(
    () =>
      Boolean(
        materialTable?.columns.some((column) =>
          /交货日期|到货时间|交付时间|交货期|供货时间/.test(column),
        ),
      ) || items.some((item) => item.deliveryRequired || item.deliveryDate),
    [items, materialTable],
  );
  const [goods, setGoods] = useState(
    isDraft ? "" : initial ? String(initial.goodsCost) : "",
  );
  const [freight, setFreight] = useState(
    isDraft ? "" : initial ? String(initial.freightCost) : "",
  );
  const [tax, setTax] = useState(
    isDraft ? "" : initial ? String(initial.taxCost) : "",
  );
  const [other, setOther] = useState(
    isDraft ? "" : initial ? String(initial.otherCost) : "",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const itemsTotal = useMemo(
    () =>
      round2(
        items.reduce(
          (sum, item) => sum + round2(toNumber(item.qty) * effectiveUnitPrice(item)),
          0,
        ),
      ),
    [items],
  );
  const initialTotal = useMemo(() => {
    if (initial?.quotedTotal) return initial.quotedTotal;
    return round2(
      initialItems.reduce(
        (sum, item) =>
          sum + round2(toNumber(item.qty) * toNumber(item.unitPrice)),
        0,
      ),
    );
  }, [initial, initialItems]);
  const hasInitialItems = Boolean(initial?.items?.length);
  const baseFeeInitialized = useRef(false);
  const [quotedTotal, setQuotedTotal] = useState(
    hasInitialItems && initialTotal > 0 ? String(initialTotal) : "",
  );
  const [manualTotal, setManualTotal] = useState(
    hasInitialItems &&
      initialTotal > 0 &&
      Math.abs(initialTotal - itemsTotal) > 0.005,
  );

  const showItems =
    requirements.length > 0 || items.length > 0 || Boolean(initial?.items?.length);

  useEffect(() => {
    if (!showItems || manualTotal) return;
    setQuotedTotal(itemsTotal > 0 ? String(itemsTotal) : "");
  }, [itemsTotal, manualTotal, showItems]);

  useEffect(() => {
    if (!baseFeeMode || baseFeeInitialized.current) return;
    baseFeeInitialized.current = true;
    setManualTotal(false);
    setQuotedTotal(itemsTotal > 0 ? String(itemsTotal) : "");
  }, [baseFeeMode, itemsTotal]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (supplierFormOpen) return;
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving, supplierFormOpen]);

  const finalCost = round2(
    toNumber(goods) + toNumber(freight) + toNumber(tax) + toNumber(other),
  );
  const supplier = supplierOptions.find((item) => item.id === supplierId);

  const openSupplierForm = () => {
    setSupplierError(null);
    setSupplierFormOpen(true);
  };

  const closeSupplierForm = () => {
    if (supplierSaving) return;
    setSupplierFormOpen(false);
    setSupplierError(null);
  };

  const handleCreateSupplier = async (input: SupplierInput) => {
    setSupplierSaving(true);
    setSupplierError(null);
    try {
      const created = await createSupplier(input);
      if (!created.ok) {
        setSupplierError(created.error);
        return;
      }
      const detail = await getSupplier({ id: created.data.id });
      const option: SupplierOption = {
        id: created.data.id,
        name: input.name,
        supplierCode: detail.ok ? detail.data.supplierCode : null,
      };
      setAddedSuppliers((current) =>
        current.some((item) => item.id === option.id) ? current : [...current, option],
      );
      setSupplierId(option.id);
      setSupplierFormOpen(false);
      onSupplierCreated?.(option);
      show(`已新增供应商「${input.name}」`);
    } catch {
      setSupplierError("新增供应商失败，请稍后重试");
    } finally {
      setSupplierSaving(false);
    }
  };
  const totalValue = toNumber(quotedTotal);
  const totalDiff = round2(totalValue - itemsTotal);

  const updateItem = (key: string, patch: Partial<EditableItem>) => {
    setItems((current) =>
      current.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
  };

  const addRow = () => {
    setItems((current) => [
      ...current,
      emptyItem(current.length > 0 ? Number(current[current.length - 1].lineNo) + 1 : 1),
    ]);
  };

  const removeRow = (key: string) => {
    setItems((current) => current.filter((item) => item.key !== key));
  };

  const applyImportedRows = (rows: ImportedRow[]) => {
    const byKey = new Map(
      requirements.map((item) => [
        `${item.name.trim()}||${item.spec.trim()}`.toLowerCase(),
        item,
      ]),
    );
    const byNameOnly = new Map(
      requirements.map((item) => [item.name.trim().toLowerCase(), item]),
    );
    const existingByKey = new Map(
      items.map((item) => [
        `${item.name.trim()}||${item.spec.trim()}`.toLowerCase(),
        item,
      ]),
    );
    const existingByName = new Map(
      items.map((item) => [item.name.trim().toLowerCase(), item]),
    );
    const next = rows.map((row, index) => {
      const rowName = row.name.trim().toLowerCase();
      const rowKey = `${rowName}||${row.spec.trim().toLowerCase()}`;
      const matched =
        byKey.get(`${row.name.trim()}||${row.spec.trim()}`.toLowerCase()) ??
        byNameOnly.get(rowName);
      const existing = existingByKey.get(rowKey) ?? existingByName.get(rowName);
      const baseFeePrice = baseFeeMode
        ? {
            basePrice: row.basePrice,
            // 只导入含税单价时，放入综合费，保证 基准价 + 综合费 = 导入单价
            comprehensiveFee: row.comprehensiveFee || (row.basePrice ? "" : row.unitPrice),
            unitPrice: "",
          }
        : {
            basePrice: "",
            comprehensiveFee: "",
            unitPrice: row.unitPrice,
          };
      return {
        key: nextKey(),
        lineNo: row.lineNo || String(matched?.lineNo ?? index + 1),
        name: row.name,
        spec: row.spec || matched?.spec || "",
        unit: row.unit || matched?.unit || "",
        qty: row.qty || (matched?.qty !== undefined ? String(matched.qty) : ""),
        ...baseFeePrice,
        taxRate: row.taxRate,
        remark: row.remark || matched?.remark || "",
        brand: /必填/.test(row.brand) ? "" : row.brand,
        brandRequired: /必填/.test(row.brand),
        brandHint: /必填/.test(row.brand) ? "必填" : "",
        deliveryDate: row.deliveryDate,
        deliveryRequired: false,
        deliveryHint: "",
        // 分组报价导入时保留已有行对应的分组信息，避免保存后丢失物料组。
        groupId: existing?.groupId,
        groupName: existing?.groupName,
        rowIndex: existing?.rowIndex ?? null,
      };
    });
    setItems(next);
    setManualTotal(false);
    setQuotedTotal("");
    show(`已导入 ${next.length} 行物料`);
  };

  const handleExport = async () => {
    try {
      const XLSX = await import("xlsx");

      type ExportField =
        | "lineNo"
        | "name"
        | "spec"
        | "unit"
        | "qty"
        | "basePrice"
        | "comprehensiveFee"
        | "unitPrice"
        | "unitPriceExclTax"
        | "taxRate"
        | "amount"
        | "amountExclTax"
        | "taxAmount"
        | "deliveryDate"
        | "location"
        | "brand"
        | "remark"
        | "groupName";
      const FIELD_PHASE: Record<ExportField, number> = {
        lineNo: 10,
        name: 20,
        spec: 30,
        unit: 40,
        qty: 50,
        basePrice: 60,
        comprehensiveFee: 65,
        unitPrice: 70,
        unitPriceExclTax: 75,
        taxRate: 80,
        amount: 82,
        amountExclTax: 83,
        taxAmount: 84,
        deliveryDate: 90,
        location: 95,
        brand: 100,
        remark: 110,
        groupName: 120,
      };
      const FIELD_LABEL: Record<ExportField, string> = {
        lineNo: "序号",
        name: "物料名称",
        spec: "规格型号",
        unit: "单位",
        qty: "数量",
        basePrice: "基准价",
        comprehensiveFee: "综合费",
        unitPrice: "含税单价",
        unitPriceExclTax: "不含税单价",
        taxRate: "税率",
        amount: "含税金额",
        amountExclTax: "不含税金额",
        taxAmount: "税额",
        deliveryDate: "交货日期（YYYY-MM-DD）",
        location: "交货地点",
        brand: "品牌",
        remark: "备注",
        groupName: "物料组",
      };
      const ROLE_FIELD: Record<QuoteColumnRole, ExportField | null> = {
        lineNo: "lineNo",
        name: "name",
        spec: "spec",
        unit: "unit",
        qty: "qty",
        basePrice: "basePrice",
        comprehensiveFee: "comprehensiveFee",
        unitPrice: "unitPrice",
        unitPriceExclTax: "unitPriceExclTax",
        taxRate: "taxRate",
        amount: "amount",
        amountExclTax: "amountExclTax",
        taxAmount: "taxAmount",
        delivery: "deliveryDate",
        location: "location",
        brand: "brand",
        remark: "remark",
        static: null,
      };

      // 每个标讯按实际报价表/物料表组织列；没有时退回标准列。
      const caseLabels = (
        quoteColumns.length > 0 ? quoteColumns : materialTable?.columns ?? []
      )
        .map((label) => String(label ?? "").trim())
        .filter(Boolean);
      const columns: Array<{
        label: string;
        field: ExportField | null;
        phase: number;
        order: number;
      }> = [];
      let order = 0;
      for (const label of caseLabels) {
        const normalized = normalizeHeader(label);
        const groupField: ExportField | null =
          /^(物料组|分组|分组名称)$/.test(normalized) ? "groupName" : null;
        const role = quoteColumnRole(label);
        const mapped: ExportField | null =
          groupField ?? ROLE_FIELD[role] ?? (role === "static" ? (headerField(label) as ExportField | null) : null);
        columns.push({
          label,
          field: mapped,
          phase: mapped ? FIELD_PHASE[mapped] : 105,
          order: order++,
        });
      }

      const usedFields = new Set(
        columns
          .map((column) => column.field)
          .filter((field): field is ExportField => Boolean(field)),
      );
      const ensureField = (field: ExportField, label = FIELD_LABEL[field]) => {
        if (usedFields.has(field)) return;
        usedFields.add(field);
        columns.push({
          label,
          field,
          phase: FIELD_PHASE[field],
          order: order++,
        });
      };

      // 补齐当前标讯实际需要填写/展示的核心列。
      ensureField("lineNo");
      ensureField("name");
      ensureField("spec");
      ensureField("unit");
      ensureField("qty");
      if (baseFeeMode) {
        ensureField("basePrice");
        ensureField("comprehensiveFee");
      } else {
        ensureField("unitPrice");
      }
      ensureField("taxRate");
      if (showDelivery) ensureField("deliveryDate");
      if (showBrand) ensureField("brand");
      ensureField("remark");
      if (items.some((item) => item.groupId)) ensureField("groupName");

      columns.sort((a, b) => a.phase - b.phase || a.order - b.order);

      const materialNameIndex = materialTable
        ? materialColumnIndex(materialTable.columns, [
            /物资名称/,
            /物料名称/,
            /标的名称/,
            /材料名称/,
            /名称/,
            /品名/,
          ])
        : -1;
      const materialSpecIndex = materialTable
        ? materialColumnIndex(materialTable.columns, [/规格型号/, /规格/, /型号/])
        : -1;
      const findMaterialRow = (item: EditableItem): string[] | null => {
        if (!materialTable || materialTable.rows.length === 0) return null;
        if (materialNameIndex < 0) return null;
        const name = item.name.trim();
        const spec = item.spec.trim();
        return (
          materialTable.rows.find((row) => {
            const rowName = String(row[materialNameIndex] ?? "").trim();
            if (rowName !== name) return false;
            if (materialSpecIndex < 0) return true;
            return String(row[materialSpecIndex] ?? "").trim() === spec;
          }) ??
          materialTable.rows.find(
            (row) => String(row[materialNameIndex] ?? "").trim() === name,
          ) ??
          null
        );
      };
      const sourceValueFor = (item: EditableItem, label: string): string => {
        if (!materialTable) return "";
        const columnIndex = materialTable.columns.findIndex(
          (column) => normalizeHeader(column) === normalizeHeader(label),
        );
        if (columnIndex < 0) return "";
        const row = findMaterialRow(item);
        return row ? String(row[columnIndex] ?? "").trim() : "";
      };
      const fieldValue = (item: EditableItem, field: ExportField | null, label: string): string => {
        switch (field) {
          case "lineNo":
          case "name":
          case "spec":
          case "unit":
          case "qty":
          case "basePrice":
          case "comprehensiveFee":
          case "taxRate":
          case "deliveryDate":
            return String(item[field] ?? "");
          case "unitPrice":
            return baseFeeMode
              ? effectiveUnitPrice(item) > 0
                ? String(round2(effectiveUnitPrice(item)))
                : ""
              : item.unitPrice;
          case "brand":
            return item.brand || (item.brandRequired ? "必填" : "") || sourceValueFor(item, label);
          case "remark":
            return item.remark || sourceValueFor(item, label);
          case "groupName":
            return item.groupName ?? "";
          case "unitPriceExclTax":
          case "amount":
          case "amountExclTax":
          case "taxAmount":
          case "location":
            return "";
          default:
            return sourceValueFor(item, label);
        }
      };

      const headers = columns.map((column) => column.label);
      const rows = items.map((item, index) =>
        columns.map((column) => {
          if (column.field === "lineNo" && !item.lineNo) {
            return String(index + 1);
          }
          return fieldValue(item, column.field, column.label);
        }),
      );
      const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      sheet["!cols"] = headers.map((header) => ({
        wch: /规格型号|物料名称|标的名称|备注|技术标准|交货信息/.test(header)
          ? 26
          : /交货日期|交货期|物料组/.test(header)
            ? 20
            : 13,
      }));
      const groupNames = [
        ...new Set(items.map((item) => item.groupName).filter(Boolean)),
      ];
      const notes: string[][] = [
        ["填写说明"],
        [`1. 本表按当前标讯实际报价表结构生成，共 ${headers.length} 列：${headers.join("、")}`],
        ["2. 请在「报价单」工作表填写，不要修改表头名称、顺序或删除列。"],
        [
          baseFeeMode
            ? "3. 当前标讯按「基准价 + 综合费」计算含税单价，请填写这两列。"
            : "3. 请在「含税单价」列填写大于 0 的数字，未填写单价的物料不会保存。",
        ],
        ["4. 税率为百分比，例如 13% 或 13。"],
        ["5. 日期格式为 YYYY-MM-DD，例如 2026-12-31。"],
        ...(showBrand
          ? [["6. 品牌列标注「必填」的物料，必须填写实际报价品牌。"]]
          : []),
        ...(groupNames.length > 0
          ? [[`当前物料组：${groupNames.join("、")}`]]
          : []),
        ["含税金额等自动计算列可留空，系统会按单价和数量自动计算。"],
        ["导入会替换当前产品明细，请在导入前确认表格内容。"],
      ];
      const noteSheet = XLSX.utils.aoa_to_sheet(notes);
      noteSheet["!cols"] = [{ wch: 96 }];
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, "报价单");
      XLSX.utils.book_append_sheet(workbook, noteSheet, "填写说明");
      const safeId = String(opportunityId).replace(/[\\/:*?"<>|]+/g, "-") || "case";
      XLSX.writeFile(
        workbook,
        `报价单填写模板-${safeId}-${new Date().toISOString().slice(0, 10)}.xlsx`,
      );
      show(`已按当前标讯导出 ${items.length} 行物料模板`);
    } catch {
      setError("Excel 导出失败，请稍后重试");
    }
  };

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const XLSX = await import("xlsx");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet) {
        setError("Excel 中没有可读取的工作表");
        return;
      }
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: "",
        raw: false,
      });
      const parsed = parseWorkbookRows(rows as unknown[][]);
      if (parsed.length === 0) {
        setError("没有识别到物料行，请确认表头包含名称、数量、单价等列");
        return;
      }
      applyImportedRows(parsed);
      setError(null);
    } catch {
      setError("Excel 解析失败，请检查文件格式");
    }
  };

  const handleSave = async () => {
    if (!supplierId) {
      setError("请选择供应商");
      return;
    }

    const pricedEditable = items.filter(
      (item) => item.name.trim().length > 0 && toNumber(item.unitPrice) > 0,
    );
    if (
      showBrand &&
      pricedEditable.some(
        (item) =>
          item.brandRequired &&
          (!item.brand.trim() || item.brand.trim() === "必填"),
      )
    ) {
      setError("标书要求必填的品牌，请填写实际报价品牌");
      return;
    }
    if (
      showDelivery &&
      pricedEditable.some(
        (item) => item.deliveryRequired && !item.deliveryDate,
      )
    ) {
      setError("标书要求交货日期的物料，请填写明确交货日期");
      return;
    }

    const normalizedItems: QuoteItemInput[] = items
      .map((item, index) => ({
        lineNo: Number(item.lineNo) || index + 1,
        name: item.name.trim(),
        spec: item.spec.trim(),
        unit: item.unit.trim(),
        qty: toNumber(item.qty),
        unitPrice: baseFeeMode
          ? round2(toNumber(item.basePrice) + toNumber(item.comprehensiveFee))
          : toNumber(item.unitPrice),
        basePrice: baseFeeMode ? toNumber(item.basePrice) : null,
        comprehensiveFee: baseFeeMode ? toNumber(item.comprehensiveFee) : null,
        taxRate: item.taxRate.trim() === "" ? null : toNumber(item.taxRate),
        amount: round2(
          toNumber(item.qty) *
            (baseFeeMode
              ? toNumber(item.basePrice) + toNumber(item.comprehensiveFee)
              : toNumber(item.unitPrice)),
        ),
        remark: item.remark.trim(),
        brand: item.brand.trim(),
        deliveryDate: item.deliveryDate,
        groupId: item.groupId || null,
        groupName: item.groupName || null,
        rowIndex: item.rowIndex ?? null,
      }))
      .filter((item) => item.name.length > 0);

    const enteredItems = normalizedItems.filter((item) => item.unitPrice > 0);
    const pricedItems = normalizedItems.filter(
      (item) => item.unitPrice > 0 || Boolean(item.groupId),
    );
    if (showItems) {
      if (enteredItems.length === 0) {
        setError("请至少填写一项物料的单价");
        return;
      }
      if (enteredItems.some((item) => item.qty <= 0)) {
        setError("填写了单价的物料，数量必须大于 0");
        return;
      }
      if (totalValue < 0) {
        setError("报价总额必须是非负数字");
        return;
      }
    } else {
      for (const [label, value] of [
        ["货值", goods],
        ["运费", freight],
        ["税费", tax],
        ["其他费用", other],
      ]) {
        if (value.trim() !== "" && toNumber(value) < 0) {
          setError(`${label}必须是非负数字`);
          return;
        }
      }
    }

    setSaving(true);
    setError(null);
    try {
      const result = await saveQuote({
        opportunityId,
        supplierId,
        goodsCost: showItems ? 0 : toNumber(goods),
        freightCost: showItems ? 0 : toNumber(freight),
        taxCost: showItems ? 0 : toNumber(tax),
        otherCost: showItems ? 0 : toNumber(other),
        quotedTotal: showItems
          ? quotedTotal.trim() === ""
            ? itemsTotal
            : totalValue
          : null,
        items: showItems ? pricedItems : undefined,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      show(mode === "create" || isDraft ? "报价已录入" : "报价已更新");
      onSaved();
    } catch {
      setError("报价保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6">
      <div className="flex max-h-[92vh] w-full max-w-[1080px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">
              {mode === "create" || isDraft ? "录入报价" : "编辑报价"}
            </h2>
            <p className="text-[11px] text-ink-faint">
              {items.some((item) => item.groupId)
                ? "按物料组录入单价，只包含这家供应商被选中的组。分项合计自动计算。"
                : "按物料录入单价，分项合计自动计算；报价总额可以最后人工修改。"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink"
            aria-label="关闭"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {error ? (
            <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
              {error}
            </p>
          ) : null}

          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(280px,380px)_minmax(0,1fr)]">
            <div className="flex flex-col gap-2">
              <div className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">供应商</span>
                <div
                  className="relative"
                  onBlur={(event) => {
                    if (
                      !event.currentTarget.contains(
                        event.relatedTarget as Node | null,
                      )
                    ) {
                      setSupplierOpen(false);
                    }
                  }}
                >
                  <input
                    className="input h-9 w-full pr-8"
                    aria-label="供应商"
                    autoComplete="off"
                    disabled={mode === "edit"}
                    value={supplierQuery}
                    placeholder="搜索供应商名称、简称或编号"
                    onFocus={() => {
                      if (mode !== "edit") setSupplierOpen(true);
                    }}
                    onChange={(event) => {
                      const value = event.target.value;
                      setSupplierQuery(value);
                      if (value !== selectedSupplierLabel) setSupplierId("");
                      setSupplierOpen(true);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape" && supplierOpen) {
                        event.stopPropagation();
                        setSupplierOpen(false);
                      }
                      if (
                        event.key === "Enter" &&
                        supplierOpen &&
                        filteredSupplierOptions.length > 0
                      ) {
                        event.preventDefault();
                        const picked = filteredSupplierOptions[0];
                        setSupplierId(picked.id);
                        setSupplierQuery(
                          `${picked.name}${
                            picked.supplierCode ? `（${picked.supplierCode}）` : ""
                          }`,
                        );
                        setSupplierOpen(false);
                      }
                    }}
                  />
                  {mode !== "edit" ? (
                    <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-ink-faint">
                      ▾
                    </span>
                  ) : null}
                  {supplierOpen && mode !== "edit" ? (
                    <div className="absolute z-30 mt-1 max-h-[260px] w-full overflow-auto rounded-md border border-line bg-white py-1 shadow-card">
                      {filteredSupplierOptions.length === 0 ? (
                        <div className="px-3 py-2.5 text-[12px] text-ink-faint">
                          没有匹配的供应商，可点击下方「新增供应商」
                        </div>
                      ) : (
                        filteredSupplierOptions.map((item) => {
                          const active = item.id === supplierId;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12px] transition-colors hover:bg-surface ${
                                active ? "bg-brand-soft/60 text-brand" : "text-ink"
                              }`}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                setSupplierId(item.id);
                                setSupplierQuery(
                                  `${item.name}${
                                    item.supplierCode
                                      ? `（${item.supplierCode}）`
                                      : ""
                                  }`,
                                );
                                setSupplierOpen(false);
                              }}
                            >
                              <span className="min-w-0 truncate">{item.name}</span>
                              <span className="shrink-0 tabular-nums text-[11px] text-ink-faint">
                                {item.supplierCode || ""}
                                {active ? " · 已选" : ""}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
              {mode !== "edit" ? (
                <button
                  type="button"
                  onClick={openSupplierForm}
                  className="inline-flex h-8 w-full items-center justify-center rounded-md bg-brand text-[12px] font-medium text-white transition-colors hover:bg-brand-dark"
                >
                  新增供应商
                </button>
              ) : null}
            </div>

            <div className="rounded-md border border-line bg-surface/60 px-3.5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[12px] font-medium text-ink">供应商基础信息</div>
                {supplier?.supplierCode ? (
                  <span className="rounded bg-white px-2 py-0.5 text-[11px] tabular-nums text-ink-muted ring-1 ring-line">
                    {supplier.supplierCode}
                  </span>
                ) : null}
              </div>
              {!supplierId ? (
                <p className="mt-2 text-[12px] text-ink-faint">选择供应商后展示基础信息</p>
              ) : supplierDetailLoading && !supplierDetail ? (
                <p className="mt-2 text-[12px] text-ink-faint">正在加载供应商信息…</p>
              ) : supplierDetail ? (
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-[12px] sm:grid-cols-3">
                  <div className="col-span-2 min-w-0 sm:col-span-3">
                    <dt className="text-ink-faint">供应商名称</dt>
                    <dd className="mt-0.5 break-words text-[13px] font-medium text-ink">
                      {supplierDetail.name}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">联系人</dt>
                    <dd className="mt-0.5 truncate text-ink">
                      {supplierDetail.contactName || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">联系电话</dt>
                    <dd className="mt-0.5 truncate tabular-nums text-ink">
                      {supplierDetail.contactPhone || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">地区</dt>
                    <dd className="mt-0.5 truncate text-ink">
                      {supplierDetail.regionName ||
                        [supplierDetail.province, supplierDetail.city]
                          .filter(Boolean)
                          .join(" / ") ||
                        "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">类型</dt>
                    <dd className="mt-0.5 truncate text-ink">
                      {{
                        MANUFACTURER: "制造商",
                        TRADER: "贸易商",
                        AGENT: "代理",
                        OTHER: "其他",
                      }[supplierDetail.supplierType] ?? supplierDetail.supplierType}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">评分</dt>
                    <dd className="mt-0.5 tabular-nums text-ink">
                      {supplierDetail.rating === null
                        ? "—"
                        : `${supplierDetail.rating.toFixed(1)} / 5`}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-faint">历史报价 / 成交</dt>
                    <dd className="mt-0.5 tabular-nums text-ink">
                      {supplierDetail.quoteCount} 次 / {supplierDetail.dealCount} 次
                    </dd>
                  </div>
                  <div className="col-span-2 min-w-0 sm:col-span-3">
                    <dt className="text-ink-faint">主营产品</dt>
                    <dd className="mt-0.5 break-words text-ink">
                      {supplierDetail.mainProducts ||
                        supplierDetail.primaryCategory ||
                        supplierDetail.categories.map((item) => item.name).join("、") ||
                        "—"}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="mt-2 text-[12px] text-ink-faint">暂无供应商基础信息</p>
              )}
            </div>
          </div>

          {showItems ? (
            <section>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-[13px] font-semibold text-ink">产品明细</h3>
                  <span className="rounded-full bg-surface px-2 text-[11px] leading-5 text-ink-muted">
                    {items.length} 行
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {materialTable && materialOptions.length > 0 ? (
                    <select
                      className="select h-8 w-[240px] text-[12px]"
                      value=""
                      onChange={(event) => {
                        const selected = materialOptions.find(
                          (option) => option.key === event.target.value,
                        );
                        if (selected) {
                          setItems((current) => [
                            ...current,
                            { ...selected, key: nextKey() },
                          ]);
                        }
                        event.currentTarget.value = "";
                      }}
                      disabled={saving}
                    >
                      <option value="">从产品明细添加…</option>
                      {materialOptions.map((option) => (
                        <option key={option.key} value={option.key}>
                          {option.lineNo} · {option.name} · {option.spec}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={handleImport}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleExport()}
                    disabled={saving}
                  >
                    导出 Excel
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => fileRef.current?.click()}
                    disabled={saving}
                  >
                    导入 Excel
                  </Button>
                  <Button variant="secondary" size="sm" onClick={addRow} disabled={saving}>
                    添加物料
                  </Button>
                </div>
              </div>

              <p className="mb-1.5 text-[11px] text-ink-faint">
                {items.some((item) => item.groupId)
                  ? "未填单价的物料组会保留，但不会计入金额。"
                  : "只填需要报价的物料即可，未填单价的物料不会保存。"}
                {baseFeeMode
                  ? " 含税单价 = 基准价 + 综合费，自动计算。"
                  : ""}
                {showBrand ? " 品牌标注「必填」的物料，需要填写实际报价品牌。" : ""}
                {showDelivery ? " 有交货日期要求的物料，需要填写明确日期。" : ""}
              </p>

              <div className="overflow-x-auto rounded-md border border-line">
                <table className="w-full min-w-[1200px] border-collapse text-[12px]">
                  <thead>
                    <tr className="bg-surface text-[11px] text-ink-muted">
                      <th className="w-12 border-b border-line px-2 py-2 text-left">行号</th>
                      <th className="min-w-[150px] border-b border-line px-2 py-2 text-left">物料名称</th>
                      <th className="min-w-[220px] border-b border-line px-2 py-2 text-left">规格型号</th>
                      <th className="w-16 border-b border-line px-2 py-2 text-left">单位</th>
                      <th className="w-20 border-b border-line px-2 py-2 text-right">数量</th>
                      {baseFeeMode ? (
                        <>
                          <th className="w-24 border-b border-line px-2 py-2 text-right">基准价（元）</th>
                          <th className="w-24 border-b border-line px-2 py-2 text-right">综合费（元）</th>
                        </>
                      ) : null}
                      <th className="w-28 border-b border-line px-2 py-2 text-right">
                        {baseFeeMode ? "含税单价（自动）" : "含税单价（元）"}
                      </th>
                      <th className="w-20 border-b border-line px-2 py-2 text-right">税率%</th>
                      <th className="w-28 border-b border-line px-2 py-2 text-right">金额（元）</th>
                      {showDelivery ? (
                        <th className="w-36 border-b border-line px-2 py-2 text-left">交货日期</th>
                      ) : null}
                      {showBrand ? (
                        <th className="w-32 border-b border-line px-2 py-2 text-left">品牌</th>
                      ) : null}
                      <th className="min-w-[120px] border-b border-line px-2 py-2 text-left">备注</th>
                      <th className="w-12 border-b border-line px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, index) => {
                      const amount = round2(
                        toNumber(item.qty) * effectiveUnitPrice(item),
                      );
                      const previous = items[index - 1];
                      const showGroupHeader = Boolean(
                        item.groupId && item.groupId !== previous?.groupId,
                      );
                      return (
                        <Fragment key={item.key}>
                        {showGroupHeader ? (
                          <tr>
                            <td
                              colSpan={16}
                              className="border-b border-line bg-surface px-3 py-2 text-[12px] font-medium text-ink"
                            >
                              {item.groupName || "物料组"}
                            </td>
                          </tr>
                        ) : null}
                        <tr className="align-top">
                          <td className="border-b border-line px-2 py-1.5">
                            <input
                              className="input h-8 w-11 px-1 text-center"
                              value={item.lineNo}
                              onChange={(event) =>
                                updateItem(item.key, { lineNo: event.target.value })
                              }
                            />
                          </td>
                          <td className="border-b border-line px-2 py-1.5">
                            <input
                              className="input h-8 w-full"
                              value={item.name}
                              onChange={(event) =>
                                updateItem(item.key, { name: event.target.value })
                              }
                              placeholder={`物料 ${index + 1}`}
                            />
                          </td>
                          <td className="border-b border-line px-2 py-1.5">
                            <input
                              className="input h-8 w-full"
                              value={item.spec}
                              onChange={(event) =>
                                updateItem(item.key, { spec: event.target.value })
                              }
                            />
                          </td>
                          <td className="border-b border-line px-2 py-1.5">
                            <input
                              className="input h-8 w-14"
                              value={item.unit}
                              onChange={(event) =>
                                updateItem(item.key, { unit: event.target.value })
                              }
                            />
                          </td>
                          <td className="border-b border-line px-2 py-1.5">
                            <input
                              className="input h-8 w-20 text-right"
                              inputMode="decimal"
                              value={item.qty}
                              onChange={(event) =>
                                updateItem(item.key, { qty: event.target.value })
                              }
                            />
                          </td>
                          {baseFeeMode ? (
                            <>
                              <td className="border-b border-line px-2 py-1.5">
                                <input
                                  className="input h-8 w-20 text-right"
                                  inputMode="decimal"
                                  value={item.basePrice}
                                  onChange={(event) =>
                                    updateItem(item.key, { basePrice: event.target.value })
                                  }
                                  placeholder="0.00"
                                />
                              </td>
                              <td className="border-b border-line px-2 py-1.5">
                                <input
                                  className="input h-8 w-20 text-right"
                                  inputMode="decimal"
                                  value={item.comprehensiveFee}
                                  onChange={(event) =>
                                    updateItem(item.key, {
                                      comprehensiveFee: event.target.value,
                                    })
                                  }
                                  placeholder="0.00"
                                />
                              </td>
                            </>
                          ) : null}
                          <td className="border-b border-line px-2 py-1.5">
                            {baseFeeMode ? (
                              <span className="block h-8 pt-1.5 text-right text-[12px] font-medium tabular-nums text-ink">
                                {money(effectiveUnitPrice(item))}
                              </span>
                            ) : (
                              <input
                                className="input h-8 w-24 text-right"
                                inputMode="decimal"
                                value={item.unitPrice}
                                onChange={(event) =>
                                  updateItem(item.key, { unitPrice: event.target.value })
                                }
                                placeholder="0.00"
                              />
                            )}
                          </td>
                          <td className="border-b border-line px-2 py-1.5">
                            <input
                              className="input h-8 w-16 text-right"
                              inputMode="decimal"
                              value={item.taxRate}
                              onChange={(event) =>
                                updateItem(item.key, { taxRate: event.target.value })
                              }
                              placeholder="13"
                            />
                          </td>
                          <td className="border-b border-line px-2 py-1.5 text-right tabular-nums text-ink">
                            {money(amount)}
                          </td>
                          {showDelivery ? (
                            <td className="border-b border-line px-2 py-1.5">
                              <input
                                type="date"
                                className="input h-8 w-full"
                                value={item.deliveryDate}
                                title={item.deliveryHint || undefined}
                                onChange={(event) =>
                                  updateItem(item.key, { deliveryDate: event.target.value })
                                }
                              />
                              {item.deliveryHint ? (
                                <div className="mt-0.5 truncate text-[10px] text-ink-faint" title={item.deliveryHint}>
                                  {item.deliveryHint}
                                </div>
                              ) : null}
                            </td>
                          ) : null}
                          {showBrand ? (
                            <td className="border-b border-line px-2 py-1.5">
                              <input
                                className="input h-8 w-full"
                                value={item.brand}
                                title={item.brandHint || undefined}
                                placeholder={item.brandRequired ? "必填" : ""}
                                onChange={(event) =>
                                  updateItem(item.key, { brand: event.target.value })
                                }
                              />
                              {item.brandHint ? (
                                <div className="mt-0.5 truncate text-[10px] text-ink-faint" title={item.brandHint}>
                                  {item.brandHint}
                                </div>
                              ) : null}
                            </td>
                          ) : null}
                          <td className="border-b border-line px-2 py-1.5">
                            <input
                              className="input h-8 w-full"
                              value={item.remark}
                              onChange={(event) =>
                                updateItem(item.key, { remark: event.target.value })
                              }
                            />
                          </td>
                          <td className="border-b border-line px-2 py-1.5 text-center">
                            <button
                              type="button"
                              className="text-[12px] text-ink-faint hover:text-status-danger"
                              onClick={() => removeRow(item.key)}
                              disabled={saving}
                              aria-label="删除物料"
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-end gap-3 rounded-md bg-brand-soft px-4 py-3">
                <span className="text-[12px] text-ink-muted">
                  分项合计
                  <span className="ml-2 text-[14px] font-semibold tabular-nums text-ink">
                    ¥ {money(itemsTotal)}
                  </span>
                </span>
                <label className="flex items-center gap-2">
                  <span className="text-[12px] text-ink-muted">报价总额</span>
                  <input
                    className="input h-9 w-36 text-right text-[14px] font-semibold"
                    inputMode="decimal"
                    value={quotedTotal}
                    placeholder={itemsTotal ? money(itemsTotal) : "0.00"}
                    onChange={(event) => {
                      setManualTotal(true);
                      setQuotedTotal(event.target.value);
                    }}
                  />
                </label>
                {manualTotal ? (
                  <button
                    type="button"
                    className="text-[11px] text-brand underline"
                    onClick={() => {
                      setManualTotal(false);
                      setQuotedTotal(itemsTotal ? String(itemsTotal) : "");
                    }}
                  >
                    恢复自动计算
                  </button>
                ) : null}
                {manualTotal && Math.abs(totalDiff) > 0.005 ? (
                  <span className="text-[11px] text-status-warn">
                    与分项合计相差 ¥ {money(totalDiff)}
                  </span>
                ) : null}
              </div>
            </section>
          ) : (
            <div className="grid grid-cols-2 gap-4">
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">货值（元）</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={goods}
                  onChange={(event) => setGoods(event.target.value)}
                  placeholder="例如 98000"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">运费（元）</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={freight}
                  onChange={(event) => setFreight(event.target.value)}
                  placeholder="例如 4000"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">税费（元）</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={tax}
                  onChange={(event) => setTax(event.target.value)}
                  placeholder="例如 16000"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">其他费用（元）</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={other}
                  onChange={(event) => setOther(event.target.value)}
                  placeholder="例如 0"
                />
              </label>
              <div className="col-span-2 flex items-center justify-between rounded-md bg-brand-soft px-4 py-3">
                <span className="text-[13px] text-ink">落地成本</span>
                <span className="text-[20px] font-semibold tabular-nums text-brand">
                  ¥ {money(finalCost)}
                </span>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between rounded-md border border-line px-4 py-2.5 text-[12px]">
            <span className="text-ink-muted">
              供应商：{supplier?.name ?? "未选择"}
            </span>
            <span className="text-ink">
              报价总额：
              <span className="ml-1 text-[15px] font-semibold tabular-nums text-brand">
                ¥ {money(showItems ? totalValue : toNumber(goods) + toNumber(freight) + toNumber(tax) + toNumber(other))}
              </span>
            </span>
          </div>
        </div>

        <div className="flex h-14 shrink-0 items-center justify-end gap-2 border-t border-line px-5">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? "保存中…" : "保存报价"}
          </Button>
        </div>
      </div>
      {supplierFormOpen ? (
        <SupplierFormDialog
          mode="create"
          initial={null}
          detailLoading={false}
          saving={supplierSaving}
          error={supplierError}
          overlayClassName="fixed inset-0 z-[60] flex items-center justify-center bg-ink/40 p-6"
          onClose={closeSupplierForm}
          onSubmit={handleCreateSupplier}
        />
      ) : null}
    </div>
  );
}
