"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, buttonClass } from "@/components/button";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Money } from "@/components/money";
import { GroupQuotePlans } from "@/components/group-quote-plans";
import { canViewCostModule, readDemoUser } from "@/components/demo-user";
import { useDemoUser } from "@/components/use-demo-user";
import { QuoteEntryDialog } from "@/components/quote-entry-dialog";
import {
  fetchSupplierOptions,
  listQuotes,
  toQuoteSummary,
  type SupplierOption,
} from "@/components/quote-data";
import { isEffectiveQuote, type QuoteSummary } from "@/components/quote-types";
import type { MaterialTable } from "@/lib/types";
import { StatusTag } from "@/components/status-tag";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";
import { useOpportunityWorkflow } from "@/components/opportunity-stage";
import { getOpportunity } from "@/lib/actions/opportunity";
import { startQuoteRecommendation } from "@/lib/actions/quote";
import { isModuleUnlocked, moduleLockHint } from "@/lib/flow";

/** 定商门禁：有效报价 ≥ 1 家 */
const MIN_EFFECTIVE_QUOTES = 1;

function moneyText(value: number): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    maximumFractionDigits: 0,
  }).format(value);
}

function quoteLabel(quote: QuoteSummary): string {
  return quote.supplierName;
}

export default function QuotesPage() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params?.id) ? params.id[0] : (params?.id ?? "");
  const router = useRouter();
  const { show } = useToast();
  const user = useDemoUser();

  const [quotes, setQuotes] = useState<QuoteSummary[] | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [materialTable, setMaterialTable] = useState<MaterialTable | null>(null);
  const [quoteColumns, setQuoteColumns] = useState<string[]>([]);
  const [requirements, setRequirements] = useState<
    Array<{
      lineNo: number;
      name: string;
      spec: string;
      unit: string;
      qty: number;
      remark?: string;
    }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [dialog, setDialog] = useState<{
    open: boolean;
    initial: QuoteSummary | null;
  }>({ open: false, initial: null });
  const [entering, setEntering] = useState(false);
  const [inquiryGroups, setInquiryGroups] = useState<
    Array<{ groupId: string; groupName: string; supplierIds: string[] }>
  >([]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);

    const quotesTask = listQuotes({ opportunityId: id });
    const opportunityTask = getOpportunity({ id }).catch(() => null);

    Promise.all([quotesTask, opportunityTask])
      .then(([quotesResult, opportunityResult]) => {
        if (!alive) return;

        if (quotesResult.ok) {
          setQuotes(
            quotesResult.data
              .map(toQuoteSummary)
              .sort((a, b) => {
                const aDraft = a.status === "DRAFT" ? 1 : 0;
                const bDraft = b.status === "DRAFT" ? 1 : 0;
                if (aDraft !== bDraft) return aDraft - bDraft;
                return a.quotedTotal - b.quotedTotal;
              }),
          );
        } else {
          setQuotes(null);
          setError(quotesResult.error);
        }

        if (opportunityResult && opportunityResult.ok) {
          setStage(opportunityResult.data.stage);
          setInquiryGroups(opportunityResult.data.inquiryGroups ?? []);
          setMaterialTable(opportunityResult.data.materialTable ?? null);
          setQuoteColumns(opportunityResult.data.quoteColumns ?? []);
          setRequirements(
            opportunityResult.data.requirements.map((item) => ({
              lineNo: item.lineNo,
              name: item.name,
              spec: item.spec,
              unit: item.unit,
              qty: item.qty,
              remark: item.remark ?? undefined,
            })),
          );
        }
      })
      .catch(() => {
        if (alive) {
          setQuotes(null);
          setError("报价加载失败，请稍后重试");
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [id, reloadToken]);

  useEffect(() => {
    let alive = true;
    fetchSupplierOptions().then((result) => {
      if (alive && result.ok) setSuppliers(result.data);
    });
    return () => {
      alive = false;
    };
  }, []);

  const rows = useMemo(() => quotes ?? [], [quotes]);
  const validCount = rows.filter((quote) => isEffectiveQuote(quote.status)).length;
  const selectedQuote = rows.find((quote) => quote.isSelected) ?? null;
  const effectiveRows = rows.filter((quote) => isEffectiveQuote(quote.status));
  const lowestCost =
    effectiveRows.length > 0
      ? Math.min(...effectiveRows.map((quote) => quote.quotedTotal))
      : null;
  const quotedSupplierIds = new Set(rows.map((quote) => quote.supplierId));
  const unquotedSuppliers = suppliers.filter(
    (supplier) => !quotedSupplierIds.has(supplier.id),
  );
  const enoughQuotes = validCount >= MIN_EFFECTIVE_QUOTES;
  const isBidLead = user?.role === "BID_LEAD" || user?.role === "ADMIN";
  const leadAdjustable =
    isBidLead && (stage === "SUPPLIER_SELECTED" || stage === "VERIFIED");
  const quoteEditable =
    stage === null ||
    stage === "SOURCING" ||
    stage === "QUOTED" ||
    leadAdjustable;
  const costUnlocked = isModuleUnlocked("cost", {
    stage: stage ?? "SOURCING",
    validQuoteCount: validCount,
  });
  const groupsPriced =
    inquiryGroups.length === 0 ||
    inquiryGroups.every((group) =>
      rows.some(
        (quote) =>
          isEffectiveQuote(quote.status) &&
          quote.items.some((item) => item.groupId === group.groupId && item.amount > 0),
      ),
    );
  const canEnterCost =
    groupsPriced &&
    enoughQuotes &&
    (costUnlocked || stage === "SOURCING");

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);
  const workflow = useOpportunityWorkflow();
  const seenStage = useRef<string | null>(null);
  useEffect(() => {
    if (!workflow.stage) return;
    if (seenStage.current === null) {
      seenStage.current = workflow.stage;
      return;
    }
    if (seenStage.current === workflow.stage) return;
    seenStage.current = workflow.stage;
    reload();
  }, [reload, workflow.stage]);

  const openCreateDialog = useCallback(() => {
    setDialog({ open: true, initial: null });
  }, []);

  const handleSupplierCreated = useCallback((supplier: SupplierOption) => {
    setSuppliers((current) =>
      current.some((item) => item.id === supplier.id) ? current : [...current, supplier],
    );
  }, []);

  const openEditDialog = useCallback((quote: QuoteSummary) => {
    setDialog({ open: true, initial: quote });
  }, []);

  const closeDialog = useCallback(() => {
    setDialog({ open: false, initial: null });
  }, []);

  const handleQuoteSaved = useCallback(() => {
    closeDialog();
    reload();
    router.refresh();
  }, [closeDialog, reload, router]);

  const handleEnterCost = useCallback(async () => {
    setEntering(true);
    try {
      const user = readDemoUser();
      const result = await startQuoteRecommendation({
        opportunityId: id,
        actorId: user?.id,
      });
      if (result.ok) {
        if (canViewCostModule(readDemoUser()?.role)) {
          router.push(`/opportunities/${id}/cost`);
        } else {
          show("报价已汇总。请采用组合进入定商，再提交审批。");
          reload();
        }
      } else {
        show(result.error, "error");
      }
    } catch {
      show("进入报价推荐失败，请稍后重试", "error");
    } finally {
      setEntering(false);
    }
  }, [id, reload, router, show]);

  const columns: DataTableColumn<QuoteSummary>[] = [
    {
      key: "supplier",
      header: "供应商",
      width: "min-w-[150px]",
      render: (quote) => (
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-ink" title={quote.supplierName}>
            {quote.supplierName}
          </div>
          {quote.isSelected ? (
            <div className="mt-0.5 text-[11px] font-medium text-status-ok">已中选</div>
          ) : null}
        </div>
      ),
    },
    {
      key: "costs",
      header: "报价价格",
      width: "min-w-[190px]",
      render: (quote) => {
        if (quote.status === "DRAFT") {
          return <span className="text-[12px] text-ink-faint">待录入</span>;
        }
        const items = quote.items;
        const factory = items.length
          ? items.reduce(
              (sum, item) =>
                sum +
                (item.qty || 0) *
                  (item.taxFactoryPrice ?? item.basePrice ?? 0),
              0,
            )
          : quote.goodsCost;
        const freight = items.length
          ? items.reduce(
              (sum, item) =>
                sum +
                (item.qty || 0) *
                  (item.taxFreightFee ?? item.comprehensiveFee ?? 0),
              0,
            )
          : quote.freightCost;
        const arrival = items.length
          ? items.reduce(
              (sum, item) =>
                sum +
                (item.qty || 0) *
                  (item.taxArrivalPrice ?? item.unitPrice ?? 0),
              0,
            )
          : quote.finalCost;
        const includedValues = items.map((item) => item.taxIncluded);
        const taxIncludedText =
          includedValues.length === 0 || includedValues.every((value) => value == null)
            ? quote.taxIncluded === null || quote.taxIncluded === undefined
              ? "—"
              : quote.taxIncluded
                ? "是"
                : "否"
            : includedValues.every((value) => value === true)
              ? "是"
              : includedValues.every((value) => value === false)
                ? "否"
                : "混合";
        return (
          <div className="space-y-0.5 text-[11px] leading-4 text-ink-muted">
            <div className="flex justify-between gap-2">
              <span>含税出厂</span>
              <Money value={Math.round(factory * 100) / 100} className="text-[11px] text-ink" />
            </div>
            <div className="flex justify-between gap-2">
              <span>含税运杂费</span>
              <Money value={Math.round(freight * 100) / 100} className="text-[11px] text-ink" />
            </div>
            <div className="flex justify-between gap-2">
              <span>含税到站</span>
              <Money value={Math.round(arrival * 100) / 100} className="text-[11px] text-ink" />
            </div>
            <div className="flex justify-between gap-2">
              <span>是否含税</span>
              <span className="text-ink">{taxIncludedText}</span>
            </div>
          </div>
        );
      },
    },
    {
      key: "quotedTotal",
      header: "报价总额",
      align: "right",
      width: "min-w-[130px]",
      className: "bg-surface/40",
      render: (quote) => {
        if (quote.status === "DRAFT") {
          return <span className="text-[12px] text-ink-faint">待录入</span>;
        }
        const isLowest = lowestCost !== null && quote.quotedTotal === lowestCost;
        return (
          <span className="inline-flex flex-col items-end gap-0.5">
            <span className="inline-flex items-center justify-end gap-1.5">
              <Money
                value={quote.quotedTotal}
                className={
                  isLowest
                    ? "text-[13px] font-semibold text-status-ok"
                    : "text-[13px] font-semibold text-ink"
                }
              />
              {isLowest ? (
                <span className="rounded bg-status-ok/10 px-1 py-0.5 text-[11px] leading-4 text-status-ok">
                  最低
                </span>
              ) : null}
            </span>
            {Math.abs(quote.quotedTotal - quote.finalCost) > 0.005 ? (
              <span className="text-[10px] text-ink-faint">
                成本 ¥{quote.finalCost.toLocaleString("zh-CN")}
              </span>
            ) : null}
          </span>
        );
      },
    },
    {
      key: "status",
      header: "状态",
      width: "min-w-[80px]",
      render: (quote) => <StatusTag kind="quote" value={quote.isSelected ? "SELECTED" : quote.status} />,
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      width: "min-w-[80px]",
      render: (quote) => (
        <span className="inline-flex items-center justify-end gap-2">
          {quote.isSelected ? (
            <span className="text-[11px] font-medium text-status-ok">已选定</span>
          ) : null}
          <Button size="sm" variant="secondary" onClick={() => openEditDialog(quote)}>
            {quote.status === "DRAFT" ? "录入" : "编辑"}
          </Button>
        </span>
      ),
    },
  ];

  return (
    <>
      <section className="card mb-4 flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {stage ? <StatusTag kind="stage" value={stage} /> : null}
            <span className="text-[13px] font-medium text-ink">
              有效报价 {validCount} 家
              <span className="mx-1 text-ink-faint">/</span>
              <span className="text-[12px] font-normal text-ink-muted">
                至少 {MIN_EFFECTIVE_QUOTES} 家可定商
              </span>
            </span>
            {enoughQuotes ? (
              <span className="inline-flex h-6 items-center gap-1 rounded-md bg-status-ok/10 px-2 text-[12px] font-medium leading-none text-status-ok">
                <span className="h-1.5 w-1.5 rounded-full bg-status-ok" />
                可采用组合
              </span>
            ) : (
              <span className="inline-flex h-6 items-center gap-1 rounded-md bg-status-warn/10 px-2 text-[12px] font-medium leading-none text-status-warn">
                <span className="h-1.5 w-1.5 rounded-full bg-status-warn" />
                还差 {Math.max(MIN_EFFECTIVE_QUOTES - validCount, 0)} 家有效报价
              </span>
            )}
          </div>
          <p className="mt-1.5 max-w-3xl text-[12px] leading-5 text-ink-muted">
            {inquiryGroups.length > 0
              ? stage === "SUPPLIER_SELECTED"
                ? leadAdjustable
                  ? "当前阶段投标负责人可调整报价明细或录入新报价，返回核实页重新选择组合并审批。"
                  : "组合已采用。点页面上方的「提交审批」进入核实。"
                : stage === "VERIFIED"
                  ? leadAdjustable
                    ? "已提交审批；投标负责人可调整报价明细或录入新报价，返回核实页重新选择组合后自审自批。"
                    : "已提交审批，等待投标负责人核实。"
                  : "先按物料组录入各家单价。采用组合后进入定商，再点页面上方的「提交审批」进入核实。"
              : "比价口径：按含税到站汇总报价排序，低价高亮；有效报价指已收到且已完成归一化的报价。"}
          </p>
          {selectedQuote ? (
            <p className="mt-1 text-[12px] leading-5 text-status-ok">
              已选定 {selectedQuote.supplierName} ·{" "}
              {moneyText(selectedQuote.finalCost)}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button variant="secondary" size="sm" onClick={reload} disabled={loading}>
            刷新
          </Button>
          {leadAdjustable ? (
            <Link
              href={`/opportunities/${id}/cost`}
              className={buttonClass({ variant: "secondary", size: "sm" })}
            >
              返回核实调整组合
            </Link>
          ) : null}
          {quoteEditable ? (
            <>
              <Button variant="secondary" size="sm" onClick={openCreateDialog}>
                录入报价
              </Button>
            </>
          ) : null}
          {inquiryGroups.length === 0 && canEnterCost && canViewCostModule(user?.role) ? (
            <Button onClick={handleEnterCost} disabled={entering || loading}>
              {entering ? "进入中…" : "选定供应商"}
            </Button>
          ) : inquiryGroups.length === 0 ? (
            <Tooltip
              content={
                !groupsPriced
                  ? "请先为每个物料组至少录入一家单价"
                  : !enoughQuotes
                    ? "请至少录入 1 家有效报价"
                  : moduleLockHint("cost", {
                      stage: stage ?? "SOURCING",
                      validQuoteCount: validCount,
                    })
              }
            >
              <span className="inline-flex">
                <Button disabled>选定供应商</Button>
              </span>
            </Tooltip>
          ) : null}
        </div>
      </section>

      {error ? (
        <div className="card">
          <ErrorState
            title="报价加载失败"
            description={error}
            action={
              <>
                <Button variant="secondary" onClick={reload}>
                  重试
                </Button>
                <Link href={`/opportunities/${id}`} className={buttonClass({ variant: "ghost" })}>
                  返回立项
                </Link>
              </>
            }
          />
        </div>
      ) : !loading && rows.length === 0 ? (
        <div className="card">
          <EmptyState
            title="还没有报价，先标记已发送询价"
            description="在供应商匹配页选中候选供应商并点击「去填写报价」。录入单价后，到报价推荐页选择供应商组合。"
            action={
              <>
                <Link href={`/opportunities/${id}/match`} className={buttonClass()}>
                  去匹配供应商
                </Link>
                <Button variant="secondary" onClick={reload}>
                  刷新
                </Button>
              </>
            }
          />
        </div>
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(quote) => quote.id}
          loading={loading}
          loadingRows={3}
          rowClassName={(quote) => (quote.isSelected ? "bg-brand-soft/50" : undefined)}
          empty={
            <EmptyState
              title="还没有报价，先标记已发送询价"
              description="在供应商匹配页点击「去填写报价」后，报价会以落地成本口径汇总到这里。"
              action={
                <Link href={`/opportunities/${id}/match`} className={buttonClass()}>
                  去匹配供应商
                </Link>
              }
            />
          }
        />
      )}

      {!loading && !error && inquiryGroups.length > 0 && groupsPriced && (stage === "SOURCING" || stage === "QUOTED" || stage === "SUPPLIER_SELECTED") ? (
        <div className="mt-4">
          <GroupQuotePlans
            key={`${id}-${reloadToken}`}
            opportunityId={id}
            approvalReady={stage === "SUPPLIER_SELECTED"}
            onApplied={() => {
              reload();
              router.refresh();
            }}
          />
        </div>
      ) : null}

      {!loading && !error && inquiryGroups.length > 0 && stage === "SUPPLIER_SELECTED" ? (
        <p className="mt-3 text-[12px] leading-5 text-status-ok">
          已进入定商。确认这套组合后，点页面上方的「提交审批」进入核实。
        </p>
      ) : null}

      {!loading && !error && inquiryGroups.length > 0 && stage === "VERIFIED" ? (
        <p className="mt-3 text-[12px] leading-5 text-status-ok">
          已进入核实，等待投标负责人审批。通过后进入投递，可生成报价文件。
        </p>
      ) : null}

      {!loading && !error && rows.length > 0 && (stage === "SOURCING" || stage === "QUOTED" || stage === null) ? (
        <p className="mt-3 text-[12px] leading-5 text-ink-muted">
          {inquiryGroups.length > 0
            ? "录完每个物料组的单价后，在本页采用组合进入定商，再点页面上方的「提交审批」进入核实。"
            : "选定供应商后进入定商。提交审批后进入核实。"}
        </p>
      ) : null}

      {dialog.open ? (
        <QuoteEntryDialog
          mode={dialog.initial ? "edit" : "create"}
          opportunityId={id}
          initial={dialog.initial}
          suppliers={dialog.initial ? suppliers : unquotedSuppliers}
          requirements={requirements}
          materialTable={materialTable}
          quoteColumns={quoteColumns}
          onClose={closeDialog}
          onSaved={handleQuoteSaved}
          onSupplierCreated={handleSupplierCreated}
        />
      ) : null}
    </>
  );
}
