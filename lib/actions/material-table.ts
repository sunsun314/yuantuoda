/**
 * 附件物料表解析入口。
 *
 * - DOC/DOCX、PDF、ZIP 三条链路统一由 lib/extract/pipeline 负责；
 * - 结果缓存到 opportunity.material_extraction_json 和 material_table_json；
 * - 只在打开标讯详情时按需执行；
 * - 解析后自动做 AI/规则预分组，用户可在详情页调整并保存。
 */
"use server";

import { prisma } from "../db";
import { pickId } from "../convert";
import { stringifyJson } from "../json";
import { normalizeRequirements, readFiles, readParsed } from "../mappers";
import type {
  ActionResult,
  IdInput,
  MaterialExtraction,
  MaterialGroup,
  MaterialTable,
} from "../types";
import {
  readMaterialExtraction,
  readMaterialTable,
} from "../material-table";
import {
  crawlerMaterialTable,
  isCrawlerMaterialSource,
  mergeDaqihuiMaterialTables,
} from "../crawler-material";
import {
  normalizeMaterialGroups,
  ruleGroupMaterialTable,
  summarizeMaterialGroups,
  withMaterialGroups,
} from "../material-groups";
import {
  extractMaterialBundle,
  isPlaceholderMaterialTable,
} from "../extract/pipeline";
import { reconcileMaterialExtraction } from "../extract/reconcile";
import { groupMaterialTable } from "../extract/group-material";
import { looksGarbledFileName } from "../material-source";
import { resolveActor, writeLog } from "./log";
import {
  STANDARD_MATERIAL_COLUMNS,
  standardizeMaterialTable,
} from "../material-standard";

const CORE_TABLE_COLUMN_PATTERNS: RegExp[] = [
  /^序号$/,
  /^(标的名称|物资名称|物料名称|材料名称|产品名称|货物名称|设备名称|名称|品名)$/,
  /^(产品细节|规格型号|型号规格|规格|型号)$/,
  /^(单位|计量单位)$/,
  /^(数量|需求数量|采购数量|工程量)$/,
];

function coreColumnIndexes(columns: string[]): number[] {
  const normalized = columns.map((column) =>
    String(column ?? "").replace(/\s+/g, "").replace(/[（(].*?[）)]/g, ""),
  );
  return CORE_TABLE_COLUMN_PATTERNS.map((pattern) =>
    normalized.findIndex((column) => pattern.test(column)),
  );
}

/**
 * 比较两张表的核心物料行（序号/名称/规格/单位/数量），忽略“验收方式/备注”等
 * 由不同解析链路补充的列，避免附件解析表与网页兜底表重复。
 */
function sameTableRows(a: MaterialTable, b: MaterialTable): boolean {
  if (a.rows.length !== b.rows.length || a.rows.length === 0) return false;
  const aIndexes = coreColumnIndexes(a.columns);
  const bIndexes = coreColumnIndexes(b.columns);
  const pairs = aIndexes
    .map((aIndex, patternIndex) => ({ aIndex, bIndex: bIndexes[patternIndex] }))
    .filter((pair) => pair.aIndex >= 0 && pair.bIndex >= 0);
  if (pairs.length >= 3) {
    return a.rows.every((row, rowIndex) => {
      const other = b.rows[rowIndex] ?? [];
      return pairs.every(({ aIndex, bIndex }) => {
        const left = String(row[aIndex] ?? "").replace(/\s+/g, "").trim();
        const right = String(other[bIndex] ?? "").replace(/\s+/g, "").trim();
        return left === right;
      });
    });
  }
  if (a.rows[0].length !== b.rows[0].length) return false;
  return a.rows.every((row, rowIndex) => {
    const other = b.rows[rowIndex] ?? [];
    if (row.length !== other.length) return false;
    return row.every((cell, cellIndex) => {
      const left = String(cell ?? "").replace(/\s+/g, "").trim();
      const right = String(other[cellIndex] ?? "").replace(/\s+/g, "").trim();
      return left === right;
    });
  });
}

async function ensureTableGroups(table: MaterialTable): Promise<MaterialTable> {
  if (table.groups && table.groups.length > 0) return table;
  return groupMaterialTable(table);
}

