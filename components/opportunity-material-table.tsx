"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/button";
import { cn } from "@/components/cn";
import { readDemoUser } from "@/components/demo-user";
import { formatDateTime } from "@/components/format";
import { useToast } from "@/components/toast";
import {
  regenerateMaterialGroups,
  saveManualMaterialTable,
  saveMaterialAcceptance,
  saveMaterialGroups,
} from "@/lib/actions/material-table";
import { formatMaterialSourceLabel } from "@/lib/material-source";
import {
  rowGroupMap,
  summarizeMaterialGroups,
  ungroupedRowIndexes,
} from "@/lib/material-groups";
import type { MaterialGroup, MaterialTable } from "@/lib/types";
import { STANDARD_MATERIAL_COLUMNS } from "@/lib/material-standard";

function cleanLabel(value: string): string {
  return value.replace(/\s+/g, "");
}

/** 页面展示用列名：源文件里的「物资名称」统一显示为「产品名称」。 */
function displayColumnLabel(value: string): string {
  const label = cleanLabel(value);
  return label === "物资名称" ? "产品名称" : label;
}

function isNumericColumn(header: string): boolean {
  return /数量|单价|合价|金额|税率|比例/.test(cleanLabel(header));
}

function cellText(value: string | undefined): string {
  return (value ?? "").replace(/\r?\n/g, " ").trim();
}

function columnWeight(header: string): number {
  const value = cleanLabel(header);
  if (/^(序号|行号)$/.test(value)) return 4;
  if (/^单位$/.test(value)) return 5;
  if (/数量/.test(value)) return 6;
  if (/税率/.test(value)) return 4;
  if (/日期|时间|交期/.test(value)) return 8;
  if (/单价|合价|金额|总价/.test(value)) return 8;
  if (/品牌/.test(value)) return 8;
  if (/产品细节|规格|型号|材质|技术标准/.test(value)) return 22;
  if (/验收方式|验收标准/.test(value)) return 16;
  if (/名称|物料|物资|产品|品名|标的/.test(value)) return 12;
  if (/备注/.test(value)) return 14;
  if (/地址|地点/.test(value)) return 14;
  return 8;
}

function columnWidths(columns: string[]): number[] {
  const weights = columns.map(columnWeight);
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  return weights.map((weight) => (weight / total) * 100);
}

function summaryTextOf(table: MaterialTable): string {
  return (
    table.summaryRow
      ?.map((cell, index) => ({
        cell: cellText(cell),
        header: table.columns[index] ?? "",
      }))
      .filter(
        (item) =>
          item.cell &&
          !/^(合计|合价)/.test(item.cell) &&
          /数量|金额|合价|总价|合计|税额|税率/.test(cleanLabel(item.header)),
      )
      .map((item) => item.cell)
      .join(" / ") ?? ""
  );
}

const GROUP_STYLES = [
  { bar: "bg-sky-600", chip: "border-sky-600/25 bg-sky-600/10 text-sky-800" },
  {
    bar: "bg-emerald-600",
    chip: "border-emerald-600/25 bg-emerald-600/10 text-emerald-800",
  },
  {
    bar: "bg-amber-600",
    chip: "border-amber-600/25 bg-amber-600/10 text-amber-900",
  },
  {
    bar: "bg-rose-600",
    chip: "border-rose-600/25 bg-rose-600/10 text-rose-800",
  },
  {
    bar: "bg-cyan-700",
    chip: "border-cyan-700/25 bg-cyan-700/10 text-cyan-900",
  },
  {
    bar: "bg-orange-600",
    chip: "border-orange-600/25 bg-orange-600/10 text-orange-900",
  },
] as const;

function cloneGroups(groups: MaterialGroup[]): MaterialGroup[] {
  return groups.map((group) => ({
    ...group,
    rowIndexes: [...group.rowIndexes],
  }));
}

