/**
 * 物料表明细分：AI 优先，失败回落规则。
 * 系统提示词会追加「产品明细分组」Skill（MATERIAL_GROUP）当前启用业务规则。
 */
import { chatJson, getDeepSeekConfig } from "../ai/deepseek";
import {
  MATERIAL_GROUP_SYSTEM_PROMPT,
  buildMaterialGroupPrompt,
} from "../ai/prompts/material-group";
import {
  normalizeMaterialGroups,
  ruleGroupMaterialTable,
  ungroupedRowIndexes,
  withMaterialGroups,
} from "../material-groups";
import { systemPromptWithSkillRules } from "../skill-rules";
import type { MaterialTable } from "../types";

const AI_TIMEOUT_MS = 45_000;
const MAX_ROWS = 120;
const MAX_CELL = 80;

function shrinkCell(value: string): string {
  const text = value.replace(/\r?\n/g, " ").trim();
  if (text.length <= MAX_CELL) return text;
  return `${text.slice(0, MAX_CELL)}…`;
}

export async function groupMaterialTable(
  table: MaterialTable,
  options?: { forceAi?: boolean },
): Promise<MaterialTable> {
  if (table.rows.length === 0) {
    return withMaterialGroups(table, [], { source: "RULE" });
  }

  const fallback = ruleGroupMaterialTable(table);
  const config = getDeepSeekConfig();
  if (!config) return fallback;

  try {
    const rows = table.rows.slice(0, MAX_ROWS).map((row, index) => ({
      index,
      cells: row.map((cell) => shrinkCell(String(cell ?? ""))),
    }));
    const system = await systemPromptWithSkillRules(
      MATERIAL_GROUP_SYSTEM_PROMPT,
      "MATERIAL_GROUP",
    );
    const result = await chatJson({
      config,
      system,
      user: buildMaterialGroupPrompt({
        tableId: table.id,
        sourceFile: table.sourceFile,
        columns: table.columns,
        rows,
        rowCount: rows.length,
      }),
      timeoutMs: AI_TIMEOUT_MS,
    });

    const value = result.json as { groups?: unknown };
    let groups = normalizeMaterialGroups(value.groups, rows.length);

    // 超出截断的行并入最后一组或「其他」
    if (table.rows.length > rows.length) {
      const extra = Array.from(
        { length: table.rows.length - rows.length },
        (_, offset) => rows.length + offset,
      );
      if (groups.length > 0) {
        groups = groups.map((group, index) =>
          index === groups.length - 1
            ? { ...group, rowIndexes: [...group.rowIndexes, ...extra] }
            : group,
        );
      } else {
        groups = [{ id: "g1", name: "全部物料", rowIndexes: extra }];
      }
    }

    const missing = ungroupedRowIndexes(table.rows.length, groups);
    if (missing.length > 0) {
      groups = [
        ...groups,
        {
          id: `g${groups.length + 1}`,
          name: "其他",
          rowIndexes: missing,
        },
      ];
    }

    if (groups.length === 0) return fallback;

    return withMaterialGroups(table, groups, {
      source: "AI",
      model: config.model,
      savedAt: options?.forceAi ? null : null,
    });
  } catch (error) {
    console.warn("[groupMaterialTable] AI 分组失败，使用规则兜底", error);
    return fallback;
  }
}