function replaceTableInExtraction(
  extraction: MaterialExtraction | null,
  nextTable: MaterialTable,
): MaterialExtraction | null {
  if (!extraction) return extraction;
  return {
    ...extraction,
    tables: extraction.tables.map((table) =>
      table.id === nextTable.id ? nextTable : table,
    ),
    selectedTableId: extraction.selectedTableId ?? nextTable.id,
  };
}

export async function ensureOpportunityMaterialTable(input: {
  opportunityId: IdInput;
}): Promise<ActionResult<MaterialTable | null>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const opportunity = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: {
        id: true,
        source: true,
        files: true,
        rawText: true,
        parsedJson: true,
        materialTableJson: true,
        materialExtractionJson: true,
      },
    });
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const parsed = readParsed(opportunity.parsedJson);
    const webFallbackTable = crawlerMaterialTable({
      source: opportunity.source,
      parsedRequirements: parsed?.requirements ?? [],
      rawText: opportunity.rawText,
    });
    const webFallbackFile =
      webFallbackTable && isCrawlerMaterialSource(opportunity.source)
        ? {
            name: webFallbackTable.sourceFile,
            type: "html",
            pages: 1,
            tables: 1,
            textLength: (opportunity.rawText ?? "").length,
            textPreview: (opportunity.rawText ?? "").slice(0, 4000),
            warnings: [] as string[],
            error: null as string | null,
          }
        : null;

    const cached = readMaterialTable(opportunity.materialTableJson);
    const cachedExtraction = readMaterialExtraction(
      opportunity.materialExtractionJson,
    );
    const hasGarbledSource =
      (cached && looksGarbledFileName(cached.sourceFile)) ||
      Boolean(
        cachedExtraction?.tables.some((table) =>
          looksGarbledFileName(table.sourceFile),
        ),
      );
    const cachedMissingWebFallback =
      Boolean(webFallbackTable) &&
      !cachedExtraction?.tables.some(
        (table) =>
          table.id === webFallbackTable?.id ||
          (webFallbackTable ? sameTableRows(table, webFallbackTable) : false),
      );
    const cachedNeedsDaqihuiMerge =
      opportunity.source === "daqihui" &&
      (cachedExtraction?.tables.length ?? 0) > 1;
    const cachedHasDuplicateTables = Boolean(
      cachedExtraction?.tables.some((table, index) => {
        const tables = cachedExtraction?.tables ?? [];
        const duplicateRows = tables.some(
          (other, otherIndex) =>
            otherIndex !== index && sameTableRows(table, other),
        );
        if (duplicateRows) return true;
        if (!isPlaceholderMaterialTable(table)) return false;
        return tables.some(
          (other) =>
            other.id !== table.id &&
            other.sourceFile === table.sourceFile &&
            other.rows.length > table.rows.length,
        );
      }),
    );

    // ZIP 内 GBK 文件名曾被误读成乱码、旧缓存缺少网页明细兜底表、
    // 旧缓存存在重复表/概况占位表，或大企汇旧缓存存在多张产品表时：重解析一次
    if (
      cached &&
      !hasGarbledSource &&
      !cachedMissingWebFallback &&
      !cachedNeedsDaqihuiMerge &&
      !cachedHasDuplicateTables
    ) {
      const grouped = await ensureTableGroups(cached);
      const extraction = cachedExtraction;
      const extractionTable = extraction?.tables.find(
        (table) => table.id === grouped.id,
      );
      const needsPersist =
        grouped !== cached ||
        !extractionTable?.groups?.length ||
        summarizeMaterialGroups(extractionTable.groups ?? []) !==
          summarizeMaterialGroups(grouped.groups ?? []);
      if (needsPersist) {
        const nextExtraction = replaceTableInExtraction(extraction, grouped);
        await prisma.opportunity.update({
          where: { id: opportunity.id },
          data: {
            materialTableJson: stringifyJson(grouped),
            materialExtractionJson: nextExtraction
              ? stringifyJson(nextExtraction)
              : opportunity.materialExtractionJson,
            materialTableAt: new Date(),
          },
        });
      }
      return { ok: true, data: grouped };
    }

    const result = await extractMaterialBundle(readFiles(opportunity.files));
    let extraction = await reconcileMaterialExtraction(result.extraction);
    if (
      webFallbackTable &&
      !extraction.tables.some(
        (table) =>
          table.id === webFallbackTable.id ||
          sameTableRows(table, webFallbackTable),
      )
    ) {
      extraction = {
        ...extraction,
        sourceType:
          extraction.tables.length > 0 ? "mixed" : extraction.sourceType,
        files: webFallbackFile
          ? [...extraction.files, webFallbackFile]
          : extraction.files,
        tables: [...extraction.tables, webFallbackTable],
        warnings: extraction.warnings.filter(
          (warning) => warning !== "没有识别到可用的物料/报价表",
        ),
      };
    }
    // 大企汇：多文件/网页明细合并去重为一个版本，附件优先，按名称+规格去重
    if (opportunity.source === "daqihui") {
      const merged = mergeDaqihuiMaterialTables(
        extraction.tables,
        webFallbackTable?.id ?? null,
      );
      if (merged) {
        extraction = {
          ...extraction,
          tables: [merged],
          selectedTableId: merged.id,
        };
      }
    }
    // 表格选择以代码评分为主，避免 AI 误选成“需求表”。
    const selectedBase =
      [...extraction.tables].sort((a, b) => b.score - a.score)[0] ?? null;
    if (selectedBase) extraction.selectedTableId = selectedBase.id;

    // 因文件名乱码重解析时，行数未变则保留已有分组，避免用户调整丢失
    let selectedForGroup = selectedBase;
    if (
      selectedForGroup &&
      cached?.groups?.length &&
      cached.rows.length === selectedForGroup.rows.length
    ) {
      selectedForGroup = {
        ...selectedForGroup,
        groups: cached.groups,
        groupsSource: cached.groupsSource,
        groupsSavedAt: cached.groupsSavedAt,
        groupsModel: cached.groupsModel,
      };
    }

    const groupedSelected = selectedForGroup
      ? await ensureTableGroups(selectedForGroup)
      : null;
    const tables = extraction.tables.map((table) => {
      if (groupedSelected && table.id === groupedSelected.id) {
        return groupedSelected;
      }
      // 非选中表用规则预分组即可，避免一次打开打多次模型
      return table.groups?.length ? table : ruleGroupMaterialTable(table);
    });
    const nextExtraction: MaterialExtraction = {
      ...extraction,
      tables,
      selectedTableId: groupedSelected?.id ?? extraction.selectedTableId,
    };

    const now = new Date();
    await prisma.opportunity.update({
      where: { id: opportunity.id },
      data: {
        materialExtractionJson: stringifyJson(nextExtraction),
        materialTableJson: groupedSelected
          ? stringifyJson(groupedSelected)
          : "null",
        materialTableAt: now,
      },
    });

    return { ok: true, data: groupedSelected };
  } catch (error) {
    console.warn("[ensureOpportunityMaterialTable] 解析失败", error);
    return { ok: true, data: null };
  }
}

