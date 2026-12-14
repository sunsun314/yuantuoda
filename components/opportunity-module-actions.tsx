"use client";

import Link from "next/link";
import { buttonClass } from "@/components/button";
import { canViewCostModule } from "@/components/demo-user";
import { useOpportunityWorkflow } from "@/components/opportunity-stage";
import { useDemoUser } from "@/components/use-demo-user";
import {
  OPPORTUNITY_MODULES,
  currentWorkflowStep,
  isModuleUnlocked,
} from "@/lib/flow";

/** 顶部模块入口：只展示已开放的步骤，当前步骤用主按钮突出。 */
export function OpportunityModuleActions({ id }: { id: string }) {
  const workflow = useOpportunityWorkflow();
  const user = useDemoUser();
  if (workflow.checking) return null;

  const current = currentWorkflowStep(id, workflow);
  const unlocked = OPPORTUNITY_MODULES.filter(
    (item) =>
      item.module !== "overview" &&
      item.module !== "original" &&
      isModuleUnlocked(item.module, workflow) &&
      (item.module !== "cost" || canViewCostModule(user?.role)),
  );

  return (
    <>
      {unlocked.map((item) => (
        <Link
          key={item.module}
          href={`/opportunities/${id}${item.segment}`}
          className={buttonClass({
            variant: item.module === current.module ? "primary" : "secondary",
          })}
        >
          {item.label}
        </Link>
      ))}
    </>
  );
}
