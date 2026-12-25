"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, buttonClass } from "@/components/button";
import { canViewCostModule } from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { GroupQuotePlans } from "@/components/group-quote-plans";
import { Money } from "@/components/money";
import { QuoteRecommendation } from "@/components/quote-recommendation";
import { StatusTag } from "@/components/status-tag";
import { useToast } from "@/components/toast";
import { useDemoUser } from "@/components/use-demo-user";
import { fetchQuoteRecommendations } from "@/components/quote-data";
import type { QuoteRecommendationItem } from "@/components/quote-types";
import { getOpportunity } from "@/lib/actions/opportunity";
import { selectQuote } from "@/lib/actions/quote";
import { generateQuoteAdvice, getQuoteAdvice } from "@/lib/actions/quote-advice";
import { isModuleUnlocked } from "@/lib/flow";
import type { QuoteAdvice } from "@/lib/types";

interface SelectionBrief {
  stage: string;
  validQuoteCount: number;
  quoteCount: number;
  bidPrice: number | null;
  groupedInquiry: boolean;
  groupSelections: Array<{ groupId: string; quoteId: string }>;
  selectedQuote: {
    id: string;
    supplierName: string;
    finalCost: number;
    quotedTotal: number;
  } | null;
}

function SkeletonBlock() {
  return (
    <div className="space-y-3">
      <div className="h-4 w-40 animate-pulse rounded bg-line" />
      <div className="h-3 w-80 max-w-full animate-pulse rounded bg-line" />
      <div className="h-24 animate-pulse rounded-card bg-surface" />
    </div>
  );
}

