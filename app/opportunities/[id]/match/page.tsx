"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button, buttonClass } from "@/components/button";
import { InquiryChecklistPanel } from "@/components/inquiry-checklist";
import { createInquiry } from "@/components/quote-data";
import { SupplierCredentialDialog } from "@/components/supplier-credential-dialog";
import { SupplierGroupPick } from "@/components/supplier-group-pick";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";
import { getOpportunity } from "@/lib/actions/opportunity";
import { currentWorkflowStep } from "@/lib/flow";

interface OpportunityBrief {
  stage: string;
}

export default function MatchPage() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params?.id) ? params.id[0] : (params?.id ?? "");
  const router = useRouter();
  const { show } = useToast();

  const [opportunity, setOpportunity] = useState<OpportunityBrief | null>(null);
  const [supplierIds, setSupplierIds] = useState<string[]>([]);
  const [groupAssignments, setGroupAssignments] = useState<
    Array<{ groupId: string; supplierIds: string[] }>
  >([]);
  const [credentialSupplier, setCredentialSupplier] = useState<{
    supplierId: string;
    name: string;
  } | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let alive = true;
    getOpportunity({ id })
      .then((result) => {
        if (!alive || !result.ok) return;
        setOpportunity({ stage: result.data.stage });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id]);

  const inquiryEditable = opportunity ? opportunity.stage === "SHORTLISTED" : false;
  const nextStep = currentWorkflowStep(id, {
    stage: opportunity?.stage ?? "NEW",
  });

  const handleSupplierIds = useCallback((ids: string[]) => {
    setSupplierIds(ids);
  }, []);

  const handleGroupAssignments = useCallback(
    (groups: Array<{ groupId: string; supplierIds: string[] }>) => {
      setGroupAssignments(groups);
    },
    [],
  );

  const handleSendInquiry = async () => {
    if (!inquiryEditable) {
      show("当前阶段不能重复标记已发送询价", "error");
      return;
    }
    if (supplierIds.length === 0) {
      show("请至少点选 1 个物料组", "error");
      return;
    }

    setSending(true);
    try {
      const result = await createInquiry({
        opportunityId: id,
        supplierIds,
        groups: groupAssignments,
      });
      if (result.ok) {
        const count = result.data.inquiryCount ?? result.data.inquiryIds?.length ?? supplierIds.length;
        show(`已标记 ${count} 家供应商为「已发送询价」`);
        router.push(`/opportunities/${id}/quotes`);
        router.refresh();
      } else {
        show(result.error, "error");
      }
    } catch {
      show("询价发送失败，请稍后重试", "error");
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <SupplierGroupPick
        opportunityId={id}
        inquiryEditable={inquiryEditable}
        onSupplierIdsChange={handleSupplierIds}
        onGroupAssignmentsChange={handleGroupAssignments}
        onOpenSupplier={setCredentialSupplier}
      />

      <InquiryChecklistPanel opportunityId={id} />

      <section className="card mt-4 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
        <div className="min-w-0 text-[12px] leading-5 text-ink-muted">
          已点选 <span className="text-[13px] font-medium text-ink">{supplierIds.length}</span> 家供应商
          <div className="mt-0.5 text-[11px] text-ink-faint">
            {inquiryEditable
              ? "每个物料组可以多选供应商，也可以从库里搜索添加。同一家出现在多组时只记一次。"
              : "当前阶段已完成询价，推荐结果仅供查看，不能再改选择。"}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!inquiryEditable ? (
            <Link href={nextStep.href} className={buttonClass({ variant: "secondary" })}>
              去{nextStep.label}
            </Link>
          ) : supplierIds.length === 0 ? (
            <Tooltip content="请至少选择 1 家供应商">
              <Button disabled>去填写报价</Button>
            </Tooltip>
          ) : (
            <Button onClick={handleSendInquiry} disabled={sending}>
              {sending ? "处理中…" : "去填写报价"}
            </Button>
          )}
        </div>
      </section>

      {credentialSupplier ? (
        <SupplierCredentialDialog
          supplierId={credentialSupplier.supplierId}
          supplierName={credentialSupplier.name}
          onClose={() => setCredentialSupplier(null)}
        />
      ) : null}
    </>
  );
}
