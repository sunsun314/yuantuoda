"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, buttonClass } from "@/components/button";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { InquiryChecklistPanel } from "@/components/inquiry-checklist";
import { createInquiry, matchSuppliers, toSupplierMatch } from "@/components/quote-data";
import type { SupplierMatch } from "@/components/quote-types";
import { SupplierCredentialDialog } from "@/components/supplier-credential-dialog";
import { SupplierAiRecommendPanel } from "@/components/supplier-ai-recommend";
import { StatusTag } from "@/components/status-tag";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";
import { getOpportunity } from "@/lib/actions/opportunity";
import { currentWorkflowStep } from "@/lib/flow";
import type { SupplierRecommendItem } from "@/lib/supplier-recommend";

const DEFAULT_PICK = 3;

interface OpportunityBrief {
  stage: string;
  title: string;
  categoryName: string | null;
  regionName: string | null;
}

function ScoreBar({ score }: { score: number }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-7 text-right text-[13px] font-medium tabular-nums text-ink">{score}</span>
      <span className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-line">
        <span
          className={
            score >= 80
              ? "block h-1.5 rounded-full bg-brand"
              : score >= 60
                ? "block h-1.5 rounded-full bg-status-warn"
                : "block h-1.5 rounded-full bg-ink-faint"
          }
          style={{ width: `${score}%` }}
        />
      </span>
    </div>
  );
}