export async function getOpportunityMaterialExtraction(input: {
  opportunityId: IdInput;
}): Promise<ActionResult<MaterialExtraction | null>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  try {
    const row = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: { materialExtractionJson: true },
    });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }
    return { ok: true, data: readMaterialExtraction(row.materialExtractionJson) };
  } catch (error) {
    console.error("[getOpportunityMaterialExtraction] 读取失败", error);
    return { ok: false, error: "物料表读取失败，请稍后重试" };
  }
}

export async function getOpportunityMaterialTable(input: {
  opportunityId: IdInput;
}): Promise<ActionResult<MaterialTable | null>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  try {
    const row = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: { materialTableJson: true },
    });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }
    return { ok: true, data: readMaterialTable(row.materialTableJson) };
  } catch (error) {
    console.error("[getOpportunityMaterialTable] 读取失败", error);
    return { ok: false, error: "物料表读取失败，请稍后重试" };
  }
}

export async function saveMaterialGroups(input: {
  opportunityId: IdInput;
  tableId: string;
  groups: MaterialGroup[];
  actorId?: IdInput;
}): Promise<ActionResult<{ table: MaterialTable }>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  if (!input.tableId?.trim()) {
    return { ok: false, code: "INVALID_INPUT", error: "表格 ID 不能为空" };
  }

  try {
    const actor = await resolveActor(input.actorId);
    const opportunity = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: {
        id: true,
        title: true,
        materialTableJson: true,
        materialExtractionJson: true,
      },
    });
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const extraction = readMaterialExtraction(opportunity.materialExtractionJson);
    const selected = readMaterialTable(opportunity.materialTableJson);
    const target =
      extraction?.tables.find((table) => table.id === input.tableId) ??
      (selected?.id === input.tableId ? selected : null);
    if (!target) {
      return { ok: false, code: "NOT_FOUND", error: "物料表不存在" };
    }

    const groups = normalizeMaterialGroups(input.groups, target.rows.length);
    const savedAt = new Date().toISOString();
    const nextTable = withMaterialGroups(target, groups, {
      source: "USER",
      savedAt,
      model: target.groupsModel ?? null,
    });
    const nextExtraction = replaceTableInExtraction(extraction, nextTable);
    const nextSelected =
      selected?.id === nextTable.id ? nextTable : selected;

    await prisma.$transaction(async (tx) => {
      await tx.opportunity.update({
        where: { id: opportunity.id },
        data: {
          materialTableJson: nextSelected
            ? stringifyJson(nextSelected)
            : opportunity.materialTableJson,
          materialExtractionJson: nextExtraction
            ? stringifyJson(nextExtraction)
            : opportunity.materialExtractionJson,
          materialTableAt: new Date(),
        },
      });
      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "material.groups_save",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `保存物料分组：${groups.length} 组（${summarizeMaterialGroups(groups)}）· ${opportunity.title}`,
          before: {
            groups: target.groups ?? [],
            groupsSource: target.groupsSource ?? null,
            groupsSavedAt: target.groupsSavedAt ?? null,
          },
          after: {
            groups: nextTable.groups ?? [],
            groupsSource: nextTable.groupsSource ?? null,
            groupsSavedAt: nextTable.groupsSavedAt ?? null,
          },
        },
        tx,
      );
    });

    return { ok: true, data: { table: nextTable } };
  } catch (error) {
    console.error("[saveMaterialGroups] 保存失败", error);
    return { ok: false, error: "物料分组保存失败，请稍后重试" };
  }
}

