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
import { readFiles } from "../mappers";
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
  normalizeMaterialGroups,
  ruleGroupMaterialTable,
  summarizeMaterialGroups,
  withMaterialGroups,
} from "../material-groups";
import { extractMaterialBundle } from "../extract/pipeline";
import { reconcileMaterialExtraction } from "../extract/reconcile";
import { groupMaterialTable } from "../extract/group-material";
import { looksGarbledFileName } from "../material-source";
import { resolveActor, writeLog } from "./log";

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
        files: true,
        materialTableJson: true,
        materialExtractionJson: true,
      },
    });
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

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

    // ZIP 内 GBK 文件名曾被误读成乱码：丢弃缓存并重解析以修复来源展示
    if (cached && !hasGarbledSource) {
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
    const extraction = await reconcileMaterialExtraction(result.extraction);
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
