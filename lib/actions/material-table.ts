/**
 * 附件物料表解析入口。
 *
 * - DOC/DOCX、PDF、ZIP 三条链路统一由 lib/extract/pipeline 负责；
 * - 结果缓存到 opportunity.material_extraction_json 和 material_table_json；
 * - 只在打开商机详情时按需执行。
 */
import { prisma } from "../db";
import { pickId } from "../convert";
import { stringifyJson } from "../json";
import { readFiles } from "../mappers";
import type { ActionResult, IdInput, MaterialExtraction, MaterialTable } from "../types";
import { readMaterialExtraction, readMaterialTable } from "../material-table";
import { extractMaterialBundle } from "../extract/pipeline";
import { reconcileMaterialExtraction } from "../extract/reconcile";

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
    if (cached) return { ok: true, data: cached };

    const result = await extractMaterialBundle(readFiles(opportunity.files));
    const extraction = await reconcileMaterialExtraction(result.extraction);
    // 表格选择以代码评分为主，避免 AI 误选成“需求表”。
    const selected =
      [...extraction.tables].sort((a, b) => b.score - a.score)[0] ?? null;
    if (selected) extraction.selectedTableId = selected.id;
    const now = new Date();
    await prisma.opportunity.update({
      where: { id: opportunity.id },
      data: {
        materialExtractionJson: stringifyJson(extraction),
        materialTableJson: selected ? stringifyJson(selected) : "null",
        materialTableAt: now,
      },
    });

    return { ok: true, data: selected };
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
