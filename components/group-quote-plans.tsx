"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Button, buttonClass } from "@/components/button";
import { cn } from "@/components/cn";
import { readDemoUser } from "@/components/demo-user";
import { useDemoUser } from "@/components/use-demo-user";
import { Money } from "@/components/money";
import { useToast } from "@/components/toast";
import {
  generateGroupQuotePlans,
  getGroupQuoteOptions,
  getGroupQuotePlans,
} from "@/lib/actions/group-quote-plan";
import { applyGroupQuotePlan } from "@/lib/actions/quote";
import type { GroupQuotePlanSet } from "@/lib/group-quote-plan";

function planKey(picks: Array<{ groupId: string; quoteId: string }>): string {
  return [...picks]
    .sort((a, b) => a.groupId.localeCompare(b.groupId))
    .map((pick) => `${pick.groupId}:${pick.quoteId}`)
    .join("|");
}

/**
 * 定商页的供应商组合区域。
 * - QUOTED / SUPPLIER_SELECTED：展示推荐组合，任何用户都可采用或按组调整；
 * - VERIFIED：投标负责人可继续调整组合，保存后同步更新待审批核价，
 *   其他角色只读查看；
 * - 后续阶段：只读查看已采用组合。
 */
export function GroupQuotePlans({
  opportunityId,
  stage,
  initialPicks,
  onApplied,
}: {
  opportunityId: string;
  stage: string;
  initialPicks?: Record<string, string>;
  onApplied?: () => void;
}) {
  const { show } = useToast();
  const user = useDemoUser();
  const isLead = user?.role === "BID_LEAD" || user?.role === "ADMIN";
  const updatingApproval = stage === "VERIFIED" && isLead;
  const preApprovalEditable = stage === "QUOTED" || stage === "SUPPLIER_SELECTED";
  const readOnly = !preApprovalEditable && !updatingApproval;
  const optionsOnly = updatingApproval || readOnly;
  const canAdopt = preApprovalEditable;
  const canEditQuotes =
    stage === "QUOTED" ||
    (isLead && (stage === "SUPPLIER_SELECTED" || stage === "VERIFIED"));

  const initialPicksRef = useRef(initialPicks);
  initialPicksRef.current = initialPicks;
  const [data, setData] = useState<GroupQuotePlanSet | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [applying, setApplying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let next: GroupQuotePlanSet | null = null;
      if (optionsOnly) {
        // 已提交审批或已完成后只读取当前报价选项，不再调用 AI 重新推荐
        const options = await getGroupQuoteOptions({ opportunityId });
        if (!options.ok) {
          setError(options.error);
          return;
        }
        next = options.data;
      } else {
        const cached = await getGroupQuotePlans({ opportunityId });
        if (!cached.ok) {
          setError(cached.error);
          return;
        }
        next = cached.data;
        if (!next || next.plans.length === 0) {
          const generated = await generateGroupQuotePlans({
            opportunityId,
            actorId: readDemoUser()?.id,
          });
          if (!generated.ok) {
            setError(generated.error);
            return;
          }
          next = generated.data;
        }
      }
      setData(next);
      setPicks((current) => {
        if (Object.keys(current).length > 0) return current;
        const seeded = initialPicksRef.current;
        if (seeded && Object.values(seeded).some(Boolean)) return seeded;
        const first = next?.plans[0];
        if (!first) return current;
        return Object.fromEntries(first.picks.map((pick) => [pick.groupId, pick.quoteId]));
      });
    } catch {
      setError("供应商组合加载失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  }, [opportunityId, optionsOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const currentKey = useMemo(
    () =>
      planKey(
        Object.entries(picks).map(([groupId, quoteId]) => ({ groupId, quoteId })),
      ),
    [picks],
  );
  const activePlan = data?.plans.find((plan) => planKey(plan.picks) === currentKey) ?? null;
  const customTotal = useMemo(() => {
    if (!data) return 0;
    return data.groups.reduce((sum, group) => {
      const option = group.options.find((item) => item.quoteId === picks[group.groupId]);
      return sum + (option?.amount ?? 0);
    }, 0);
  }, [data, picks]);
  const ready =
    Boolean(data) &&
    data!.groups.every((group) =>
      group.options.some((option) => option.quoteId === picks[group.groupId]),
    );

  const savePicks = async (nextPicks: Record<string, string>) => {
    if (!data) return;
    setApplying(true);
    try {
      const result = await applyGroupQuotePlan({
        opportunityId,
        actorId: readDemoUser()?.id,
        submitForApproval: false,
        leadReview: updatingApproval,
        picks: data.groups.map((group) => ({
          groupId: group.groupId,
          quoteId: nextPicks[group.groupId] ?? "",
        })),
      });
      if (!result.ok) {
        show(result.error, "error");
        return;
      }
      if (updatingApproval) {
        show("组合已更新，待审批核价已同步");
      } else if (stage === "QUOTED") {
        show("已进入定商。请再提交审批，进入核实。");
      } else {
        show("供应商组合已保存");
      }
      onApplied?.();
    } catch {
      show("保存供应商组合失败，请稍后重试", "error");
    } finally {
      setApplying(false);
    }
  };

  const regenerate = async () => {
    setLoading(true);
    setError(null);
    try {
      const generated = await generateGroupQuotePlans({
        opportunityId,
        actorId: readDemoUser()?.id,
      });
      if (!generated.ok) {
        setError(generated.error);
        return;
      }
      setData(generated.data);
      const first = generated.data.plans[0];
      setPicks(
        first
          ? Object.fromEntries(first.picks.map((pick) => [pick.groupId, pick.quoteId]))
          : {},
      );
    } catch {
      setError("供应商组合生成失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  };

  if (loading && !data) {
    return (
      <section className="card px-5 py-4">
        <div className="h-4 w-48 animate-pulse rounded bg-line" />
        <div className="mt-3 h-16 animate-pulse rounded bg-surface" />
      </section>
    );
  }

  if (error && !data) {
    return (
      <section className="card px-5 py-6">
        <p className="text-[13px] font-medium text-ink">还不能生成供应商组合</p>
        <p className="mt-1 text-[12px] leading-5 text-ink-muted">{error}</p>
        <div className="mt-4">
          <Link href={`/opportunities/${opportunityId}/quotes`} className={buttonClass()}>
            返回填写报价
          </Link>
        </div>
      </section>
    );
  }

  if (!data) return null;

  const title = updatingApproval
    ? "投标负责人调整报价组合"
    : readOnly
      ? "已采用供应商组合"
      : stage === "SUPPLIER_SELECTED"
        ? "供应商组合确认"
        : "供应商组合推荐";
  const description = updatingApproval
    ? "按当前报价明细直接选择每一组的供应商，保存后同步更新待审批核价；需要改报价可先去询价页编辑。"
    : readOnly
      ? stage === "VERIFIED"
        ? "已提交审批，等待投标负责人核实；组合仅供查看。"
        : "组合已确认，仅供查看。"
      : stage === "SUPPLIER_SELECTED"
        ? "可继续按每个物料组调整供应商；保存后仍处于定商，请提交审批进入核实。"
        : "采用后进入定商，不会立刻送审。确认组合后，请提交审批进入核实。"

  return (
    <section className="space-y-4">
      <div className="card px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[14px] font-semibold text-ink">{title}</h2>
              {updatingApproval ? (
                <span className="rounded-md bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">
                  当前报价
                </span>
              ) : data.plans.length > 0 ? (
                <span
                  className={cn(
                    "rounded-md px-2 py-0.5 text-[11px] font-medium",
                    data.source === "AI"
                      ? "bg-status-ok/10 text-status-ok"
                      : "bg-status-warn/10 text-status-warn",
                  )}
                >
                  {data.source === "AI" ? "AI 推荐" : "规则方案"}
                </span>
              ) : null}
            </div>
            <p className="mt-1 max-w-3xl text-[12px] leading-5 text-ink-muted">{data.summary}</p>
            <p className="mt-1 max-w-3xl text-[12px] leading-5 text-ink-muted">{description}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void load()}
              disabled={loading || applying}
            >
              刷新组合
            </Button>
            {canAdopt ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void regenerate()}
                disabled={loading || applying}
              >
                重新推荐
              </Button>
            ) : null}
            <Link
              href={`/opportunities/${opportunityId}/quotes`}
              className={buttonClass({ variant: "secondary", size: "sm" })}
            >
              {canEditQuotes ? "编辑 / 新增报价" : "查看报价"}
            </Link>
          </div>
        </div>
      </div>

      {data.plans.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-2">
          {data.plans.map((plan, index) => {
          const selected = planKey(plan.picks) === currentKey;
          return (
            <article
              key={plan.id}
              className={cn(
                "card px-5 py-4",
                selected ? "border-brand" : "",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[13px] font-medium text-ink">
                    方案 {index + 1} · {plan.title}
                  </div>
                  <div className="mt-1 text-[12px] leading-5 text-ink-muted">{plan.reason}</div>
                  {plan.risk ? (
                    <div className="mt-1 text-[12px] leading-5 text-status-warn">风险：{plan.risk}</div>
                  ) : null}
                </div>
                <Money value={plan.landedCost} className="shrink-0 text-[15px] font-semibold text-ink" />
              </div>
              <ul className="mt-3 space-y-1 text-[12px] text-ink">
                {plan.picks.map((pick) => {
                  const group = data.groups.find((item) => item.groupId === pick.groupId);
                  return (
                    <li key={pick.groupId} className="flex justify-between gap-3">
                      <span className="text-ink-muted">{group?.groupName ?? pick.groupId}</span>
                      <span className="truncate">{pick.supplierName}</span>
                    </li>
                  );
                })}
              </ul>
              {canAdopt ? (
                <div className="mt-3 flex justify-end gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={applying}
                    onClick={() =>
                      setPicks(
                        Object.fromEntries(plan.picks.map((pick) => [pick.groupId, pick.quoteId])),
                      )
                    }
                  >
                    填入下方
                  </Button>
                  <Button
                    size="sm"
                    disabled={applying}
                    onClick={() =>
                      void savePicks(
                        Object.fromEntries(
                          plan.picks.map((pick) => [pick.groupId, pick.quoteId]),
                        ),
                      )
                    }
                  >
                    {applying
                      ? "保存中…"
                      : stage === "SUPPLIER_SELECTED"
                        ? "保存组合"
                        : "采用组合"}
                  </Button>
                </div>
              ) : null}
            </article>
          );
          })}
        </div>
      ) : null}

      <div className="card px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-[13px] font-medium text-ink">
              {updatingApproval
                ? "选择每一组供应商"
                : readOnly
                  ? "当前采用的组合"
                  : "自己组织组合"}
            </h3>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              {updatingApproval
                ? "每一组都可以选择当前已录入单价的供应商（含新增报价的供应商）。"
                : readOnly
                  ? "以下为已确认的供应商组合。"
                  : activePlan
                    ? `当前与「${activePlan.title}」一致。改某一组后即成为自定义组合。`
                    : "当前是自定义组合。每一组都可以换成已录入单价的供应商。"}
            </p>
          </div>
          <div className="text-right">
            <div className="text-[11px] text-ink-faint">物料金额合计</div>
            <Money value={customTotal} className="text-[15px] font-semibold text-ink" />
          </div>
        </div>
        <div className="mt-3 divide-y divide-line border-y border-line">
          {data.groups.map((group) => (
            <label key={group.groupId} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="text-[13px] font-medium text-ink">{group.groupName}</span>
              <select
                className="select h-9 min-w-[16rem] max-w-full text-[13px]"
                value={picks[group.groupId] ?? ""}
                disabled={readOnly || applying}
                onChange={(event) =>
                  setPicks((current) => ({ ...current, [group.groupId]: event.target.value }))
                }
              >
                <option value="">请选择</option>
                {group.options.map((option) => (
                  <option key={option.quoteId} value={option.quoteId}>
                    {option.supplierName} · ¥{option.amount.toLocaleString("zh-CN")}
                    {option.credentialExpired ? " · 资质过期" : ""}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <div className="mt-3 flex justify-end">
          {updatingApproval ? (
            <Button
              disabled={!ready || applying}
              onClick={() => void savePicks(picks)}
            >
              {applying ? "保存中…" : "保存组合并更新待审批"}
            </Button>
          ) : canAdopt ? (
            <Button disabled={!ready || applying} onClick={() => void savePicks(picks)}>
              {applying
                ? "保存中…"
                : stage === "SUPPLIER_SELECTED"
                  ? "保存组合"
                  : "确认组合"}
            </Button>
          ) : (
            <p className="text-[12px] text-ink-muted">
              {stage === "VERIFIED"
                ? "已提交审批，等待投标负责人核实。"
                : "组合已确认，仅供查看。"}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
