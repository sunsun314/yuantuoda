"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { useToast } from "@/components/toast";
import { useDemoUser } from "@/components/use-demo-user";
import { restoreVoidedNotice } from "@/lib/actions/notice";

/**
 * 恢复已作废标讯：投标负责人、部门负责人或管理员可见可操作；
 * 服务端 restoreVoidedNotice 仍会再次校验角色。
 */
export function NoticeRestoreAction({
  noticeId,
  title,
  appearance = "button",
  onRestored,
}: {
  noticeId: string;
  title?: string;
  appearance?: "button" | "link";
  onRestored?: () => void;
}) {
  const router = useRouter();
  const { show } = useToast();
  const user = useDemoUser();
  const [pending, setPending] = useState(false);

  const canRestore =
    user?.role === "BID_LEAD" ||
    user?.role === "MANAGER" ||
    user?.role === "ADMIN";
  if (!canRestore) return null;

  const handleRestore = async () => {
    const message = title
      ? `确认将该标讯恢复为未作废状态？\n标讯：${title}\n恢复后将回到作废前的阶段，并重新出现在正常标讯中。`
      : "确认将该标讯恢复为未作废状态？\n恢复后将回到作废前的阶段，并重新出现在正常标讯中。";
    if (!window.confirm(message)) return;

    setPending(true);
    try {
      const result = await restoreVoidedNotice({
        noticeId,
        actorId: readDemoUser()?.id,
      });
      if (!result.ok) {
        show(result.error, "error");
        return;
      }
      show("标讯已恢复为未作废");
      if (onRestored) {
        onRestored();
      } else {
        router.refresh();
      }
    } catch {
      show("恢复失败，请稍后重试", "error");
    } finally {
      setPending(false);
    }
  };

  if (appearance === "link") {
    return (
      <button
        type="button"
        className="text-[12px] text-status-ok hover:underline disabled:cursor-not-allowed disabled:text-ink-faint disabled:no-underline"
        onClick={handleRestore}
        disabled={pending}
      >
        {pending ? "恢复中…" : "恢复"}
      </button>
    );
  }

  return (
    <Button variant="secondary" onClick={handleRestore} disabled={pending}>
      {pending ? "恢复中…" : "恢复标讯"}
    </Button>
  );
}
