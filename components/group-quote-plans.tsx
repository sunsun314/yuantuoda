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

export function GroupQuotePlans({
  opportunityId,
  onApplied,
  mode = "adopt",
  approvalReady = false,
  initialPicks,
  onAdvance,
  onBack,
}: {
  opportunityId: string;
  onApplied: () => void;
  /** lead：投标负责人按当前报价直接改选组合，进入审批后可自审自批。 */
  mode?: "adopt" | "lead";
  /** 已经定商，页面上方有「提交审批」。 */
  approvalReady?: boolean;
  initialPicks?: Record<string, string>;
  onAdvance?: (picks: Record<string, string>) => Promise<void>;
  onBack?: () => void;
}) {
  const { show } = useToast();
  const user = useDemoUser();
  const isLead = mode === "lead";
  const canAdopt = mode === "adopt" && user ? user.role !== "BID_LEAD" : false;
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
      if (isLead) {
        // 投标负责人调整报价后直接读取当前报价选项，不再调用 AI 重新推荐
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
  }, [isLead, opportunityId]);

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

  const applyPicks = async (nextPicks: Record<string, string>) => {
    if (!data) return;
    setApplying(true);
    try {
      const result = await applyGroupQuotePlan({
        opportunityId,
        actorId: readDemoUser()?.id,
        submitForApproval: false,
        picks: data.groups.map((group) => ({
          groupId: group.groupId,
          quoteId: nextPicks[group.groupId] ?? "",
        })),
      });
      if (!result.ok) {
        show(result.error, "error");
        return;
      }
      show("已进入定商。请再提交审批，进入核实。");
      onApplied();
    } catch {
      show("采用供应商组合失败，请稍后重试", "error");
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

  return (
    <section className="space-y-4">
      <div className="card px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[14px] font-semibold text-ink">
                {isLead ? "报价组合确认" : "供应商组合推荐"}
              </h2>
              {isLead ? (
                <span className="rounded-md bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">
                  当前报价
                </span>
              ) : (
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
              )}
            </div>
            <p className="mt-1 max-w-3xl text-[12px] leading-5 text-ink-muted">{data.summary}</p>
            <p className="mt-1 max-w-3xl text-[12px] leading-5 text-ink-muted">
              {isLead
                ? "按当前报价明细直接选择每一组的供应商，不再调用 AI 重新推荐。保存组合后进入待审批，投标负责人确认后可直接审批通过。"
                : canAdopt
                  ? "采用后进入定商，不会立刻送审。确认组合后，再点页面上方的「提交审批」进入核实。"
                  : approvalReady
                    ? "组合已采用。点页面上方的「提交审批」进入核实。"
                    : "由业务员采用组合。采用后点页面上方的「提交审批」进入核实。"}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {isLead ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void load()}
                  disabled={loading || applying}
                >
                  刷新报价
                </Button>
                <Link
                  href={`/opportunities/${opportunityId}/quotes`}
                  className={buttonClass({ variant: "secondary", size: "sm" })}
                >
                  编辑 / 新增报价
                </Link>
                {onBack ? (
                  <Button variant="ghost" size="sm" onClick={onBack} disabled={applying}>
                    返回审批
                  </Button>
                ) : null}
              </>
            ) : (
              <>
                <Button variant="secondary" size="sm" onClick={() => void regenerate()} disabled={loading || applying}>
                  重新推荐
                </Button>
                <Link
                  href={`/opportunities/${opportunityId}/quotes`}
                  className={buttonClass({ variant: "secondary", size: "sm" })}
                >
                  返回报价
                </Link>
              </>
            )}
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
                {canAdopt ? (
                  <Button size="sm" disabled={applying} onClick={() => void applyPicks(
                    Object.fromEntries(plan.picks.map((pick) => [pick.groupId, pick.quoteId])),
                  )}>
                    {applying ? "采用中…" : "采用组合"}
                  </Button>
                ) : null}
              </div>
            </article>
          );
          })}
        </div>
      ) : null}

      <div className="card px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-[13px] font-medium text-ink">
              {isLead ? "选择每一组供应商" : "自己组织组合"}
            </h3>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              {isLead
                ? "每一组都可以选择当前已录入单价的供应商（含新增报价的供应商）。"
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
                disabled={applying}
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
          {mode === "lead" ? (
            <Button
              disabled={!ready || applying}
              onClick={() => {
                if (!onAdvance) return;
                setApplying(true);
                void onAdvance(picks)
                  .catch(() => show("进入待审批失败，请稍后重试", "error"))
                  .finally(() => setApplying(false));
              }}
            >
              {applying ? "保存中…" : "保存组合并进入审批"}
            </Button>
          ) : canAdopt ? (
            <Button disabled={!ready || applying} onClick={() => void applyPicks(picks)}>
              {applying ? "采用中…" : "确认组合"}
            </Button>
          ) : (
            <p className="text-[12px] text-ink-muted">
              {approvalReady
                ? "请点页面上方的「提交审批」进入核实。"
                : "由业务员采用组合后再提交审批。"}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
