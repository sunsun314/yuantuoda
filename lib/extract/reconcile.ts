/**
 * 代码抽取 → AI 校对。
 *
 * 只允许 AI 修改输入中已有的表格；表格元信息（来源、页码、得分）保留代码结果。
 * AI 失败时原样返回代码结果，并在 warnings 中标记。
 */
import { chatJson, getDeepSeekConfig } from "../ai/deepseek";
import {
  MATERIAL_RECONCILE_SYSTEM_PROMPT,
  buildMaterialReconcilePrompt,
  type MaterialReconcilePayload,
} from "../ai/prompts/material-reconcile";
import type { MaterialExtraction, MaterialTable } from "../types";
import { standardizeMaterialTable } from "../material-standard";

const AI_TIMEOUT_MS = 60_000;
const MAX_ROWS = 200;
const MAX_TEXT_PREVIEW = 4000;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function stringMatrix(value: unknown): string[][] | null {
  if (!Array.isArray(value)) return null;
  const rows = value
    .filter((row) => Array.isArray(row))
    .map((row) => row.map((cell) => text(cell).trim()))
    .filter((row) => row.some((cell) => cell.length > 0))
    .slice(0, 2000);
  return rows.length > 0 ? rows : null;
}

export async function reconcileMaterialExtraction(
  extraction: MaterialExtraction,
): Promise<MaterialExtraction> {
  const config = getDeepSeekConfig();
  if (!config || extraction.tables.length === 0) return extraction;

  const payload: MaterialReconcilePayload = {
    files: extraction.files.map((file) => ({
      name: file.name,
      type: file.type,
      pages: file.pages,
      textPreview: (file.textPreview ?? "").slice(0, MAX_TEXT_PREVIEW),
    })),
    tables: extraction.tables.map((table) => ({
      id: table.id,
      sourceFile: table.sourceFile,
      page: table.page,
      columns: table.columns,
      rows: table.rows.slice(0, MAX_ROWS),
      summaryRow: table.summaryRow,
    })),
    warnings: extraction.warnings,
  };

  try {
    const result = await chatJson({
      config,
      system: MATERIAL_RECONCILE_SYSTEM_PROMPT,
      user: buildMaterialReconcilePrompt(payload),
      timeoutMs: AI_TIMEOUT_MS,
    });
    const value = result.json as {
      tables?: unknown;
      selectedTableId?: unknown;
      warnings?: unknown;
      confidence?: unknown;
    };

    const byId = new Map(extraction.tables.map((table) => [table.id, table]));
    const conflicts: string[] = [];
    let changed = false;

    if (Array.isArray(value.tables)) {
      for (const raw of value.tables) {
        if (!raw || typeof raw !== "object") continue;
        const row = raw as Record<string, unknown>;
        const id = text(row.id);
        const original = byId.get(id);
        if (!original) continue;

        const columns = Array.isArray(row.columns)
          ? row.columns.map((item) => text(item).trim()).filter(Boolean)
          : original.columns;
        const rows = stringMatrix(row.rows) ?? original.rows;
        const summaryRow = Array.isArray(row.summaryRow)
          ? row.summaryRow.map((item) => text(item).trim())
          : original.summaryRow;

        const next: MaterialTable = standardizeMaterialTable({
          ...original,
          items: undefined,
          columns: columns.length > 0 ? columns : original.columns,
          rows,
          summaryRow,
        });
        byId.set(id, next);
        changed = true;
        if (Array.isArray(row.conflicts)) {
          for (const conflict of row.conflicts) {
            const item = text(conflict).trim();
            if (item) conflicts.push(`${original.sourceFile}：${item}`);
          }
        }
      }
    }

    const tables = extraction.tables.map((table) => byId.get(table.id) ?? table);
    const selectedTableId =
      text(value.selectedTableId) && byId.has(text(value.selectedTableId))
        ? text(value.selectedTableId)
        : extraction.selectedTableId;

    return {
      ...extraction,
      tables,
      selectedTableId,
      warnings: [
        ...extraction.warnings,
        ...(Array.isArray(value.warnings)
          ? value.warnings.map((item) => text(item).trim()).filter(Boolean)
          : []),
      ],
      conflicts,
      reconciledAt: new Date().toISOString(),
      reconcileModel: `deepseek:${config.model}`,
      reconcileConfidence:
        typeof value.confidence === "number" && Number.isFinite(value.confidence)
          ? Math.min(1, Math.max(0, value.confidence))
          : null,
    };
  } catch (error) {
    return {
      ...extraction,
      warnings: [
        ...extraction.warnings,
        `AI 校对失败，已保留代码抽取结果：${
          error instanceof Error ? error.message.slice(0, 120) : "未知错误"
        }`,
      ],
      reconciledAt: new Date().toISOString(),
      reconcileModel: `deepseek:${config.model}`,
      reconcileConfidence: null,
    };
  }
}
