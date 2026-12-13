"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button, buttonClass } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";
import { createCaseFromNotice } from "@/lib/actions/notice";

export function NoticeCaseAction({
  noticeId,
  classification,
  opportunityId,
  noticeStatus,
  stage,
}: {
  noticeId: string;
  classification?: string | null;
  opportunityId?: string;
  noticeStatus?: string;
  stage?: string;
}) {
  const router = useRouter();
  const { show } = useToast();
  const [pending, startTransition] = useTransition();

  if (stage === "ABANDONED" || stage === "FAILED") {
    return (
      <Tooltip content="该标讯已作废，不能立项">
        <Button disabled>已作废</Button>
      </Tooltip>
    );
  }

  if (opportunityId) {
    return (
      <Link href={`/opportunities/${opportunityId}`} className={buttonClass()}>
        查看商机
      </Link>
    );
  }

  if (noticeStatus === "PROJECT_PENDING") {
    return (
      <Tooltip content="已提交投标负责人审批，审批通过后自动创建项目">
        <Button disabled>审批中</Button>
      </Tooltip>
    );
  }

  if (noticeStatus === "IGNORED" || classification === "UNKNOWN") {
    return (
      <Tooltip content="AI 分类未知，立项前需人工确认是否参与">
        <Button disabled>立项</Button>
      </Tooltip>
    );
  }

  return (
    <Button
      disabled={pending}
      onClick={() => {
        startTransition(async () => {
          const result = await createCaseFromNotice({
            noticeId,
            actorId: readDemoUser()?.id,
          });
          if (!result.ok) {
            show(result.error, "error");
            return;
          }
          if (result.data.status === "PENDING") {
            show("已提交投标负责人审批");
            router.refresh();
            return;
          }
          show(`已立项 ${result.data.caseNo ?? ""}`);
          if (result.data.opportunityId) {
            router.push(`/opportunities/${result.data.opportunityId}`);
          }
        });
      }}
    >
      {pending
        ? "处理中…"
        : noticeStatus === "PROJECT_REJECTED"
          ? "重新立项"
          : "立项"}
    </Button>
  );
}