export async function regenerateMaterialGroups(input: {
  opportunityId: IdInput;
  tableId: string;
  actorId?: IdInput;
}): Promise<ActionResult<{ table: MaterialTable }>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  if (!input.tableId?.trim()) {
    return { ok: false, code: "INVALID_INPUT", error: "表格 ID 不能为空" };
  }

  try {
    const actor = await resolveActor(input.actorId);
    const opportunity = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: {
        id: true,
        title: true,
        materialTableJson: true,
        materialExtractionJson: true,
      },
    });
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const extraction = readMaterialExtraction(opportunity.materialExtractionJson);
    const selected = readMaterialTable(opportunity.materialTableJson);
    const target =
      extraction?.tables.find((table) => table.id === input.tableId) ??
      (selected?.id === input.tableId ? selected : null);
    if (!target) {
      return { ok: false, code: "NOT_FOUND", error: "物料表不存在" };
    }

    const grouped = await groupMaterialTable(target, { forceAi: true });
    const nextTable = withMaterialGroups(grouped, grouped.groups ?? [], {
      source: grouped.groupsSource ?? "AI",
      savedAt: null,
      model: grouped.groupsModel ?? null,
    });
    const nextExtraction = replaceTableInExtraction(extraction, nextTable);
    const nextSelected =
      selected?.id === nextTable.id ? nextTable : selected;

    await prisma.$transaction(async (tx) => {
      await tx.opportunity.update({
        where: { id: opportunity.id },
        data: {
          materialTableJson: nextSelected
            ? stringifyJson(nextSelected)
            : opportunity.materialTableJson,
          materialExtractionJson: nextExtraction
            ? stringifyJson(nextExtraction)
            : opportunity.materialExtractionJson,
          materialTableAt: new Date(),
        },
      });
      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "material.groups_ai",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `重新 AI 分组：${(nextTable.groups ?? []).length} 组（${summarizeMaterialGroups(nextTable.groups ?? [])}）· ${opportunity.title}`,
          before: {
            groups: target.groups ?? [],
            groupsSource: target.groupsSource ?? null,
          },
          after: {
            groups: nextTable.groups ?? [],
            groupsSource: nextTable.groupsSource ?? null,
          },
        },
        tx,
      );
    });

    return { ok: true, data: { table: nextTable } };
  } catch (error) {
    console.error("[regenerateMaterialGroups] 失败", error);
    return { ok: false, error: "重新分组失败，请稍后重试" };
  }
}

