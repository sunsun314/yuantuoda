"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/button";
import { cn } from "@/components/cn";
import { readDemoUser } from "@/components/demo-user";
import { formatDateTime } from "@/components/format";
import { useToast } from "@/components/toast";
import {
  getGroupSupplierBoard,
  recommendSuppliersWithAi,
} from "@/lib/actions/supplier";
import { listSuppliers } from "@/lib/actions/supplier-admin";
import type { SupplierGroupAssignment } from "@/lib/supplier-recommend";

const COLLAPSED_ROWS = 7;
const EXPANDED_ROWS = 15;
const DEFAULT_SELECTED = 3;

interface SupplierOption {
  supplierId: string;
  name: string;
  ruleScore: number;
  added?: boolean;
}

interface PickRow {
  key: string;
  groupName: string;
  rowCount: number;
  supplierId: string;
  reason: string;
  risk: string | null;
  options: SupplierOption[];
}

function rowsFromGroups(groups: SupplierGroupAssignment[]): PickRow[] {
  return groups.map((group) => ({
    key: group.groupId,
    groupName: group.groupName,
    rowCount: group.rowCount,
    supplierId: group.supplierId,
    reason: group.reason,
    risk: group.risk,
    options:
      group.options.length > 0
        ? group.options
        : [{ supplierId: group.supplierId, name: group.name, ruleScore: group.ruleScore ?? 0 }],
  }));
}

