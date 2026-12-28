"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/button";
import { canViewCostModule } from "@/components/demo-user";
import { useOpportunityWorkflow } from "@/components/opportunity-stage";
import { useDemoUser } from "@/components/use-demo-user";
import {
  currentWorkflowStep,
  isModuleUnlocked,
  moduleFromPath,
  moduleLabel,
  moduleLockHint,
  stageLabel,
} from "@/lib/flow";

/**
 * 未到达的模块统一拦截：直接输入 URL 也不能提前打开。
 * 阶段和有效报价数来自 OpportunityStageProvider，路径切换后会重新拉取。
 */
export function OpportunityModuleGuard({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const workflow = useOpportunityWorkflow();
  const user = useDemoUser();
  const module = moduleFromPath(id, pathname);

  if (!module || module === "overview") return <>{children}</>;

  if (workflow.checking || (module === "cost" && !user)) {
    return (
      <section className="card px-5 py-6">
        <div className="h-4 w-40 animate-pulse rounded bg-line" />
        <div className="mt-3 h-3 w-72 max-w-full animate-pulse rounded bg-line" />
        <div className="mt-6 h-24 animate-pulse rounded-lg bg-surface" />
      </section>
    );
  }

  if (
    module === "cost" &&
    user &&
    !canViewCostModule(user.role)
  ) {
    const selectionUnlocked = isModuleUnlocked("selection", workflow);
    return (
      <section className="card px-6 py-12 text-center">
        <h2 className="text-[16px] font-semibold text-ink">核实仅投标负责人或部门负责人可见</h2>
        <p className="mx-auto mt-2 max-w-lg text-[13px] leading-6 text-ink-muted">
          询价完成后请到定商页查看推荐并选择供应商组合，提交后由投标负责人或部门负责人核实。
        </p>
        <div className="mt-5">
          <Link
            href={
              selectionUnlocked
                ? `/opportunities/${id}/selection`
                : `/opportunities/${id}/quotes`
            }
            className={buttonClass()}
          >
            {selectionUnlocked ? "去定商" : "去询价"}
          </Link>
        </div>
      </section>
    );
  }

  if (isModuleUnlocked(module, workflow)) return <>{children}</>;

  const current = currentWorkflowStep(id, workflow);
  const canSeeSelection = isModuleUnlocked("selection", workflow);
  const step =
    current.module === "cost" && user && !canViewCostModule(user.role)
      ? canSeeSelection
        ? {
            module: "selection" as const,
            label: "定商",
            href: `/opportunities/${id}/selection`,
          }
        : { module: "quotes" as const, label: "询价", href: `/opportunities/${id}/quotes` }
      : current;
  const hint = moduleLockHint(module, workflow);

  return (
    <section className="card px-6 py-12 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface text-ink-faint">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect
            x="5"
            y="10.5"
            width="14"
            height="9.5"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M8.5 10.5V8a3.5 3.5 0 1 1 7 0v2.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <circle cx="12" cy="15.2" r="1.2" fill="currentColor" />
        </svg>
      </span>
      <h2 className="mt-4 text-[16px] font-semibold text-ink">
        「{moduleLabel(module)}」暂未开放
      </h2>
      <p className="mx-auto mt-2 max-w-lg text-[13px] leading-6 text-ink-muted">
        当前阶段为「{stageLabel(workflow.stage)}」。{hint}
      </p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        {step.href !== `/opportunities/${id}` ? (
          <Link href={step.href} className={buttonClass()}>
            去{step.label}
          </Link>
        ) : null}
        <Link
          href={`/opportunities/${id}`}
          className={buttonClass({ variant: "secondary" })}
        >
          返回立项
        </Link>
      </div>
    </section>
  );
}