function groupsEqual(a: MaterialGroup[], b: MaterialGroup[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((group, index) => {
    const other = b[index];
    if (!other || group.name !== other.name || group.id !== other.id) {
      return false;
    }
    if (group.rowIndexes.length !== other.rowIndexes.length) return false;
    return group.rowIndexes.every(
      (rowIndex, order) => rowIndex === other.rowIndexes[order],
    );
  });
}

function nextGroupId(groups: MaterialGroup[]): string {
  let n = groups.length + 1;
  const used = new Set(groups.map((group) => group.id));
  while (used.has(`g${n}`)) n += 1;
  return `g${n}`;
}

const MANUAL_COLUMNS = [...STANDARD_MATERIAL_COLUMNS];

function cloneRows(rows: string[][]): string[][] {
  return rows.map((row) => [...row]);
}

function createManualTable(opportunityId: string): MaterialTable {
  return {
    id: `manual:${opportunityId}#0`,
    columns: [...MANUAL_COLUMNS],
    rows: [["1", "", "", "", "", "", ""]],
    summaryRow: null,
    sourceFile: "手工录入",
    tableIndex: 0,
    page: null,
    score: 0,
    extractedAt: new Date().toISOString(),
    groups: [],
    groupsSource: null,
    groupsSavedAt: null,
    groupsModel: null,
  };
}

function rowsEqual(a: string[][], b: string[][]): boolean {
  if (a.length !== b.length) return false;
  return a.every((row, index) => {
    const other = b[index];
    if (!other || row.length !== other.length) return false;
    return row.every((cell, cellIndex) => cell === (other[cellIndex] ?? ""));
  });
}

function sourceLabel(source: MaterialTable["groupsSource"]): string {
  if (source === "AI") return "AI 预分组";
  if (source === "USER") return "已人工调整";
  if (source === "RULE") return "规则预分组";
  return "待分组";
}

/**
 * 标讯详情：附件解析物料表 + AI 预分组展示 / 手动调整保存。
 */
export function OpportunityMaterialTable({
  opportunityId,
  tables: initialTables,
  selectedId,
}: {
  opportunityId: string;
  tables: MaterialTable[];
  selectedId?: string | null;
}) {
  const router = useRouter();
  const { show } = useToast();
  const [manualDraft] = useState<MaterialTable>(() =>
    createManualTable(opportunityId),
  );
  const [tables, setTables] = useState(initialTables);
  const [activeId, setActiveId] = useState(selectedId ?? initialTables[0]?.id ?? manualDraft.id);
  const [editing, setEditing] = useState(initialTables.length === 0);
  const [draftGroups, setDraftGroups] = useState<MaterialGroup[]>([]);
  const [draftRows, setDraftRows] = useState<string[][]>(() =>
    cloneRows(initialTables[0]?.rows ?? manualDraft.rows),
  );
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [targetGroupId, setTargetGroupId] = useState("");
  const [newGroupName, setNewGroupName] = useState("");
  const [saving, setSaving] = useState(false);
  const [savingAcceptance, setSavingAcceptance] = useState(false);
  const [acceptanceDraft, setAcceptanceDraft] = useState("");
  const [regenerating, setRegenerating] = useState(false);

  useEffect(() => {
    setTables(initialTables);
    if (initialTables.length > 0) {
      setEditing(false);
    } else {
      setEditing(true);
      setActiveId(manualDraft.id);
      setDraftRows(cloneRows(manualDraft.rows));
      setDraftGroups([]);
    }
  }, [initialTables, manualDraft]);

  const active = useMemo(
    () =>
      tables.find((table) => table.id === activeId) ??
      tables[0] ??
      (tables.length === 0 ? manualDraft : null),
    [tables, activeId, manualDraft],
  );

  useEffect(() => {
    setAcceptanceDraft(active?.acceptanceMethod ?? "");
  }, [active?.id, active?.acceptanceMethod]);

  useEffect(() => {
    if (editing || !active) return;
    const next = active.groups ?? [];
    setDraftGroups(cloneGroups(next));
    setDraftRows(cloneRows(active.rows));
    setSelectedRows(new Set());
    setTargetGroupId(next[0]?.id ?? "");
    setNewGroupName("");
  }, [editing, active]);

  if (!active) return null;

  const isManualNew = tables.length === 0;
  const savedGroups = active.groups ?? [];
  const groups = editing ? draftGroups : savedGroups;
  const groupMap = rowGroupMap(groups);
  const displayRows = editing ? draftRows : active.rows;
  const ungrouped = ungroupedRowIndexes(displayRows.length, groups);
  const summaryText = summaryTextOf(active);
  const hasMultiple = tables.length > 1;
  const widths = columnWidths(active.columns);
  const dirty =
    editing &&
    (!groupsEqual(draftGroups, savedGroups) ||
      !rowsEqual(draftRows, active.rows));
  const acceptanceDirty =
    acceptanceDraft.trim() !== (active.acceptanceMethod ?? "").trim();
  const confirmed = Boolean(active.groupsSavedAt);
  const isManualSource =
    isManualNew || active.sourceFile === "手工录入";

  const toggleRow = (rowIndex: number) => {
    if (!editing) return;
    setSelectedRows((current) => {
      const next = new Set(current);
      if (next.has(rowIndex)) next.delete(rowIndex);
      else next.add(rowIndex);
      return next;
    });
  };

  const toggleAll = () => {
    if (!editing) return;
    setSelectedRows((current) => {
      if (current.size === displayRows.length) return new Set();
      return new Set(displayRows.map((_, index) => index));
    });
  };

  const updateCell = (rowIndex: number, columnIndex: number, value: string) => {
    setDraftRows((current) =>
      current.map((row, index) =>
        index === rowIndex
          ? row.map((cell, cellIndex) =>
              cellIndex === columnIndex ? value : cell,
            )
          : row,
      ),
    );
  };

  const addDraftRow = () => {
    setDraftRows((current) => [
      ...current,
      active.columns.map((_, index) =>
        index === 0 ? String(current.length + 1) : "",
      ),
    ]);
  };

  const removeDraftRow = (rowIndex: number) => {
    setDraftRows((current) => current.filter((_, index) => index !== rowIndex));
    setDraftGroups((current) =>
      current
        .map((group) => ({
          ...group,
          rowIndexes: group.rowIndexes
            .filter((index) => index !== rowIndex)
            .map((index) => (index > rowIndex ? index - 1 : index)),
        }))
        .filter((group) => group.rowIndexes.length > 0),
    );
    setSelectedRows((current) => {
      const next = new Set<number>();
      for (const index of current) {
        if (index === rowIndex) continue;
        next.add(index > rowIndex ? index - 1 : index);
      }
      return next;
    });
  };

  const moveSelectedToGroup = (groupId: string) => {
    if (!groupId || selectedRows.size === 0) return;
    const selected = [...selectedRows].sort((a, b) => a - b);
    setDraftGroups((current) =>
      current.map((group) => {
        const without = group.rowIndexes.filter((index) => !selectedRows.has(index));
        if (group.id !== groupId) return { ...group, rowIndexes: without };
        return {
          ...group,
          rowIndexes: [...new Set([...without, ...selected])].sort(
            (a, b) => a - b,
          ),
        };
      }),
    );
    setSelectedRows(new Set());
  };

  const createGroupFromSelected = () => {
    if (selectedRows.size === 0) return;
    const name = newGroupName.trim() || `第 ${draftGroups.length + 1} 组`;
    const id = nextGroupId(draftGroups);
    const selected = [...selectedRows].sort((a, b) => a - b);
    setDraftGroups((current) => [
      ...current.map((group) => ({
        ...group,
        rowIndexes: group.rowIndexes.filter((index) => !selectedRows.has(index)),
      })),
      { id, name, rowIndexes: selected },
    ]);
    setSelectedRows(new Set());
    setNewGroupName("");
    setTargetGroupId(id);
  };

  const ungroupSelected = () => {
    if (selectedRows.size === 0) return;
    setDraftGroups((current) =>
      current
        .map((group) => ({
          ...group,
          rowIndexes: group.rowIndexes.filter((index) => !selectedRows.has(index)),
        }))
        .filter((group) => group.rowIndexes.length > 0),
    );
    setSelectedRows(new Set());
  };

  const renameGroup = (groupId: string, name: string) => {
    setDraftGroups((current) =>
      current.map((group) =>
        group.id === groupId ? { ...group, name } : group,
      ),
    );
  };

  const removeEmptyGroups = () => {
    setDraftGroups((current) =>
      current.filter((group) => group.rowIndexes.length > 0),
    );
  };

  const startEdit = () => {
    setDraftGroups(cloneGroups(savedGroups));
    setDraftRows(cloneRows(active.rows));
    setSelectedRows(new Set());
    setEditing(true);
  };

  const cancelEdit = () => {
    setDraftGroups(cloneGroups(savedGroups));
    setDraftRows(cloneRows(active.rows));
    setSelectedRows(new Set());
    setEditing(false);
  };

  const handleSave = async () => {
    if (!active) return;
    const rowMap = new Map<number, number>();
    const cleanedRows: string[][] = [];
    draftRows.forEach((row, rowIndex) => {
      const cells = active.columns.map((_, index) =>
        String(row[index] ?? "").trim(),
      );
      const hasContent = cells.some((cell, index) => {
        if (!cell) return false;
        return !(index === 0 && /^[\d.]+$/.test(cell));
      });
      if (!hasContent) return;
      rowMap.set(rowIndex, cleanedRows.length);
      cleanedRows.push(cells);
    });
    if (cleanedRows.length === 0) {
      show("请至少填写一行产品明细", "error");
      return;
    }
    const cleanedGroups = draftGroups
      .map((group) => ({
        ...group,
        name: group.name.trim() || "未命名分组",
        rowIndexes: group.rowIndexes
          .map((index) => rowMap.get(index))
          .filter((index): index is number => index !== undefined),
      }))
      .filter((group) => group.rowIndexes.length > 0);
    const ungroupedCount = ungroupedRowIndexes(
      cleanedRows.length,
      cleanedGroups,
    ).length;
    if (cleanedGroups.length > 0 && ungroupedCount > 0) {
      const ok = window.confirm(
        `还有 ${ungroupedCount} 行未分组，确认仍保存？`,
      );
      if (!ok) return;
    }
    setSaving(true);
    try {
      const result = await saveManualMaterialTable({
        opportunityId,
        tableId: isManualNew ? null : active.id,
        columns: active.columns,
        rows: cleanedRows,
        groups: cleanedGroups,
        acceptanceMethod: acceptanceDraft.trim() || null,
        actorId: readDemoUser()?.id,
      });
      if (!result.ok) {
        show(result.error, "error");
        return;
      }
      const savedTable = result.data.table;
      setTables((current) => {
        const exists = current.some((table) => table.id === savedTable.id);
        return exists
          ? current.map((table) =>
              table.id === savedTable.id ? savedTable : table,
            )
          : [...current, savedTable];
      });
      setActiveId(savedTable.id);
      setEditing(false);
      setDraftRows(cloneRows(savedTable.rows));
      setDraftGroups(cloneGroups(savedTable.groups ?? []));
      setSelectedRows(new Set());
      show("产品明细与分组已保存");
      router.refresh();
    } catch {
      show("保存失败，请稍后重试", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAcceptance = async () => {
    if (!active || isManualNew) return;
    setSavingAcceptance(true);
    try {
      const result = await saveMaterialAcceptance({
        opportunityId,
        tableId: active.id,
        acceptanceMethod: acceptanceDraft.trim() || null,
        actorId: readDemoUser()?.id,
      });
      if (!result.ok) {
        show(result.error, "error");
        return;
      }
      setTables((current) =>
        current.map((table) =>
          table.id === result.data.table.id ? result.data.table : table,
        ),
      );
      show("验收方式已保存");
      router.refresh();
    } catch {
      show("验收方式保存失败，请稍后重试", "error");
    } finally {
      setSavingAcceptance(false);
    }
  };

  const handleConfirm = async () => {
    if (!active) return;
    setSaving(true);
    try {
      const result = await saveMaterialGroups({
        opportunityId,
        tableId: active.id,
        groups: savedGroups,
        actorId: readDemoUser()?.id,
      });
      if (!result.ok) {
        show(result.error, "error");
        return;
      }
      setTables((current) =>
        current.map((table) =>
          table.id === result.data.table.id ? result.data.table : table,
        ),
      );
      show("已确认物料分组");
      router.refresh();
    } catch {
      show("确认失败，请稍后重试", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerate = async () => {
    if (!active) return;
    if (editing && dirty) {
      const ok = window.confirm("重新 AI 分组会覆盖当前未保存的调整，是否继续？");
      if (!ok) return;
    } else if (!editing) {
      const ok = window.confirm("将用 AI 重新生成分组（覆盖当前结果），是否继续？");
      if (!ok) return;
    }
    setRegenerating(true);
    try {
      const result = await regenerateMaterialGroups({
        opportunityId,
        tableId: active.id,
        actorId: readDemoUser()?.id,
      });
      if (!result.ok) {
        show(result.error, "error");
        return;
      }
      setTables((current) =>
        current.map((table) =>
          table.id === result.data.table.id ? result.data.table : table,
        ),
      );
      setDraftGroups(cloneGroups(result.data.table.groups ?? []));
      setSelectedRows(new Set());
      setEditing(false);
      show("已重新生成分组");
      router.refresh();
    } catch {
      show("重新分组失败，请稍后重试", "error");
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <section className="card mt-4 overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-line px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold text-ink">产品明细</h2>
            <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
              {isManualSource ? "手工录入" : "附件解析"}
            </span>
            <span className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-ink-muted">
              {sourceLabel(active.groupsSource)}
            </span>
            {confirmed ? (
              <span className="rounded border border-status-ok/20 bg-status-ok/10 px-1.5 py-0.5 text-[10px] text-status-ok">
                已保存
              </span>
            ) : (
              <span className="rounded border border-status-warn/20 bg-status-warn/10 px-1.5 py-0.5 text-[10px] text-status-warn">
                {isManualNew ? "待填写" : "待确认"}
              </span>
            )}
          </div>
          <p className="mt-1 break-all text-[11px] leading-5 text-ink-faint">
            {isManualNew ? (
              "来源：手工录入"
            ) : (
              <>
                来源：{formatMaterialSourceLabel(active.sourceFile)}
                {active.page ? ` · 第 ${active.page} 页` : ""} ·{" "}
                {formatDateTime(active.extractedAt)}
                {active.groupsModel ? ` · ${active.groupsModel}` : ""}
              </>
            )}
          </p>
          <p className="mt-0.5 text-[11px] text-ink-muted">
            {isManualNew
              ? "附件未能解析出产品明细，请手动新增物料行并分组保存，便于后续按组询价。"
              : "可手动修改物料、增删行并调整分组后保存，便于立项后按组询价。"}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-ink-muted">验收方式</span>
            <input
              className="input h-8 w-full max-w-[380px] text-[12px] sm:w-[320px]"
              value={acceptanceDraft}
              onChange={(event) => setAcceptanceDraft(event.target.value)}
              placeholder="未解析到验收方式，可手动填写"
              disabled={saving || savingAcceptance}
              aria-label="验收方式"
            />
            {!isManualNew ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleSaveAcceptance()}
                disabled={!acceptanceDirty || saving || savingAcceptance}
              >
                {savingAcceptance ? "保存中…" : "保存验收方式"}
              </Button>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasMultiple ? (
            <select
              className="select h-8 w-full text-[12px] sm:w-[280px]"
              value={active.id}
              disabled={editing}
              onChange={(event) => setActiveId(event.target.value)}
            >
              {tables.map((table, index) => (
                <option key={table.id} value={table.id}>
                  表 {index + 1} · {formatMaterialSourceLabel(table.sourceFile)}
                  {table.page ? ` · 第 ${table.page} 页` : ""}
                </option>
              ))}
            </select>
          ) : null}
          {!editing ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleRegenerate}
                disabled={regenerating || saving}
              >
                {regenerating ? "分组中…" : "重新 AI 分组"}
              </Button>
              <Button variant="secondary" size="sm" onClick={startEdit}>
                编辑物料 / 分组
              </Button>
              {!confirmed && savedGroups.length > 0 ? (
                <Button size="sm" onClick={handleConfirm} disabled={saving}>
                  {saving ? "保存中…" : "确认分组"}
                </Button>
              ) : null}
            </>
          ) : (
            <>
              {!isManualNew ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={cancelEdit}
                  disabled={saving}
                >
                  取消
                </Button>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                onClick={addDraftRow}
                disabled={saving}
              >
                新增行
              </Button>
              <Button size="sm" onClick={handleSave} disabled={saving}>
                {saving ? "保存中…" : "保存物料与分组"}
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface/40 px-4 py-2.5">
        {groups.map((group, order) => {
          const style = GROUP_STYLES[order % GROUP_STYLES.length];
          return (
            <div
              key={group.id}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]",
                style.chip,
              )}
            >
              <span className={cn("h-2 w-2 rounded-full", style.bar)} />
              {editing ? (
                <input
                  className="input h-6 w-[7.5rem] border-0 bg-transparent px-0 text-[11px] shadow-none focus-visible:ring-0"
                  value={group.name}
                  onChange={(event) => renameGroup(group.id, event.target.value)}
                  aria-label={`组名 ${group.id}`}
                />
              ) : (
                <span className="font-medium">{group.name}</span>
              )}
              <span className="tabular-nums opacity-80">
                {group.rowIndexes.length} 行
              </span>
            </div>
          );
        })}
        {ungrouped.length > 0 ? (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-2 py-1 text-[11px] text-ink-muted">
            未分组 · {ungrouped.length} 行
          </span>
        ) : null}
        {groups.length === 0 ? (
          <span className="text-[11px] text-ink-faint">暂无分组</span>
        ) : null}
      </div>

      {editing ? (
        <div className="flex flex-col gap-2 border-b border-line px-4 py-2.5 sm:flex-row sm:flex-wrap sm:items-center">
          <span className="text-[11px] text-ink-muted">
            已选 {selectedRows.size} 行
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="select h-8 min-w-[140px] text-[12px]"
              value={targetGroupId}
              onChange={(event) => setTargetGroupId(event.target.value)}
            >
              <option value="">移到已有组…</option>
              {draftGroups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
            <Button
              variant="secondary"
              size="sm"
              disabled={!targetGroupId || selectedRows.size === 0}
              onClick={() => moveSelectedToGroup(targetGroupId)}
            >
              移入
            </Button>
            <input
              className="input h-8 w-[140px] text-[12px]"
              placeholder="新组名称"
              value={newGroupName}
              onChange={(event) => setNewGroupName(event.target.value)}
            />
            <Button
              variant="secondary"
              size="sm"
              disabled={selectedRows.size === 0}
              onClick={createGroupFromSelected}
            >
              拆成新组
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={selectedRows.size === 0}
              onClick={ungroupSelected}
            >
              移出分组
            </Button>
            <Button variant="secondary" size="sm" onClick={removeEmptyGroups}>
              清理空组
            </Button>
          </div>
        </div>
      ) : null}

      {/* 大屏：表格 */}
      <div className="hidden lg:block">
        <table className="w-full table-fixed border-collapse text-[12px]">
          <colgroup>
            {editing ? <col style={{ width: "2.5rem" }} /> : null}
            <col style={{ width: "5.5rem" }} />
            {active.columns.map((column, index) => (
              <col key={`${column}-${index}`} style={{ width: `${widths[index]}%` }} />
            ))}
            {editing ? <col style={{ width: "3.5rem" }} /> : null}
          </colgroup>
          <thead>
            <tr className="bg-surface text-[11px] text-ink-muted">
              {editing ? (
                <th className="border-b border-line px-2 py-2 text-left">
                  <input
                    type="checkbox"
                    checked={
                      displayRows.length > 0 &&
                      selectedRows.size === displayRows.length
                    }
                    onChange={toggleAll}
                    aria-label="全选"
                  />
                </th>
              ) : null}
              <th className="border-b border-line px-2 py-2 text-left">分组</th>
              {active.columns.map((column, index) => (
                <th
                  key={`${column}-${index}`}
                  className={`break-words border-b border-line px-2 py-2 align-bottom leading-5 ${
                    isNumericColumn(column) ? "text-right" : "text-left"
                  }`}
                >
                  {displayColumnLabel(column)}
                </th>
              ))}
              {editing ? (
                <th className="border-b border-line px-2 py-2 text-left">操作</th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {displayRows.map((row, rowIndex) => {
              const mapped = groupMap.get(rowIndex);
              const style = mapped
                ? GROUP_STYLES[mapped.order % GROUP_STYLES.length]
                : null;
              return (
                <tr key={rowIndex} className="align-top">
                  {editing ? (
                    <td className="border-b border-line px-2 py-2">
                      <input
                        type="checkbox"
                        checked={selectedRows.has(rowIndex)}
                        onChange={() => toggleRow(rowIndex)}
                        aria-label={`选择第 ${rowIndex + 1} 行`}
                      />
                    </td>
                  ) : null}
                  <td className="border-b border-line px-2 py-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "h-4 w-1 shrink-0 rounded-full",
                          style?.bar ?? "bg-line",
                        )}
                      />
                      <span
                        className={cn(
                          "truncate text-[11px]",
                          mapped ? "text-ink" : "text-ink-faint",
                        )}
                        title={mapped?.group.name ?? "未分组"}
                      >
                        {mapped?.group.name ?? "未分组"}
                      </span>
                    </div>
                  </td>
                  {active.columns.map((column, columnIndex) => (
                    <td
                      key={`${rowIndex}-${columnIndex}`}
                      className={`break-words border-b border-line px-2 py-1.5 leading-5 ${
                        isNumericColumn(column)
                          ? "text-right tabular-nums text-ink"
                          : "text-ink-muted"
                      }`}
                    >
                      {editing ? (
                        <input
                          className={`input h-8 w-full min-w-0 px-1.5 text-[12px] ${
                            isNumericColumn(column) ? "text-right" : ""
                          }`}
                          value={row[columnIndex] ?? ""}
                          onChange={(event) =>
                            updateCell(rowIndex, columnIndex, event.target.value)
                          }
                          aria-label={`${displayColumnLabel(column)} 第 ${rowIndex + 1} 行`}
                        />
                      ) : (
                        cellText(row[columnIndex]) || "—"
                      )}
                    </td>
                  ))}
                  {editing ? (
                    <td className="border-b border-line px-2 py-2">
                      <button
                        type="button"
                        className="text-[11px] text-status-danger hover:underline disabled:opacity-50"
                        disabled={saving}
                        onClick={() => removeDraftRow(rowIndex)}
                      >
                        删除
                      </button>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
        {summaryText ? (
          <div className="border-t border-line bg-surface/40 px-4 py-2 text-right text-[12px] text-ink">
            合计：<span className="font-medium tabular-nums">{summaryText}</span>
          </div>
        ) : null}
      </div>

      {/* 小屏：逐条卡片 */}
      <div className="divide-y divide-line lg:hidden">
        {displayRows.map((row, rowIndex) => {
          const mapped = groupMap.get(rowIndex);
          const style = mapped
            ? GROUP_STYLES[mapped.order % GROUP_STYLES.length]
            : null;
          const fields = active.columns
            .map((column, columnIndex) => ({
              label: displayColumnLabel(column),
              columnIndex,
              value: cellText(row[columnIndex]),
              numeric: isNumericColumn(column),
            }))
            .filter((item) => editing || item.value);
          const title =
            fields.find((item) => /名称|物料|物资|产品|品名/.test(item.label))
              ?.value || `第 ${rowIndex + 1} 条`;
          return (
            <div key={rowIndex} className="px-4 py-3">
              <div className="mb-2 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    {editing ? (
                      <input
                        type="checkbox"
                        checked={selectedRows.has(rowIndex)}
                        onChange={() => toggleRow(rowIndex)}
                        aria-label={`选择第 ${rowIndex + 1} 行`}
                      />
                    ) : null}
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px]",
                        style?.chip ??
                          "border-line bg-surface text-ink-faint",
                      )}
                    >
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          style?.bar ?? "bg-line",
                        )}
                      />
                      {mapped?.group.name ?? "未分组"}
                    </span>
                  </div>
                  <div className="break-words text-[13px] font-medium text-ink">
                    {title}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-[11px] text-ink-faint">
                    第 {rowIndex + 1} 条
                  </span>
                  {editing ? (
                    <button
                      type="button"
                      className="text-[11px] text-status-danger hover:underline disabled:opacity-50"
                      disabled={saving}
                      onClick={() => removeDraftRow(rowIndex)}
                    >
                      删除
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="space-y-1">
                {fields.map((field) => (
                  <div
                    key={`${field.label}-${field.columnIndex}`}
                    className="grid grid-cols-[5.5rem_1fr] items-center gap-2 text-[12px] leading-5"
                  >
                    <span className="text-ink-faint">{field.label}</span>
                    {editing ? (
                      <input
                        className={`input h-8 w-full px-1.5 text-[12px] ${
                          field.numeric ? "text-right" : ""
                        }`}
                        value={row[field.columnIndex] ?? ""}
                        onChange={(event) =>
                          updateCell(
                            rowIndex,
                            field.columnIndex,
                            event.target.value,
                          )
                        }
                        aria-label={`${field.label} 第 ${rowIndex + 1} 行`}
                      />
                    ) : (
                      <span
                        className={
                          field.numeric
                            ? "break-words text-right tabular-nums text-ink"
                            : "break-words text-ink"
                        }
                      >
                        {field.value}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        {summaryText ? (
          <div className="bg-surface/40 px-4 py-2.5 text-right text-[12px] text-ink">
            合计：<span className="font-medium tabular-nums">{summaryText}</span>
          </div>
        ) : null}
      </div>

      <div className="border-t border-line px-4 py-2 text-[11px] text-ink-faint">
        当前分组：{summarizeMaterialGroups(groups)}
        {ungrouped.length > 0 ? ` · 未分组 ${ungrouped.length}` : ""}
      </div>
    </section>
  );
}