/** 单独保存产品明细的「验收方式」字段（已解析表格可手工补充/修改）。 */
export async function saveMaterialAcceptance(input: {
  opportunityId: IdInput;
  tableId: string;
  acceptanceMethod: string | null;
  actorId?: IdInput;
}): Promise<ActionResult<{ table: MaterialTable }>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  if (!input.tableId?.trim()) {
    return { ok: false, code: "INVALID_INPUT", error: "表格 ID 不能为空" };
  }
  const acceptanceMethod = String(input.acceptanceMethod ?? "").trim().slice(0, 500) || null;

  try {
    const actor = await resolveActor(input.actorId);
    const opportunity = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: {
        id: true,
        title: true,
        materialTableJson: true,
        materialExtractionJson: true,
      },
    });
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const extraction = readMaterialExtraction(opportunity.materialExtractionJson);
    const selected = readMaterialTable(opportunity.materialTableJson);
    const target =
      extraction?.tables.find((table) => table.id === input.tableId) ??
      (selected?.id === input.tableId ? selected : null);
    if (!target) {
      return { ok: false, code: "NOT_FOUND", error: "物料表不存在" };
    }

    const nextTable: MaterialTable = standardizeMaterialTable({
      ...target,
      acceptanceMethod,
      ...(target.items
        ? {
            items: target.items.map((item) => ({
              ...item,
              acceptanceMethod: acceptanceMethod ?? "",
            })),
          }
        : { items: undefined }),
    });
    const nextExtraction = replaceTableInExtraction(extraction, nextTable);
    const nextSelected =
      selected?.id === nextTable.id ? nextTable : selected;

    await prisma.$transaction(async (tx) => {
      await tx.opportunity.update({
        where: { id: opportunity.id },
        data: {
          materialTableJson: nextSelected
            ? stringifyJson(nextSelected)
            : opportunity.materialTableJson,
          materialExtractionJson: nextExtraction
            ? stringifyJson(nextExtraction)
            : opportunity.materialExtractionJson,
          materialTableAt: new Date(),
        },
      });
      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "material.acceptance_save",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `保存产品明细验收方式：${acceptanceMethod ?? "（清空）"} · ${opportunity.title}`,
          before: { acceptanceMethod: target.acceptanceMethod ?? null },
          after: { acceptanceMethod },
        },
        tx,
      );
    });

    return { ok: true, data: { table: nextTable } };
  } catch (error) {
    console.error("[saveMaterialAcceptance] 保存失败", error);
    return { ok: false, error: "验收方式保存失败，请稍后重试" };
  }
}

const DEFAULT_MANUAL_COLUMNS = [...STANDARD_MATERIAL_COLUMNS];
const MAX_MANUAL_ROWS = 500;
const MAX_MANUAL_COLUMNS = 30;

/**
 * 手动维护产品明细表（极端情况下附件完全解析失败，或解析结果需要增删改）。
 * 同时保存行数据和分组，首次保存会创建手工物料表并设为当前物料表。
 */
