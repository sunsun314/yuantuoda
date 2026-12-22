/**
 * 产品明细标准化结构。
 *
 * 标准字段：
 * 分组（group） / 序号 / 标的名称 / 产品细节 / 单位 / 数量 / 验收方式 / 备注
 *
 * 存储同时保留 items（标准对象数组）以及由 items 派生的固定 columns / rows，
 * 便于报价、分组、审批原始信息等已有消费者继续读取。
 */
import type { MaterialGroup, MaterialTable, MaterialTableItem } from "./types";

export const STANDARD_MATERIAL_COLUMNS = [
  "序号",
  "标的名称",
  "产品细节",
  "单位",
  "数量",
  "验收方式",
  "备注",
] as const;

function cleanHeader(value: string): string {
  return value.replace(/\s+/g, "").replace(/[（(].*?[）)]/g, "");
}

function text(value: unknown): string {
  return String(value ?? "").replace(/\r?\n/g, " ").trim();
}

const NAME_PATTERNS = [
  /实际采购物资名称/,
  /标的名称/,
  /物资名称/,
  /物料名称/,
  /产品名称/,
  /材料名称/,
  /货物名称/,
  /设备名称/,
  /采购物资名称/,
  /品名/,
  /^名称$/,
  /铁建云链物料名称/,
];

function findColumn(columns: string[], patterns: RegExp[]): number {
  const normalized = columns.map(cleanHeader);
  for (const pattern of patterns) {
    const index = normalized.findIndex((header) => pattern.test(header));
    if (index >= 0) return index;
  }
  return -1;
}

function findColumns(columns: string[], patterns: RegExp[]): number[] {
  const normalized = columns.map(cleanHeader);
  return columns
    .map((_, index) => index)
    .filter((index) =>
      patterns.some((pattern) => pattern.test(normalized[index] ?? "")),
    );
}

function joinCells(values: string[]): string {
  return Array.from(new Set(values.map(text).filter(Boolean))).join("；");
}

function groupLookup(groups: MaterialGroup[] | undefined) {
  const map = new Map<number, { id: string; name: string }>();
  for (const group of groups ?? []) {
    for (const rowIndex of group.rowIndexes ?? []) {
      map.set(Number(rowIndex), { id: group.id, name: group.name });
    }
  }
  return map;
}

export function standardizeMaterialTable(input: MaterialTable): MaterialTable {
  const groups = Array.isArray(input.groups) ? input.groups : [];
  const groupMap = groupLookup(groups);
  const defaultAcceptance =
    typeof input.acceptanceMethod === "string" ? input.acceptanceMethod.trim() : "";

  const items: MaterialTableItem[] = Array.isArray(input.items)
    ? input.items.map((raw, index) => {
        const row = raw as Partial<MaterialTableItem>;
        const group = groupMap.get(index);
        return {
          groupId: group?.id ?? text(row.groupId),
          groupName: group?.name ?? text(row.groupName),
          lineNo: text(row.lineNo) || String(index + 1),
          name: text(row.name),
          detail: text(row.detail),
          unit: text(row.unit),
          qty: text(row.qty),
          acceptanceMethod: text(row.acceptanceMethod) || defaultAcceptance,
          remark: text(row.remark),
        };
      })
    : (() => {
        const columns = Array.isArray(input.columns)
          ? input.columns.map((column) => String(column ?? ""))
          : [];
        const rows = Array.isArray(input.rows)
          ? input.rows.map((row) =>
              Array.isArray(row) ? row.map((cell) => text(cell)) : [],
            )
          : [];
        const lineIndex = findColumn(columns, [
          /^(序号|行号|物资序号|编号|项次|no)$/i,
          /序号/,
          /行号/,
        ]);
        const nameIndex = findColumn(columns, NAME_PATTERNS);
        const detailIndexes = findColumns(columns, [
          /规格型号/,
          /型号规格/,
          /^规格$/,
          /^型号$/,
          /规格/,
          /型号/,
          /材质/,
          /技术标准/,
          /技术参数/,
          /质量要求/,
          /执行标准/,
          /产品细节/,
        ]);
        const unitIndex = findColumn(columns, [/计量单位/, /^单位$/]);
        const qtyIndex = findColumn(columns, [/需求数量/, /采购数量/, /数量/]);
        const acceptanceIndex = findColumn(columns, [
          /验收方式/,
          /验收标准/,
          /验收要求/,
          /验收方法/,
        ]);
        const remarkIndexes = findColumns(columns, [
          /备注/,
          /说明/,
          /交货期/,
          /交货日期/,
          /到货时间/,
          /交付时间/,
          /交货地点/,
          /交货地址/,
          /品牌/,
          /其他/,
        ]).filter(
          (index) =>
            index !== lineIndex &&
            index !== nameIndex &&
            index !== unitIndex &&
            index !== qtyIndex &&
            index !== acceptanceIndex &&
            !detailIndexes.includes(index),
        );

        return rows.map((row, index) => {
          const get = (columnIndex: number) =>
            columnIndex >= 0 ? text(row[columnIndex]) : "";
          const group = groupMap.get(index);
          const detailValues = detailIndexes.map((columnIndex) => text(row[columnIndex]));
          // 若某些表格把规格和名称放在同一列或没有单独规格列，保留名称作为兜底。
          const detail = joinCells(detailValues);
          return {
            groupId: group?.id ?? "",
            groupName: group?.name ?? "",
            lineNo: get(lineIndex) || String(index + 1),
            name: get(nameIndex) || (!detail ? get(0) : ""),
            detail,
            unit: get(unitIndex),
            qty: get(qtyIndex),
            acceptanceMethod: get(acceptanceIndex) || defaultAcceptance,
            remark: joinCells(remarkIndexes.map((columnIndex) => text(row[columnIndex]))),
          };
        });
      })();

  const columns = [...STANDARD_MATERIAL_COLUMNS];
  const rows = items.map((item) => [
    item.lineNo,
    item.name,
    item.detail,
    item.unit,
    item.qty,
    item.acceptanceMethod,
    item.remark,
  ]);

  return {
    ...input,
    items,
    columns,
    rows,
    acceptanceMethod:
      items.find((item) => item.acceptanceMethod)?.acceptanceMethod ||
      defaultAcceptance ||
      null,
    groups,
  };
}