export default function SelectionPage() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params?.id) ? params.id[0] : (params?.id ?? "");
  const router = useRouter();
  const { show } = useToast();
  const user = useDemoUser();

  const [opportunity, setOpportunity] = useState<SelectionBrief | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [recommendations, setRecommendations] = useState<QuoteRecommendationItem[]>([]);
  const [recommendationLoading, setRecommendationLoading] = useState(false);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [adoptingId, setAdoptingId] = useState<string | null>(null);
  const [advice, setAdvice] = useState<QuoteAdvice | null>(null);
  const [adviceLoading, setAdviceLoading] = useState(false);
  const [adviceError, setAdviceError] = useState<string | null>(null);
  const adviceRequested = useRef(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    getOpportunity({ id })
      .then((result) => {
        if (!alive) return;
        if (!result.ok) {
          setOpportunity(null);
          setError(result.error);
          return;
        }
        const detail = result.data;
        setOpportunity({
          stage: detail.stage,
          validQuoteCount: detail.validQuoteCount,
          quoteCount: detail.quoteCount,
          bidPrice: detail.bidPrice ?? null,
          groupedInquiry: (detail.inquiryGroups?.length ?? 0) > 0,
          groupSelections: (detail.groupSelections ?? []).map((item) => ({
            groupId: item.groupId,
            quoteId: item.quoteId,
          })),
          selectedQuote: detail.selectedQuote
            ? {
                id: detail.selectedQuote.id,
                supplierName: detail.selectedQuote.supplierName,
                finalCost: detail.selectedQuote.finalCost,
                quotedTotal: detail.selectedQuote.quotedTotal,
              }
            : null,
        });
      })
      .catch(() => {
        if (alive) {
          setOpportunity(null);
          setError("定商信息加载失败，请稍后重试");
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, reloadToken]);

  const grouped = opportunity?.groupedInquiry ?? false;
  const selectedQuoteId = opportunity?.selectedQuote?.id ?? null;

  useEffect(() => {
    if (!opportunity || grouped || selectedQuoteId) {
      setRecommendations([]);
      setRecommendationLoading(false);
      setRecommendationError(null);
      return;
    }
    let alive = true;
    setRecommendationLoading(true);
    setRecommendationError(null);
    fetchQuoteRecommendations({ opportunityId: id })
      .then((result) => {
        if (!alive) return;
        if (result.ok) setRecommendations(result.data);
        else setRecommendationError(result.error);
      })
      .catch(() => {
        if (alive) setRecommendationError("报价推荐加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setRecommendationLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [grouped, id, reloadToken, selectedQuoteId, opportunity]);

  useEffect(() => {
    let alive = true;
    if (!opportunity || grouped || selectedQuoteId) {
      adviceRequested.current = false;
      setAdvice(null);
      setAdviceError(null);
      setAdviceLoading(false);
      return;
    }
    adviceRequested.current = false;
    setAdvice(null);
    setAdviceError(null);
    setAdviceLoading(true);
    getQuoteAdvice({ opportunityId: id })
      .then((result) => {
        if (!alive) return;
        if (result.ok) setAdvice(result.data);
        else setAdviceError(result.error);
      })
      .catch(() => {
        if (alive) setAdviceError("报价建议加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setAdviceLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [grouped, id, reloadToken, selectedQuoteId, opportunity]);

  const runAdvice = useCallback(
    async (force = false) => {
      if (adviceRequested.current && !force) return;
      adviceRequested.current = true;
      setAdviceLoading(true);
      setAdviceError(null);
      try {
        const result = await generateQuoteAdvice({
          opportunityId: id,
          actorId: user?.id,
        });
        if (result.ok) setAdvice(result.data);
        else setAdviceError(result.error);
      } catch {
        setAdviceError("报价建议生成失败，请稍后重试");
      } finally {
        setAdviceLoading(false);
      }
    },
    [id, user?.id],
  );

  useEffect(() => {
    if (loading || !opportunity || grouped || selectedQuoteId) return;
    if (recommendationLoading || recommendationError) return;
    if (recommendations.length === 0) return;
    if (advice || adviceLoading) return;
    void runAdvice();
  }, [
    advice,
    adviceLoading,
    grouped,
    loading,
    opportunity,
    recommendationError,
    recommendationLoading,
    recommendations.length,
    runAdvice,
    selectedQuoteId,
  ]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const handleAdopt = useCallback(
    async (quoteId: string) => {
      setAdoptingId(quoteId);
      try {
        const result = await selectQuote({ opportunityId: id, quoteId });
        if (result.ok) {
          show("已定商，请提交审批进入核实");
          reload();
          router.refresh();
        } else {
          show(result.error, "error");
        }
      } catch {
        show("采用报价失败，请稍后重试", "error");
      } finally {
        setAdoptingId(null);
      }
    },
    [id, reload, router, show],
  );

  const isLead = user?.role === "BID_LEAD" || user?.role === "ADMIN";
  const stage = opportunity?.stage ?? "QUOTED";
  const canEditQuote =
    stage === "QUOTED" ||
    (isLead && (stage === "SUPPLIER_SELECTED" || stage === "VERIFIED"));
  const canViewCost = canViewCostModule(user?.role);
  const costUnlocked = isModuleUnlocked("cost", { stage });

  const description = useMemo(() => {
    if (!opportunity) return "";
    if (opportunity.groupedInquiry) {
      if (stage === "QUOTED") {
        return "查看供应商组合推荐，或按物料组自行组织组合；采用后进入定商，再提交审批进入核实。";
      }
      if (stage === "SUPPLIER_SELECTED") {
        return isLead
          ? "组合已采用，当前是定商；投标负责人可继续调整组合或到询价页修改报价，确认后提交审批进入核实。"
          : "组合已采用，当前是定商；可继续调整组合，确认后提交审批进入核实。";
      }
      if (stage === "VERIFIED") {
        return isLead
          ? "已提交审批；投标负责人可调整组合或到询价页修改报价，保存后同步更新待审批核价。"
          : "已提交审批，等待投标负责人核实；组合仅供查看。";
      }
      return "已定商，供应商组合仅供查看。";
    }
    if (opportunity.selectedQuote) {
      return stage === "VERIFIED"
        ? isLead
          ? "已选定供应商报价并提交审批；投标负责人可到询价页调整报价明细。"
          : "已选定供应商报价，等待投标负责人核实。"
        : "已选定供应商报价；提交审批后进入核实。";
    }
    return "查看最终报价推荐，采用推荐或自选报价后进入定商。";
  }, [isLead, opportunity, stage]);

  if (loading && !opportunity) {
    return (
      <div className="grid grid-cols-3 gap-4">
        <section className="card col-span-2 px-5 py-4">
          <SkeletonBlock />
        </section>
        <aside className="card px-5 py-4">
          <SkeletonBlock />
        </aside>
      </div>
    );
  }

  if (error || !opportunity) {
    return (
      <div className="card">
        <ErrorState
          title="定商信息加载失败"
          description={error ?? "商机不存在或已被移除"}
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
    );
  }

  return (
    <>
      <section className="card mb-4 flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {stage ? <StatusTag kind="stage" value={stage} /> : null}
            <h2 className="text-[14px] font-semibold text-ink">定商</h2>
            <span className="text-[13px] text-ink-muted">
              有效报价 {opportunity.validQuoteCount} 家 / 共 {opportunity.quoteCount} 条
            </span>
          </div>
          <p className="mt-1.5 max-w-3xl text-[12px] leading-5 text-ink-muted">{description}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={reload} disabled={loading}>
            刷新
          </Button>
          <Link
            href={`/opportunities/${id}/quotes`}
            className={buttonClass({ variant: "secondary", size: "sm" })}
          >
            {canEditQuote ? "编辑 / 新增报价" : "查看报价"}
          </Link>
          {canViewCost && costUnlocked ? (
            <Link
              href={`/opportunities/${id}/cost`}
              className={buttonClass({ size: "sm" })}
            >
              去核实
            </Link>
          ) : null}
        </div>
      </section>

      {opportunity.groupedInquiry ? (
        <GroupQuotePlans
          key={`${id}-${stage}-${reloadToken}`}
          opportunityId={id}
          stage={stage}
          initialPicks={Object.fromEntries(
            opportunity.groupSelections.map((item) => [item.groupId, item.quoteId]),
          )}
          onApplied={() => {
            reload();
            router.refresh();
          }}
        />
      ) : opportunity.selectedQuote ? (
        <section className="card px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-[14px] font-semibold text-ink">已选定供应商报价</h3>
              <p className="mt-1 text-[13px] font-medium text-ink">
                {opportunity.selectedQuote.supplierName}
              </p>
              <p className="mt-1 text-[12px] leading-5 text-ink-muted">
                定商完成。请提交审批进入核实，由投标负责人核价。
              </p>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-ink-faint">落地成本</div>
              <Money
                value={opportunity.selectedQuote.finalCost}
                className="text-[16px] font-semibold text-ink"
              />
              {opportunity.bidPrice !== null &&
              Math.abs(opportunity.bidPrice - opportunity.selectedQuote.finalCost) > 0.005 ? (
                <div className="mt-0.5 text-[11px] text-ink-faint">
                  投标价 ¥{opportunity.bidPrice.toLocaleString("zh-CN")}
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : stage === "QUOTED" || stage === "SUPPLIER_SELECTED" ? (
        <QuoteRecommendation
          items={recommendations}
          loading={recommendationLoading}
          error={recommendationError}
          opportunityId={id}
          adoptingId={adoptingId}
          onAdopt={handleAdopt}
          advice={advice}
          adviceLoading={adviceLoading}
          adviceError={adviceError}
          onRefreshAdvice={() => void runAdvice(true)}
        />
      ) : (
        <div className="card">
          <EmptyState
            title="还没有选定供应商报价"
            description="请先到询价页录入有效报价，再回到定商页选择供应商。"
            action={
              <Link href={`/opportunities/${id}/quotes`} className={buttonClass()}>
                去询价
              </Link>
            }
          />
        </div>
      )}
    </>
  );
}
