"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/button";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";
import { transition } from "@/lib/actions/opportunity";

const TERMINAL_STAGES = ["WON", "LOST", "ABANDONED", "FAILED"];

export function OpportunityVoidAction({
  opportunityId,
  stage,
}: {
  opportunityId: string;
  stage: string;
}) {
  const router = useRouter();
  const { show } = useToast();
  const [pending, setPending] = useState(false);

  if (TERMINAL_STAGES.includes(stage)) {
    return (
      <Tooltip content="项目已结束，不能重复作废">
        <Button variant="secondary" disabled>
          作废
        </Button>
      </Tooltip>
    );
  }

  const handleVoid = async () => {
    const reason = window.prompt("请填写作废原因（必填）");
    if (reason === null) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      show("作废原因不能为空", "error");
      return;
    }
    if (!window.confirm(`确认作废该项目？\n原因：${trimmed}`)) return;

    setPending(true);
    try {
      const result = await transition({
        opportunityId,
        to: "ABANDONED",
        reason: trimmed,
      });
      if (result.ok) {
        show("项目已作废");
        router.push("/opportunities");
        router.refresh();
      } else {
        show(result.error, "error");
      }
    } catch {
      show("作废失败，请稍后重试", "error");
    } finally {
      setPending(false);
    }
  };

  return (
    <Button variant="secondary" onClick={handleVoid} disabled={pending}>
      {pending ? "作废中…" : "作废"}
    </Button>
  );
}
