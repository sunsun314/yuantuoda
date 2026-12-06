"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/components/cn";
import { useOpportunityWorkflow } from "@/components/opportunity-stage";
import { OPPORTUNITY_MODULES, isModuleUnlocked } from "@/lib/flow";

export function OpportunityTabs({ id }: { id: string }) {
  const pathname = usePathname();
  const workflow = useOpportunityWorkflow();
  const base = `/opportunities/${id}`;

  const tabs = OPPORTUNITY_MODULES.filter((tab) =>
    isModuleUnlocked(tab.module, workflow),
  );
  const hasActiveTab = tabs.some(
    (tab) => pathname === `${base}${tab.segment}`,
  );

  return (
    <div className="border-b border-line">
      <nav className="-mb-px flex items-center gap-1" aria-label="商机模块">
        {tabs.map((tab) => {
          const href = `${base}${tab.segment}`;
          const active =
            pathname === href ||
            (!hasActiveTab && tab.module === "overview");

          return (
            <Link
              key={tab.module}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex h-10 items-center border-b-2 px-3 text-[14px] transition-colors",
                active
                  ? "border-brand font-medium text-brand"
                  : "border-transparent text-ink-muted hover:border-line hover:text-ink",
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
