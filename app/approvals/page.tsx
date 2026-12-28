"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ApprovalRawInfoPanel } from "@/components/approval-raw-info";
import { Button, buttonClass } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { canApproveBid, readDemoUser, type DemoUser } from "@/components/demo-user";
import { formatDateHour, formatDateTime } from "@/components/format";
import { Money } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { useToast } from "@/components/toast";
import { approveApproval, listApprovals } from "@/lib/actions/approval";
import type { ApprovalListItem } from "@/lib/types";

function payloadOf(item: ApprovalListItem): Record<string, unknown> {
  return item.payload && typeof item.payload === "object"
    ? (item.payload as Record<string, unknown>)
    : {};
}

export default function ApprovalsPage() {
  const { show } = useToast();
  const [currentUser, setCurrentUser] = useState<DemoUser | null | undefined>(undefined);
  const [items, setItems] = useState<ApprovalListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    setCurrentUser(readDemoUser());
  }, []);

  const allowed = Boolean(currentUser && canApproveBid(currentUser.role));

  useEffect(() => {
    if (!currentUser || !allowed) return;
    let alive = true;
    setLoading(true);
    setError(null);

    listApprovals({
      actorId: currentUser.id,
      type: "FINAL_PRICE",
      status: "PENDING",
      pageSize: 50,
    })
      .then((result) => {
        if (!alive) return;
        if (result.ok) setItems(result.data.items);
        else {
          setItems([]);
          setError(result.error);
        }
      })
      .catch(() => {
        if (alive) setError("审批列表加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [allowed, currentUser, reloadToken]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const handleApprove = async (item: ApprovalListItem) => {
    if (!currentUser) return;
    const confirmed = window.confirm(
      item.type === "PROJECT_CREATE"
        ? `确认通过「${item.title}」的立项审批？通过后会创建投标项目。`
        : `确认通过「${item.title}」的最终核价？通过后会锁定投标价。`,
    );
    if (!confirmed) return;

    setBusyId(item.id);
    try {
      const result = await approveApproval({
        approvalId: item.id,
        actorId: currentUser.id,
      });
      if (result.ok) {
        show(item.type === "PROJECT_CREATE" ? "立项已通过" : "核价已通过");
        reload();
      } else {
        show(result.error, "error");
      }
    } catch {
      show("审批失败，请稍后重试", "error");
    } finally {
      setBusyId(null);
    }
  };

  if (currentUser === undefined) {
    return (
      <div className="card p-6">
        <div className="h-4 w-40 animate-pulse rounded bg-line" />
      </div>
    );
  }

  if (!allowed) {
    return (
      <>
        <PageHeader title="审批中心" subtitle="仅投标负责人或部门负责人可访问" />
        <div className="card">
          <EmptyState
            title="没有访问权限"
            description="最终核价由投标负责人或部门负责人处理，请使用 bidlead 或 manager 账号登录。"
            action={
              <a href="/login" className={buttonClass()}>
                去登录
              </a>
            }
          />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="审批中心"
        subtitle="最终核价审批，由投标负责人或部门负责人操作"
      />

      {error ? (
        <div className="card mb-4 px-4 py-3 text-[14px] text-status-danger">{error}</div>
      ) : null}

      {loading ? (
        <div className="space-y-3">
          {[0, 1].map((index) => (
            <div key={index} className="card h-28 animate-pulse bg-white" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="card">
          <EmptyState
            title="没有待核价的报价"
            description="业务员保存最终确认卡并提交核价后，会出现在这里。"
          />
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const payload = payloadOf(item);
            const cost =
              payload.cost && typeof payload.cost === "object"
                ? (payload.cost as Record<string, unknown>)
                : null;
            return (
              <div key={item.id} className="card px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={
                          item.type === "PROJECT_CREATE"
                            ? "rounded bg-brand-soft px-2 py-0.5 text-[12px] font-medium text-brand"
                            : "rounded bg-status-warn/10 px-2 py-0.5 text-[12px] font-medium text-status-warn"
                        }
                      >
                        {item.type === "PROJECT_CREATE" ? "立项审批" : "最终核价"}
                      </span>
                      <Link
                        href={`/opportunities/${item.opportunityId}/cost`}
                        className="truncate text-[14px] font-medium text-ink hover:text-brand"
                      >
                        {item.title}
                      </Link>
                    </div>
                    <div className="mt-1 text-[13px] text-ink-muted">
                      {item.purchaser ?? "—"} · 提交人 {item.requestedByName ?? "—"} ·{" "}
                      {formatDateTime(item.createdAt)}
                    </div>

                    {item.type === "PROJECT_CREATE" ? (
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-muted">
                        <span>
                          截止{" "}
                          {formatDateHour(
                            typeof payload.bidDeadline === "string"
                              ? payload.bidDeadline
                              : null,
                          )}
                        </span>
                        <span>需求行 {String(payload.requirements ?? 0)} 条</span>
                      </div>
                    ) : cost ? (
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-muted">
                        <span>供应商 {String(payload.supplierName ?? "—")}</span>
                        <span>
                          落地成本 <Money value={Number(cost.landedCost) || 0} className="text-[13px] text-ink" />
                        </span>
                        <span>
                          建议报价 <Money value={Number(cost.suggestedPrice) || 0} className="text-[13px] font-medium text-brand" />
                        </span>
                        <span>
                          毛利率 {Math.round((Number(cost.targetMargin) || 0) * 1000) / 10}%
                        </span>
                        {item.marginAdviceReason ? (
                          <span className="w-full text-[12px] leading-5 text-ink-muted">
                            推荐理由：{item.marginAdviceReason}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {item.type === "FINAL_PRICE" ? (
                      <Link
                        href={`/opportunities/${item.opportunityId}/cost`}
                        className={buttonClass({ size: "sm" })}
                      >
                        去审批
                      </Link>
                    ) : (
                      <Button
                        size="sm"
                        disabled={busyId === item.id}
                        onClick={() => handleApprove(item)}
                      >
                        {busyId === item.id ? "处理中…" : "通过"}
                      </Button>
                    )}
                  </div>
                </div>
                {item.rawInfo ? <ApprovalRawInfoPanel info={item.rawInfo} /> : null}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
