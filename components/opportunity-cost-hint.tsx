"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/button";
import { canViewCostModule, readDemoUser } from "@/components/demo-user";
import { useToast } from "@/components/toast";
import { useDemoUser } from "@/components/use-demo-user";
import { SubmitApprovalConfirmDialog } from "@/components/submit-approval-confirm-dialog";
import { SupplierPhotoGapDialog } from "@/components/supplier-photo-gap-dialog";
import { submitCostForApproval } from "@/lib/actions/cost";

/** 定商之后的提示。业务员看不到核实入口，采用后在这里直接送审。 */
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
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [missingSuppliers, setMissingSuppliers] = useState<Array<{ id: string; name: string }>>([]);

  const submit = async () => {
    setSubmitting(true);
    try {
      const result = await submitCostForApproval({
        opportunityId: id,
        actorId: readDemoUser()?.id,
      });
      if (!result.ok) {
        if (result.code === "MISSING_SUPPLIER_PHOTOS" && result.missingSuppliers?.length) {
          setMissingSuppliers(result.missingSuppliers);
          return;
        }
        show(result.error, "error");
        return;
      }
      setMissingSuppliers([]);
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
          ? "已进入核实，等待投标负责人审批。通过后进入投递，可生成投递。"
          : "组合已采用，当前是定商。提交后进入核实，由投标负责人核价；投标负责人可到定商页或询价页继续调整。"}
      </span>
      {canSee ? (
        <Link href={`/opportunities/${id}/cost`} className="link">
          核实
        </Link>
      ) : null}
      {waiting ? null : (
        <Button size="sm" onClick={() => setConfirmOpen(true)} disabled={submitting}>
          {submitting ? "提交中…" : "提交审批"}
        </Button>
      )}
      <SubmitApprovalConfirmDialog
        open={confirmOpen}
        submitting={submitting}
        onClose={() => {
          if (!submitting) setConfirmOpen(false);
        }}
        onConfirm={() => {
          setConfirmOpen(false);
          void submit();
        }}
      />
      {missingSuppliers.length > 0 ? (
        <SupplierPhotoGapDialog
          suppliers={missingSuppliers}
          onClose={() => {
            if (submitting) return;
            setMissingSuppliers([]);
          }}
          onSaved={submit}
        />
      ) : null}
    </div>
  );
}