export function SupplierGroupPick({
  opportunityId,
  inquiryEditable,
  onSupplierIdsChange,
  onGroupAssignmentsChange,
  onOpenSupplier,
}: {
  opportunityId: string;
  inquiryEditable: boolean;
  onSupplierIdsChange: (supplierIds: string[]) => void;
  onGroupAssignmentsChange?: (
    groups: Array<{ groupId: string; supplierIds: string[] }>,
  ) => void;
  onOpenSupplier?: (supplier: { supplierId: string; name: string }) => void;
}) {
  const { show } = useToast();
  const [summary, setSummary] = useState<string | null>(null);
  const [source, setSource] = useState<"AI" | "RULE" | null>(null);
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const [activeKey, setActiveKey] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<PickRow[]>([]);
  const [keyword, setKeyword] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState<
    Array<{ id: string; name: string; city: string | null; blacklisted: boolean }>
  >([]);

  const applyGroups = useCallback((groups: SupplierGroupAssignment[], meta?: {
    summary?: string | null;
    source?: "AI" | "RULE" | null;
    generatedAt?: string | null;
  }) => {
    const nextRows = rowsFromGroups(groups);
    const nextPicks: Record<string, string[]> = {};
    for (const row of nextRows) {
      nextPicks[row.key] = row.options
        .slice(0, DEFAULT_SELECTED)
        .map((option) => option.supplierId)
        .filter(Boolean);
    }
    setRows(nextRows);
    setPicks(nextPicks);
    setActiveKey(nextRows[0]?.key ?? "");
    setExpanded(false);
    setKeyword("");
    setSearchHits([]);
    if (meta) {
      setSummary(meta.summary ?? null);
      setSource(meta.source ?? null);
      setGeneratedAt(meta.generatedAt ?? null);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getGroupSupplierBoard({ opportunityId })
      .then((result) => {
        if (!alive || !result.ok) return;
        applyGroups(result.data.groups, result.data);
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [applyGroups, opportunityId]);

  const active = rows.find((row) => row.key === activeKey) ?? rows[0] ?? null;
  const selectedIds = active ? picks[active.key] ?? [] : [];
  const visibleOptions = (active?.options ?? []).slice(
    0,
    expanded ? EXPANDED_ROWS : COLLAPSED_ROWS,
  );
  const canExpand = (active?.options.length ?? 0) > COLLAPSED_ROWS;

  const selectedSupplierIds = useMemo(() => {
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      for (const supplierId of picks[row.key] ?? []) {
        if (!supplierId || seen.has(supplierId)) continue;
        seen.add(supplierId);
        ids.push(supplierId);
      }
    }
    return ids;
  }, [picks, rows]);

  useEffect(() => {
    onSupplierIdsChange(selectedSupplierIds);
  }, [onSupplierIdsChange, selectedSupplierIds]);

  useEffect(() => {
    onGroupAssignmentsChange?.(
      rows
        .map((row) => ({
          groupId: row.key,
          supplierIds: picks[row.key] ?? [],
        }))
        .filter((group) => group.supplierIds.length > 0),
    );
  }, [onGroupAssignmentsChange, picks, rows]);

  useEffect(() => {
    const query = keyword.trim();
    if (!query) {
      setSearchHits([]);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      listSuppliers({ keyword: query, status: "ACTIVE", page: 1, pageSize: 8 })
        .then((result) => {
          if (!alive) return;
          if (!result.ok) {
            setSearchHits([]);
            return;
          }
          setSearchHits(
            result.data.items.map((item) => ({
              id: item.id,
              name: item.name,
              city: item.city ?? item.province,
              blacklisted: item.blacklisted || item.status === "BLACKLISTED",
            })),
          );
        })
        .catch(() => {
          if (alive) setSearchHits([]);
        })
        .finally(() => {
          if (alive) setSearching(false);
        });
    }, 280);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [keyword]);

  const handleGenerate = async () => {
    setGenerating(true);
    setError(null);
    try {
      const result = await recommendSuppliersWithAi({
        opportunityId,
        actorId: readDemoUser()?.id,
      });
      if (!result.ok) {
        setError(result.error);
        show(result.error, "error");
        return;
      }
      applyGroups(result.data.groupAssignments ?? [], {
        summary: result.data.summary,
        source: result.data.source,
        generatedAt: result.data.generatedAt,
      });
      const count = result.data.groupAssignments?.length ?? 0;
      show(
        `已为 ${count} 个物料组推荐供应商${result.data.source === "AI" ? "" : "（规则兜底）"}`,
      );
    } catch {
      setError("供应商推荐失败，请稍后重试");
      show("供应商推荐失败，请稍后重试", "error");
    } finally {
      setGenerating(false);
    }
  };

  const selectGroup = (key: string) => {
    setActiveKey(key);
    setExpanded(false);
    setKeyword("");
    setSearchHits([]);
  };

  const toggleSupplier = (supplierId: string) => {
    if (!active || !inquiryEditable) return;
    setPicks((current) => {
      const list = current[active.key] ?? [];
      const next = list.includes(supplierId)
        ? list.filter((id) => id !== supplierId)
        : [...list, supplierId];
      return { ...current, [active.key]: next };
    });
  };

  const addFromLibrary = (hit: { id: string; name: string; blacklisted: boolean }) => {
    if (!active || !inquiryEditable) return;
    if (hit.blacklisted) {
      show("黑名单供应商不能加入", "error");
      return;
    }
    setRows((current) =>
      current.map((row) => {
        if (row.key !== active.key) return row;
        if (row.options.some((option) => option.supplierId === hit.id)) return row;
        return {
          ...row,
          options: [
            { supplierId: hit.id, name: hit.name, ruleScore: 0, added: true },
            ...row.options,
          ],
        };
      }),
    );
    setPicks((current) => {
      const list = current[active.key] ?? [];
      if (list.includes(hit.id)) return current;
      return { ...current, [active.key]: [...list, hit.id] };
    });
    setExpanded(true);
    show(`已加入 ${active.groupName}：${hit.name}`);
  };

  if (loading) {
    return (
      <section className="card mb-4 px-5 py-4">
        <div className="h-4 w-48 animate-pulse rounded bg-line" />
        <div className="mt-3 flex gap-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="h-14 w-36 animate-pulse rounded-md bg-surface" />
          ))}
        </div>
      </section>
    );
  }

  return (
    <section className="card mb-4 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold text-ink">按物料组推荐</h2>
            {source ? (
              <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium text-brand">
                {source === "AI" ? "AI 推荐" : "规则排序"}
              </span>
            ) : null}
            <span className="text-[12px] text-ink-muted">
              {rows.length > 0 ? `${rows.length} 个物料组` : "尚未分组"}
              {generatedAt ? ` · ${formatDateTime(generatedAt)}` : ""}
            </span>
          </div>
          <p className="mt-1 max-w-3xl text-[12px] leading-5 text-ink-muted">
            {summary ?? "切换物料组，可多选推荐供应商，也可从供应商库搜索后加入该组。"}
          </p>
          {error ? <p className="mt-1 text-[12px] text-status-danger">{error}</p> : null}
        </div>
        <Button variant="secondary" size="sm" onClick={handleGenerate} disabled={generating}>
          {generating ? "推荐中…" : rows.length > 0 ? "重新推荐" : "按物料组推荐"}
        </Button>
      </div>

      {rows.length === 0 || !active ? (
        <div className="border-t border-line px-5 py-8 text-[12px] text-ink-faint">
          产品明细里还没有已保存的分组。请先在产品明细中分成组并保存，这里会按组列出各自的推荐供应商。
        </div>
      ) : (
        <>
          <div className="border-b border-line px-3">
            <nav className="-mb-px flex gap-1 overflow-x-auto" aria-label="物料组">
              {rows.map((row) => {
                const selected = row.key === active.key;
                const count = (picks[row.key] ?? []).length;
                return (
                  <button
                    key={row.key}
                    type="button"
                    onClick={() => selectGroup(row.key)}
                    aria-current={selected ? "page" : undefined}
                    className={cn(
                      "mb-0 flex min-w-[8.5rem] max-w-[14rem] shrink-0 flex-col items-start border-b-2 px-3 py-2 text-left transition-colors",
                      selected
                        ? "border-brand text-brand"
                        : "border-transparent text-ink-muted hover:border-line hover:text-ink",
                    )}
                  >
                    <span className="truncate text-[13px] font-medium">{row.groupName}</span>
                    <span className="mt-0.5 truncate text-[11px] text-ink-faint">
                      {row.rowCount > 0 ? `${row.rowCount} 行` : "推荐"}
                      {` · 已选 ${count} 家`}
                    </span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="border-b border-line bg-surface/40 px-5 py-3">
            <div className="text-[12px] text-ink-muted">
              <span className="font-medium text-ink">{active.groupName}</span>
              <span className="mx-1.5 text-ink-faint">·</span>
              已选 {selectedIds.length} 家，可多选，也可从库中搜索添加
            </div>
            <div className="mt-2">
              <input
                className="input h-9 w-full text-[13px]"
                placeholder="搜索供应商名称、简称或编号，添加到当前物料组"
                value={keyword}
                disabled={!inquiryEditable}
                onChange={(event) => setKeyword(event.target.value)}
              />
              {keyword.trim() ? (
                <div className="mt-2 overflow-hidden rounded-md border border-line bg-white">
                  {searching ? (
                    <div className="px-3 py-2 text-[12px] text-ink-faint">搜索中…</div>
                  ) : searchHits.length === 0 ? (
                    <div className="px-3 py-2 text-[12px] text-ink-faint">没有匹配的供应商</div>
                  ) : (
                    searchHits.map((hit) => {
                      const exists = active.options.some((option) => option.supplierId === hit.id);
                      return (
                        <div
                          key={hit.id}
                          className="flex items-center justify-between gap-3 border-b border-line px-3 py-2 last:border-0"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-[13px] text-ink">{hit.name}</div>
                            <div className="text-[11px] text-ink-faint">
                              {hit.city ?? "未填地区"}
                              {hit.blacklisted ? " · 黑名单" : ""}
                            </div>
                          </div>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={!inquiryEditable || exists || hit.blacklisted}
                            onClick={() => addFromLibrary(hit)}
                          >
                            {exists ? "已在本组" : "添加"}
                          </Button>
                        </div>
                      );
                    })
                  )}
                </div>
              ) : null}
            </div>
          </div>

          <div>
            {visibleOptions.map((option, index) => {
              const chosen = selectedIds.includes(option.supplierId);
              const recommended = option.supplierId === active.supplierId;
              return (
                <div
                  key={option.supplierId}
                  className={cn(
                    "flex w-full items-start gap-3 border-b border-line px-5 py-3 last:border-0",
                    chosen ? "bg-brand-soft/50" : "",
                  )}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 cursor-pointer rounded border-line accent-brand disabled:cursor-not-allowed"
                    checked={chosen}
                    disabled={!inquiryEditable}
                    aria-label={`选择 ${option.name}`}
                    onChange={() => toggleSupplier(option.supplierId)}
                  />
                  <span
                    className={cn(
                      "mt-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded px-1 text-[11px] font-semibold",
                      chosen ? "bg-brand text-white" : "bg-surface text-ink-muted",
                    )}
                  >
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-medium text-ink">{option.name}</span>
                      {recommended ? (
                        <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
                          推荐
                        </span>
                      ) : null}
                      {option.added ? (
                        <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-ink-muted">
                          手动添加
                        </span>
                      ) : null}
                      {option.ruleScore > 0 ? (
                        <span className="text-[11px] tabular-nums text-ink-faint">
                          {option.ruleScore} 分
                        </span>
                      ) : null}
                    </span>
                    {recommended && !option.added ? (
                      <span className="mt-1 block text-[12px] leading-5 text-ink-muted">
                        {active.reason}
                        {active.risk ? ` · 风险：${active.risk}` : ""}
                      </span>
                    ) : null}
                  </span>
                  {onOpenSupplier ? (
                    <button
                      type="button"
                      className="shrink-0 text-[11px] text-brand hover:underline"
                      onClick={() =>
                        onOpenSupplier({ supplierId: option.supplierId, name: option.name })
                      }
                    >
                      档案
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>

          {canExpand ? (
            <div className="flex justify-center border-t border-line py-2">
              <Button variant="ghost" size="sm" onClick={() => setExpanded((value) => !value)}>
                {expanded
                  ? "收起为 7 家"
                  : `展开至 ${Math.min(active.options.length, EXPANDED_ROWS)} 家`}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
