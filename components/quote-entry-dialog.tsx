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
  taxFactoryPrice: string;
  taxFreightFee: string;
  taxArrivalPrice: string;
  taxIncluded: string;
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

function editablePriceFromQuoteItem(item: QuoteSummary["items"][number]) {
  const factory = item.taxFactoryPrice ?? item.basePrice;
  const freight = item.taxFreightFee ?? item.comprehensiveFee;
  const arrival = item.taxArrivalPrice ?? item.unitPrice;
  return {
    taxFactoryPrice:
      factory === null || factory === undefined ? "" : String(factory),
    taxFreightFee:
      freight === null || freight === undefined ? "" : String(freight),
    taxArrivalPrice:
      arrival === null || arrival === undefined ? "" : String(arrival),
    taxIncluded: item.taxIncluded === false ? "false" : "true",
  };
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
    taxFactoryPrice: "",
    taxFreightFee: "",
    taxArrivalPrice: "",
    taxIncluded: "true",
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
    taxFactoryPrice: "",
    taxFreightFee: "",
    taxArrivalPrice: "",
    taxIncluded: "true",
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
    ...editablePriceFromQuoteItem(item),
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
  { field: "taxFactoryPrice", patterns: [/含税出厂/, /出厂价/, /^出厂/] },
  {
    field: "taxFreightFee",
    patterns: [/含税运杂费/, /运杂费/, /综合费/, /加工费/, /服务费/, /浮动价/],
  },
  {
    field: "taxArrivalPrice",
    patterns: [/含税到站/, /到站价/, /^(?!.*不含税).*含税.*单价/, /^单价$/, /报价/],
  },
  { field: "taxIncluded", patterns: [/是否含税/] },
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
  taxFactoryPrice: string;
  taxFreightFee: string;
  taxArrivalPrice: string;
  taxIncluded: string;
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
    const qty = parseNumberCell(get(row, "qty"));
    const taxFactoryPrice = parseNumberCell(get(row, "taxFactoryPrice"));
    const taxFreightFee = parseNumberCell(get(row, "taxFreightFee"));
    const taxArrivalPrice = parseNumberCell(get(row, "taxArrivalPrice"));
    if (!name && !spec) continue;
    const includedText = String(get(row, "taxIncluded") ?? "").trim().toLowerCase();
    const taxIncluded =
      includedText === "否" || includedText === "false" || includedText === "0"
        ? "false"
        : "true";
    result.push({
      lineNo: String(get(row, "lineNo") ?? "").trim(),
      name: name || spec,
      spec,
      unit: String(get(row, "unit") ?? "").trim(),
      qty: qty ? String(qty) : "",
      taxFactoryPrice: taxFactoryPrice ? String(round2(taxFactoryPrice)) : "",
      taxFreightFee: taxFreightFee ? String(round2(taxFreightFee)) : "",
      taxArrivalPrice: taxArrivalPrice ? String(round2(taxArrivalPrice)) : "",
      taxIncluded,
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
  const specIndex = materialColumnIndex(columns, [
    /产品细节/,
    /规格型号/,
    /规格/,
    /型号/,
    /材质/,
    /技术标准/,
  ]);
  const unitIndex = materialColumnIndex(columns, [/计量单位/, /^单位$/]);
  const qtyIndex = materialColumnIndex(columns, [/数量/, /采购数量/]);
  const factoryIndex = materialColumnIndex(columns, [/含税出厂/, /出厂价/]);
  const freightIndex = materialColumnIndex(columns, [/含税运杂费/, /运杂费/]);
  const arrivalIndex = materialColumnIndex(columns, [/含税到站/, /含税.*单价/]);
  const includedIndex = materialColumnIndex(columns, [/是否含税/]);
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
        taxFactoryPrice: factoryIndex >= 0 ? row[factoryIndex] ?? "" : "",
        taxFreightFee: freightIndex >= 0 ? row[freightIndex] ?? "" : "",
        taxArrivalPrice: arrivalIndex >= 0 ? row[arrivalIndex] ?? "" : "",
        taxIncluded:
          includedIndex >= 0 && /^(否|false|0)$/i.test((row[includedIndex] ?? "").trim())
            ? "false"
            : "true",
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
    const prices = editablePriceFromQuoteItem(item);
    const hasItemPrice =
      item.taxFactoryPrice !== null && item.taxFactoryPrice !== undefined ||
      item.basePrice !== null && item.basePrice !== undefined ||
      item.taxFreightFee !== null && item.taxFreightFee !== undefined ||
      item.comprehensiveFee !== null && item.comprehensiveFee !== undefined ||
      item.taxArrivalPrice !== null && item.taxArrivalPrice !== undefined ||
      item.unitPrice > 0;
    return {
      ...row,
      ...(hasItemPrice ? prices : {}),
      qty: item.qty > 0 ? String(item.qty) : row.qty,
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
      ...editablePriceFromQuoteItem(item),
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
      ...(item
        ? editablePriceFromQuoteItem(item)
        : {
            taxFactoryPrice: "",
            taxFreightFee: "",
            taxArrivalPrice: "",
            taxIncluded: "true",
          }),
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
      ...editablePriceFromQuoteItem(item),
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
  const showDelivery = useMemo(
    () =>
      Boolean(
        materialTable?.columns.some((column) =>
          /交货日期|到货时间|交付时间|交货期|供货时间/.test(column),
        ),
      ) || items.some((item) => item.deliveryRequired || item.deliveryDate),
    [items, materialTable],
  );
  const [quoteTaxFactory, setQuoteTaxFactory] = useState(
    isDraft ? "" : initial ? String(initial.goodsCost) : "",
  );
  const [quoteTaxFreight, setQuoteTaxFreight] = useState(
    isDraft ? "" : initial ? String(initial.freightCost) : "",
  );
  const [quoteTaxArrival, setQuoteTaxArrival] = useState(
    isDraft ? "" : initial ? String(initial.quotedTotal || initial.finalCost) : "",
  );
  const [quoteTaxIncluded, setQuoteTaxIncluded] = useState("true");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const itemsTotal = useMemo(
    () =>
      round2(
        items.reduce(
          (sum, item) =>
            sum + round2(toNumber(item.qty) * toNumber(item.taxArrivalPrice)),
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
          sum + round2(toNumber(item.qty) * toNumber(item.taxArrivalPrice)),
        0,
      ),
    );
  }, [initial, initialItems]);
  const hasInitialItems = Boolean(initial?.items?.length);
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
    const onKey = (event: KeyboardEvent) => {
      if (supplierFormOpen) return;
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving, supplierFormOpen]);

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
      return {
        key: nextKey(),
        lineNo: row.lineNo || String(matched?.lineNo ?? index + 1),
        name: row.name,
        spec: row.spec || matched?.spec || "",
        unit: row.unit || matched?.unit || "",
        qty: row.qty || (matched?.qty !== undefined ? String(matched.qty) : ""),
        taxFactoryPrice: row.taxFactoryPrice,
        taxFreightFee: row.taxFreightFee,
        taxArrivalPrice: row.taxArrivalPrice,
        taxIncluded: row.taxIncluded,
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
      const hasGroups = items.some((item) => item.groupId);
      const headers = [
        "序号",
        "物料名称",
        "规格型号",
        "单位",
        "数量",
        "含税出厂",
        "含税运杂费",
        "含税到站",
        "是否含税",
        ...(showDelivery ? ["交货日期（YYYY-MM-DD）"] : []),
        ...(showBrand ? ["品牌"] : []),
        "备注",
        ...(hasGroups ? ["物料组"] : []),
      ];
      const rows = items.map((item, index) => [
        item.lineNo || String(index + 1),
        item.name,
        item.spec,
        item.unit,
        item.qty,
        item.taxFactoryPrice,
        item.taxFreightFee,
        item.taxArrivalPrice,
        item.taxIncluded === "false" ? "否" : "是",
        ...(showDelivery ? [item.deliveryDate] : []),
        ...(showBrand
          ? [item.brand || (item.brandRequired ? "必填" : "")]
          : []),
        item.remark,
        ...(hasGroups ? [item.groupName ?? ""] : []),
      ]);
      const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      sheet["!cols"] = headers.map((header) => ({
        wch: /规格型号|物料名称|备注/.test(header)
          ? 26
          : /交货日期|物料组/.test(header)
            ? 20
            : 14,
      }));
      const notes: string[][] = [
        ["填写说明"],
        ["1. 请填写含税出厂、含税运杂费、含税到站三个数值字段，互不自动计算。"],
        ["2. 是否含税请填写「是」或「否」。"],
        ["3. 不要修改表头名称或删除列；日期格式为 YYYY-MM-DD。"],
        ...(showBrand
          ? [["4. 品牌列标注「必填」的物料，必须填写实际报价品牌。"]]
          : []),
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

    for (const [index, item] of items.entries()) {
      if (!item.name.trim()) continue;
      for (const [label, value] of [
        ["含税出厂", item.taxFactoryPrice],
        ["含税运杂费", item.taxFreightFee],
        ["含税到站", item.taxArrivalPrice],
      ] as const) {
        if (value.trim() !== "" && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
          setError(`第 ${index + 1} 行${label}必须为非负数字`);
          return;
        }
      }
    }

    const pricedEditable = items.filter(
      (item) =>
        item.name.trim().length > 0 && toNumber(item.taxArrivalPrice) > 0,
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
      .map((item, index) => {
        const factory =
          item.taxFactoryPrice.trim() === ""
            ? null
            : toNumber(item.taxFactoryPrice);
        const freight =
          item.taxFreightFee.trim() === ""
            ? null
            : toNumber(item.taxFreightFee);
        const arrival =
          item.taxArrivalPrice.trim() === ""
            ? null
            : toNumber(item.taxArrivalPrice);
        const arrivalValue = arrival ?? 0;
        return {
          lineNo: Number(item.lineNo) || index + 1,
          name: item.name.trim(),
          spec: item.spec.trim(),
          unit: item.unit.trim(),
          qty: toNumber(item.qty),
          taxFactoryPrice: factory,
          taxFreightFee: freight,
          taxArrivalPrice: arrival,
          taxIncluded: item.taxIncluded === "false" ? false : true,
          unitPrice: arrivalValue,
          amount: round2(toNumber(item.qty) * arrivalValue),
          remark: item.remark.trim(),
          brand: item.brand.trim(),
          deliveryDate: item.deliveryDate,
          groupId: item.groupId || null,
          groupName: item.groupName || null,
          rowIndex: item.rowIndex ?? null,
        };
      })
      .filter((item) => item.name.length > 0);

    const enteredItems = normalizedItems.filter(
      (item) => (item.unitPrice ?? 0) > 0,
    );
    const pricedItems = normalizedItems.filter(
      (item) => (item.unitPrice ?? 0) > 0 || Boolean(item.groupId),
    );
    if (showItems) {
      if (enteredItems.length === 0) {
        setError("请至少填写一项物料的含税到站");
        return;
      }
      if (enteredItems.some((item) => (item.qty ?? 0) <= 0)) {
        setError("填写了价格的物料，数量必须大于 0");
        return;
      }
      if (totalValue < 0) {
        setError("报价总额必须是非负数字");
        return;
      }
    } else {
      for (const [label, value] of [
        ["含税出厂", quoteTaxFactory],
        ["含税运杂费", quoteTaxFreight],
        ["含税到站", quoteTaxArrival],
      ] as const) {
        if (value.trim() !== "" && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
          setError(`${label}必须为非负数字`);
          return;
        }
      }
    }

    const quoteTaxIncludedValue = showItems
      ? pricedItems.length > 0 &&
        pricedItems.every((item) => item.taxIncluded === true)
        ? true
        : pricedItems.length > 0 &&
            pricedItems.every((item) => item.taxIncluded === false)
          ? false
          : null
      : quoteTaxIncluded === "true";

    setSaving(true);
    setError(null);
    try {
      const result = await saveQuote({
        opportunityId,
        supplierId,
        goodsCost: showItems ? 0 : toNumber(quoteTaxFactory),
        freightCost: showItems ? 0 : toNumber(quoteTaxFreight),
        taxCost: 0,
        otherCost: 0,
        quotedTotal: showItems
          ? quotedTotal.trim() === ""
            ? itemsTotal
            : totalValue
          : toNumber(quoteTaxArrival),
        taxArrivalPrice: showItems ? null : toNumber(quoteTaxArrival),
        taxIncluded: quoteTaxIncludedValue,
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
                ? "按物料组填写含税出厂、含税运杂费、含税到站和是否含税，只包含这家供应商被选中的组。"
                : "按物料填写含税出厂、含税运杂费、含税到站和是否含税，三个数值字段直接填写、不自动联动。"}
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
                  ? "未填含税到站的物料组会保留，但不会计入金额。"
                  : "只填需要报价的物料即可，未填含税到站的物料不会保存。"}
                {" 含税出厂、含税运杂费、含税到站均为直接填写，不自动联动。"}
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
                      <th className="w-28 border-b border-line px-2 py-2 text-right">含税出厂（元）</th>
                      <th className="w-28 border-b border-line px-2 py-2 text-right">含税运杂费（元）</th>
                      <th className="w-28 border-b border-line px-2 py-2 text-right">含税到站（元）</th>
                      <th className="w-24 border-b border-line px-2 py-2 text-left">是否含税</th>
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
                          <td className="border-b border-line px-2 py-1.5">
                            <input
                              className="input h-8 w-24 text-right"
                              inputMode="decimal"
                              value={item.taxFactoryPrice}
                              onChange={(event) =>
                                updateItem(item.key, {
                                  taxFactoryPrice: event.target.value,
                                })
                              }
                              placeholder="0.00"
                              aria-label={`含税出厂 第 ${index + 1} 行`}
                            />
                          </td>
                          <td className="border-b border-line px-2 py-1.5">
                            <input
                              className="input h-8 w-24 text-right"
                              inputMode="decimal"
                              value={item.taxFreightFee}
                              onChange={(event) =>
                                updateItem(item.key, {
                                  taxFreightFee: event.target.value,
                                })
                              }
                              placeholder="0.00"
                              aria-label={`含税运杂费 第 ${index + 1} 行`}
                            />
                          </td>
                          <td className="border-b border-line px-2 py-1.5">
                            <input
                              className="input h-8 w-24 text-right"
                              inputMode="decimal"
                              value={item.taxArrivalPrice}
                              onChange={(event) =>
                                updateItem(item.key, {
                                  taxArrivalPrice: event.target.value,
                                })
                              }
                              placeholder="0.00"
                              aria-label={`含税到站 第 ${index + 1} 行`}
                            />
                          </td>
                          <td className="border-b border-line px-2 py-1.5">
                            <select
                              className="select h-8 w-20 text-[12px]"
                              value={item.taxIncluded}
                              onChange={(event) =>
                                updateItem(item.key, {
                                  taxIncluded: event.target.value,
                                })
                              }
                              aria-label={`是否含税 第 ${index + 1} 行`}
                            >
                              <option value="true">是</option>
                              <option value="false">否</option>
                            </select>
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
                <span className="text-[12px] text-ink-muted">含税出厂（元）</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={quoteTaxFactory}
                  onChange={(event) => setQuoteTaxFactory(event.target.value)}
                  placeholder="直接填写数值"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">含税运杂费（元）</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={quoteTaxFreight}
                  onChange={(event) => setQuoteTaxFreight(event.target.value)}
                  placeholder="直接填写数值"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">含税到站（元）</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={quoteTaxArrival}
                  onChange={(event) => setQuoteTaxArrival(event.target.value)}
                  placeholder="直接填写数值"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">是否含税</span>
                <select
                  className="select w-full"
                  value={quoteTaxIncluded}
                  onChange={(event) => setQuoteTaxIncluded(event.target.value)}
                >
                  <option value="true">是</option>
                  <option value="false">否</option>
                </select>
              </label>
            </div>
          )}

          <div className="flex items-center justify-between rounded-md border border-line px-4 py-2.5 text-[12px]">
            <span className="text-ink-muted">
              供应商：{supplier?.name ?? "未选择"}
            </span>
            <span className="text-ink">
              报价总额：
              <span className="ml-1 text-[15px] font-semibold tabular-nums text-brand">
                ¥ {money(showItems ? totalValue : toNumber(quoteTaxArrival))}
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
