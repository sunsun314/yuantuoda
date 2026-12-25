"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { useToast } from "@/components/toast";
import { transition } from "@/lib/actions/opportunity";

export function NoticeVoidAction({
  noticeId,
  appearance = "button",
  onVoided,
  redirectTo = "/notices",
}: {
  noticeId: string;
  appearance?: "button" | "link";
  onVoided?: () => void;
  /** 作废后返回的列表地址，默认 /notices */
  redirectTo?: string;
}) {
  const router = useRouter();
  const { show } = useToast();
  const [pending, setPending] = useState(false);

  const handleVoid = async () => {
    const reason = window.prompt("请填写作废原因（必填）");
    if (reason === null) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      show("作废原因不能为空", "error");
      return;
    }
    if (!window.confirm(`确认作废该标讯？\n原因：${trimmed}`)) return;

    setPending(true);
    try {
      const result = await transition({
        opportunityId: noticeId,
        to: "ABANDONED",
        reason: trimmed,
        actorId: readDemoUser()?.id,
      });
      if (!result.ok) {
        show(result.error, "error");
        return;
      }
      show("标讯已作废");
      if (onVoided) {
        onVoided();
        return;
      }
      router.push(redirectTo);
      router.refresh();
    } catch {
      show("作废失败，请稍后重试", "error");
    } finally {
      setPending(false);
    }
  };

  if (appearance === "link") {
    return (
      <button
        type="button"
        className="text-[12px] text-status-danger hover:underline disabled:cursor-not-allowed disabled:text-ink-faint disabled:no-underline"
        onClick={handleVoid}
        disabled={pending}
      >
        {pending ? "作废中…" : "作废"}
      </button>
    );
  }

  return (
    <Button variant="secondary" onClick={handleVoid} disabled={pending}>
      {pending ? "作废中…" : "作废"}
    </Button>
  );
}
