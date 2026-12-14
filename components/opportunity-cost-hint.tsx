"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/button";
import { canViewCostModule, readDemoUser } from "@/components/demo-user";
import { useToast } from "@/components/toast";
import { useDemoUser } from "@/components/use-demo-user";
import { submitCostForApproval } from "@/lib/actions/cost";

/** 定商之后的提示。业务员看不到推荐与成本入口，采用后在这里直接送审。 */
export function OpportunityCostHint({
  id,
  stage,
}: {
  id: string;
  stage: string;
}) {
  const router = useRouter();
  const { show } = useToast();
  const user = useDemoUser();
  const canSee = user ? canViewCostModule(user.role) : false;
  const waiting = stage === "VERIFIED";
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    setSubmitting(true);
    try {
      const result = await submitCostForApproval({
        opportunityId: id,
        actorId: readDemoUser()?.id,
      });
      if (!result.ok) {
        show(result.error, "error");
        return;
      }
      show("已提交投标负责人审批");
      router.refresh();
    } catch {
      show("提交核价审批失败，请稍后重试", "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-brand/25 bg-brand-soft/60 px-4 py-2.5 text-[13px] leading-5 text-ink">
      <span className="text-brand">提示</span>
      <span className="text-ink-muted">
        {waiting
          ? "已提交投标负责人审批，通过后阶段推进为「已定价」，可生成报价文件。"
          : canSee
            ? "已选定供应商，等待业务员提交核价："
            : "已选定供应商。提交后由投标负责人审批，业务员不进入推荐与成本。"}
      </span>
      {canSee ? (
        <Link href={`/opportunities/${id}/cost`} className="link">
          推荐与成本
        </Link>
      ) : waiting ? null : (
        <Button size="sm" onClick={() => void submit()} disabled={submitting}>
          {submitting ? "提交中…" : "提交审批"}
        </Button>
      )}
    </div>
  );
}