export async function saveManualMaterialTable(input: {
  opportunityId: IdInput;
  tableId?: string | null;
  columns?: string[];
  rows: string[][];
  groups?: MaterialGroup[];
  acceptanceMethod?: string | null;
  actorId?: IdInput;
}): Promise<ActionResult<{ table: MaterialTable }>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const actor = await resolveActor(input.actorId);
    const opportunity = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: {
        id: true,
        title: true,
        materialTableJson: true,
        materialExtractionJson: true,
      },
    });
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const extraction = readMaterialExtraction(opportunity.materialExtractionJson);
    const selected = readMaterialTable(opportunity.materialTableJson);
    const targetId = typeof input.tableId === "string" ? input.tableId.trim() : "";
    const target = targetId
      ? extraction?.tables.find((table) => table.id === targetId) ??
        (selected?.id === targetId ? selected : null)
      : selected;
    const baseColumns = Array.isArray(input.columns)
      ? input.columns
          .map((column) => String(column ?? "").trim())
          .filter(Boolean)
          .slice(0, MAX_MANUAL_COLUMNS)
      : [];
    const columns =
      baseColumns.length > 0
        ? baseColumns
        : target?.columns?.length
          ? [...target.columns]
          : [...DEFAULT_MANUAL_COLUMNS];

    const rawRows = Array.isArray(input.rows) ? input.rows.slice(0, MAX_MANUAL_ROWS) : [];
    const rows = rawRows.map((row) => {
      const cells = Array.isArray(row) ? row : [];
      return Array.from({ length: columns.length }, (_, index) =>
        String(cells[index] ?? "").trim().slice(0, 2000),
      );
    });
    if (rows.length === 0) {
      return { ok: false, code: "INVALID_INPUT", error: "请至少录入一行产品明细" };
    }
    const hasContent = rows.some((row) =>
      row.some((cell, index) => {
        if (!cell) return false;
        // 只有序号没有其它内容的空行不算有效内容
        return !(index === 0 && /^[\d.]+$/.test(cell));
      }),
    );
    if (!hasContent) {
      return { ok: false, code: "INVALID_INPUT", error: "请至少填写一项物料名称或规格" };
    }

    const groups = normalizeMaterialGroups(
      input.groups !== undefined ? input.groups : target?.groups ?? [],
      rows.length,
    );
    const savedAt = new Date().toISOString();
    const nextId =
      target?.id ??
      (selected?.id && targetId === selected.id ? selected.id : null) ??
      `manual:${opportunityId}#0`;
    const nextTable: MaterialTable = standardizeMaterialTable({
      id: nextId,
      items: undefined,
      columns,
      rows,
      summaryRow: target?.summaryRow ?? null,
      acceptanceMethod:
        input.acceptanceMethod !== undefined
          ? String(input.acceptanceMethod ?? "").trim().slice(0, 500) || null
          : target?.acceptanceMethod ?? null,
      sourceFile: target?.sourceFile ?? "手工录入",
      tableIndex: target?.tableIndex ?? extraction?.tables.length ?? 0,
      page: target?.page ?? null,
      score: target?.score ?? 0,
      extractedAt: target?.extractedAt ?? savedAt,
      groups,
      groupsSource: groups.length > 0 ? "USER" : target?.groupsSource ?? null,
      groupsSavedAt: savedAt,
      groupsModel: target?.groupsModel ?? null,
    });

    const baseExtraction: MaterialExtraction = extraction ?? {
      sourceType: "mixed",
      files: [],
      tables: [],
      selectedTableId: null,
      warnings: [],
      extractedAt: savedAt,
      reconciledAt: null,
      reconcileModel: null,
      reconcileConfidence: null,
      conflicts: [],
    };
    const nextExtraction: MaterialExtraction = {
      ...baseExtraction,
      tables: baseExtraction.tables.some((table) => table.id === nextTable.id)
        ? baseExtraction.tables.map((table) =>
            table.id === nextTable.id ? nextTable : table,
          )
        : [...baseExtraction.tables, nextTable],
      selectedTableId: nextTable.id,
    };

    await prisma.$transaction(async (tx) => {
      await tx.opportunity.update({
        where: { id: opportunity.id },
        data: {
          materialTableJson: stringifyJson(nextTable),
          materialExtractionJson: stringifyJson(nextExtraction),
          materialTableAt: new Date(),
        },
      });
      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "material.table_manual_save",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `手工维护产品明细：${rows.length} 行，${groups.length} 组（${summarizeMaterialGroups(groups)}）· ${opportunity.title}`,
          before: {
            tableId: target?.id ?? null,
            rows: target?.rows.length ?? 0,
            groups: target?.groups ?? [],
          },
          after: {
            tableId: nextTable.id,
            rows: nextTable.rows.length,
            groups: nextTable.groups ?? [],
          },
        },
        tx,
      );
    });

    return { ok: true, data: { table: nextTable } };
  } catch (error) {
    console.error("[saveManualMaterialTable] 保存失败", error);
    return { ok: false, error: "产品明细保存失败，请稍后重试" };
  }
}