function ChipList({
  items,
  empty,
  tone,
  max = 3,
}: {
  items: string[];
  empty: string;
  tone: "blue" | "danger";
  max?: number;
}) {
  if (items.length === 0) return <span className="text-[12px] text-ink-faint">{empty}</span>;
  const visible = items.slice(0, max);
  const rest = items.slice(max);
  const toneClass =
    tone === "danger"
      ? "bg-status-danger/10 text-status-danger"
      : "bg-brand-soft text-brand";

  return (
    <span className="flex flex-wrap items-center gap-1">
      {visible.map((item) => (
        <span
          key={item}
          className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] leading-4 ${toneClass}`}
        >
          {item}
        </span>
      ))}
      {rest.length > 0 ? (
        <Tooltip content={rest.join("；")}>
          <span className="cursor-default text-[11px] text-ink-muted">+{rest.length}</span>
        </Tooltip>
      ) : null}
    </span>
  );
}

export default function MatchPage() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params?.id) ? params.id[0] : (params?.id ?? "");
  const router = useRouter();
  const { show } = useToast();

  const [rows, setRows] = useState<SupplierMatch[] | null>(null);
  const [opportunity, setOpportunity] = useState<OpportunityBrief | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [credentialSupplier, setCredentialSupplier] = useState<{
    supplierId: string;
    name: string;
  } | null>(null);
  const [sending, setSending] = useState(false);
  const initializedFor = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);

    const matchTask = matchSuppliers({ opportunityId: id });
    const opportunityTask = getOpportunity({ id }).catch(() => null);

    Promise.all([matchTask, opportunityTask])
      .then(([matchResult, opportunityResult]) => {
        if (!alive) return;

        if (matchResult.ok) {
          const next = matchResult.data
            .map(toSupplierMatch)
            .filter((supplier) => !supplier.blacklisted)
            .sort((a, b) => b.matchScore - a.matchScore);
          setRows(next);

          if (initializedFor.current !== id) {
            initializedFor.current = id;
            setSelected(
              new Set(
                next
                  .filter((supplier) => !supplier.credentialExpired)
                  .slice(0, DEFAULT_PICK)
                  .map((supplier) => supplier.supplierId),
              ),
            );
          }
        } else {
          setRows(null);
          setError(matchResult.error);
        }

        if (opportunityResult && opportunityResult.ok) {
          const detail = opportunityResult.data;
          setOpportunity({
            stage: detail.stage,
            title: detail.title,
            categoryName: detail.categoryName ?? null,
            regionName: detail.regionName ?? null,
          });
        }
      })
      .catch(() => {
        if (alive) {
          setRows(null);
          setError("供应商匹配失败，请稍后重试");
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [id, reloadToken]);

  const candidates = rows ?? [];
  const inquiryEditable = opportunity ? opportunity.stage === "SHORTLISTED" : false;
  const nextStep = currentWorkflowStep(id, {
    stage: opportunity?.stage ?? "NEW",
  });

  const selectable = useMemo(
    () => candidates.filter((supplier) => !supplier.credentialExpired),
    [candidates],
  );

  const allSelected =
    selectable.length > 0 && selectable.every((supplier) => selected.has(supplier.supplierId));

  const toggleOne = useCallback((supplierId: string, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(supplierId);
      else next.delete(supplierId);
      return next;
    });
  }, []);

  const toggleAll = useCallback(() => {
    setSelected((current) => {
      if (allSelected) {
        const next = new Set(current);
        for (const supplier of selectable) next.delete(supplier.supplierId);
        return next;
      }
      return new Set([...current, ...selectable.map((supplier) => supplier.supplierId)]);
    });
  }, [allSelected, selectable]);

  const handleAiSelect = useCallback(
    (item: SupplierRecommendItem) => {
      if (!inquiryEditable) {
        show("当前阶段不能修改询价候选", "error");
        return;
      }
      const row = candidates.find((supplier) => supplier.supplierId === item.supplierId);
      if (row?.credentialExpired) {
        show("该供应商资质已过期，暂不可加入询价候选", "error");
        return;
      }
      setSelected((current) => {
        if (current.has(item.supplierId)) return current;
        const next = new Set(current);
        next.add(item.supplierId);
        return next;
      });
      show(`已加入询价候选：${item.name}`);
    },
    [candidates, inquiryEditable, show],
  );

  const handleSendInquiry = async () => {
    if (!inquiryEditable) {
      show("当前阶段不能重复标记已发送询价", "error");
      return;
    }
    const supplierIds = Array.from(selected);
    if (supplierIds.length === 0) {
      show("请至少选择 1 家供应商", "error");
      return;
    }

    setSending(true);
    try {
      const result = await createInquiry({ opportunityId: id, supplierIds });
      if (result.ok) {
        const count = result.data.inquiryCount ?? result.data.inquiryIds?.length ?? supplierIds.length;
        show(`已标记 ${count} 家供应商为「已发送询价」`);
        router.push(`/opportunities/${id}/quotes`);
        router.refresh();
      } else {
        show(result.error, "error");
      }
    } catch {
      show("询价发送失败，请稍后重试", "error");
    } finally {
      setSending(false);
    }
  };

  const columns: DataTableColumn<SupplierMatch>[] = [
    {
      key: "select",
      header: (
        <input
          type="checkbox"
          aria-label="全选可询价供应商"
          checked={allSelected}
          disabled={selectable.length === 0 || !inquiryEditable}
          onChange={toggleAll}
          className="h-4 w-4 cursor-pointer rounded border-line accent-brand disabled:cursor-not-allowed disabled:opacity-50"
        />
      ),
      align: "center",
      width: "w-12",
      render: (supplier) => {
        const checkbox = (
          <input
            type="checkbox"
            aria-label={`选择 ${supplier.name}`}
            checked={selected.has(supplier.supplierId)}
            disabled={supplier.credentialExpired || !inquiryEditable}
            onChange={(event) => toggleOne(supplier.supplierId, event.target.checked)}
            className="h-4 w-4 cursor-pointer rounded border-line accent-brand disabled:cursor-not-allowed disabled:opacity-40"
          />
        );

        if (!inquiryEditable) {
          return <Tooltip content="当前阶段不能重复标记已发送询价">{checkbox}</Tooltip>;
        }
        if (!supplier.credentialExpired) return checkbox;
        return <Tooltip content="资质已过期，暂不可标记已发送询价">{checkbox}</Tooltip>;
      },
    },
    {
      key: "supplier",
      header: "供应商",
      width: "min-w-[190px]",
      render: (supplier) => (
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-ink" title={supplier.name}>
            {supplier.name}
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-ink-faint">
            <span className="tabular-nums">{supplier.supplierCode ?? "—"}</span>
            <span>{supplier.contactPhoneMasked ?? "—"}</span>
            <button
              type="button"
              className="text-brand hover:underline"
              onClick={() =>
                setCredentialSupplier({ supplierId: supplier.supplierId, name: supplier.name })
              }
            >
              档案
            </button>
          </div>
        </div>
      ),
    },
    {
      key: "categories",
      header: "品类",
      width: "min-w-[110px]",
      render: (supplier) => (
        <div className="max-w-[140px] truncate text-[12px] text-ink-muted" title={supplier.categories.join("、")}>
          {supplier.categories.length > 0 ? supplier.categories.join("、") : "—"}
        </div>
      ),
    },
    {
      key: "regions",
      header: "覆盖地区",
      width: "min-w-[120px]",
      render: (supplier) => (
        <div className="max-w-[150px] truncate text-[12px] text-ink-muted" title={supplier.regions.join("、")}>
          {supplier.regions.length > 0 ? supplier.regions.join("、") : "—"}
        </div>
      ),
    },
    {
      key: "history",
      header: "历史报价 / 成交",
      width: "min-w-[110px]",
      render: (supplier) => (
        <div className="text-[12px] text-ink-muted">
          <span className="tabular-nums text-ink">{supplier.quoteCount}</span> 次报价
          <span className="mx-1 text-ink-faint">·</span>
          <span className="tabular-nums text-ink">{supplier.dealCount}</span> 次成交
          {supplier.rating !== null ? (
            <div className="mt-0.5 text-[11px] text-ink-faint">评分 {supplier.rating.toFixed(1)}</div>
          ) : null}
        </div>
      ),
    },
    {
      key: "score",
      header: "匹配分",
      width: "min-w-[100px]",
      render: (supplier) => <ScoreBar score={supplier.matchScore} />,
    },
    {
      key: "reasons",
      header: "匹配理由",
      width: "min-w-[190px]",
      render: (supplier) => (
        <ChipList items={supplier.reasons} empty="暂无匹配依据" tone="blue" max={2} />
      ),
    },
    {
      key: "missing",
      header: "缺失能力",
      width: "min-w-[170px]",
      render: (supplier) => (
        <ChipList items={supplier.missing} empty="无" tone="danger" max={2} />
      ),
    },
    {
      key: "credential",
      header: "资质状态",
      align: "center",
      width: "min-w-[100px]",
      render: (supplier) =>
        supplier.credentialExpired ? (
          <span className="inline-flex h-6 items-center gap-1 rounded-md bg-status-danger/10 px-2 text-[12px] font-medium leading-none text-status-danger">
            <span className="h-1.5 w-1.5 rounded-full bg-status-danger" />
            资质过期
          </span>
        ) : (
          <span className="inline-flex h-6 items-center gap-1 rounded-md bg-status-ok/10 px-2 text-[12px] font-medium leading-none text-status-ok">
            <span className="h-1.5 w-1.5 rounded-full bg-status-ok" />
            有效
          </span>
        ),
    },
  ];

  return (
    <>
      <section className="card mb-4 flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {opportunity ? <StatusTag kind="stage" value={opportunity.stage} /> : null}
            <span className="text-[13px] font-medium text-ink">匹配规则：品类匹配 + 地区覆盖</span>
          </div>
          <p className="mt-1.5 max-w-3xl text-[12px] leading-5 text-ink-muted">
            品类一致 +30，覆盖采购地区 +25，历史合作 +20，资质有效 +15，评分 ≥ 4.0 +10；
            黑名单供应商不进入候选，资质过期单独标记且暂不可标记已发送询价。
          </p>
        </div>
        <div className="shrink-0 text-right text-[12px] leading-5 text-ink-muted">
          采购品类 <span className="text-ink">{opportunity?.categoryName ?? "—"}</span>
          <br />
          项目地区 <span className="text-ink">{opportunity?.regionName ?? "—"}</span>
        </div>
      </section>

      <SupplierAiRecommendPanel
        opportunityId={id}
        selectedIds={selected}
        onSelect={inquiryEditable ? handleAiSelect : undefined}
      />

      <InquiryChecklistPanel opportunityId={id} />

      {error ? (
        <div className="card">
          <ErrorState
            title="候选供应商加载失败"
            description={error}
            action={
              <>
                <Button variant="secondary" onClick={() => setReloadToken((token) => token + 1)}>
                  重试
                </Button>
                <Link href={`/opportunities/${id}`} className={buttonClass({ variant: "ghost" })}>
                  返回商机详情
                </Link>
              </>
            }
          />
        </div>
      ) : !loading && candidates.length === 0 ? (
        <div className="card">
          <EmptyState
            title="没有可用的候选供应商"
            description="当前商机的品类或地区没有匹配到可用供应商。可返回商机详情核对品类，或在正式版中维护供应商库后重新匹配。"
            action={
              <>
                <Button variant="secondary" onClick={() => setReloadToken((token) => token + 1)}>
                  重新匹配
                </Button>
                <Link href={`/opportunities/${id}`} className={buttonClass({ variant: "secondary" })}>
                  返回商机详情
                </Link>
              </>
            }
          />
        </div>
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={candidates}
            rowKey={(supplier) => supplier.supplierId}
            loading={loading}
            loadingRows={5}
            rowClassName={(supplier) =>
              selected.has(supplier.supplierId) ? "bg-brand-soft/40" : undefined
            }
            empty={
              <EmptyState
                title="没有可用的候选供应商"
                description="可放宽匹配条件后重新匹配。"
                action={
                  <Button variant="secondary" onClick={() => setReloadToken((token) => token + 1)}>
                    重新匹配
                  </Button>
                }
              />
            }
          />

          <section className="card mt-4 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            <div className="min-w-0 text-[12px] leading-5 text-ink-muted">
              已选 <span className="text-[13px] font-medium text-ink">{selected.size}</span> 家
              <span className="mx-1.5 text-ink-faint">·</span>
              可询价候选 <span className="text-ink">{selectable.length}</span> 家
              <span className="mx-1.5 text-ink-faint">·</span>
              黑名单供应商已排除
              <div className="mt-0.5 text-[11px] text-ink-faint">
                {inquiryEditable
                  ? "点击「已发送询价」后进入「询价与报价」，收到 ≥ 3 家有效报价即可进入报价推荐。"
                  : "当前阶段已完成询价，匹配结果仅供查看，不能重复标记。"}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="secondary"
                onClick={() => setReloadToken((token) => token + 1)}
                disabled={loading || sending}
              >
                重新匹配
              </Button>
              {!inquiryEditable ? (
                <Link
                  href={nextStep.href}
                  className={buttonClass({ variant: "secondary" })}
                >
                  去{nextStep.label}
                </Link>
              ) : selected.size === 0 ? (
                <Tooltip content="请至少选择 1 家供应商">
                  <Button disabled>已发送询价（0）</Button>
                </Tooltip>
              ) : (
                <Button onClick={handleSendInquiry} disabled={loading || sending}>
                  {sending ? "标记中…" : `已发送询价（${selected.size}）`}
                </Button>
              )}
            </div>
          </section>
        </>
      )}
      {credentialSupplier ? (
        <SupplierCredentialDialog
          supplierId={credentialSupplier.supplierId}
          supplierName={credentialSupplier.name}
          onClose={() => setCredentialSupplier(null)}
        />
      ) : null}
    </>
  );
}
