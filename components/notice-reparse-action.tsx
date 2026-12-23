"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { useToast } from "@/components/toast";
import {
  getNoticeReparseStatus,
  requestNoticeReparse,
} from "@/lib/actions/notice-reparse";

const POLL_INTERVAL_MS = 1500;
const MAX_POLLS = 30;

/** 手动重新解析标讯附件，完成后自动刷新页面。 */
export function NoticeReparseAction({ noticeId }: { noticeId: string }) {
  const router = useRouter();
  const { show } = useToast();
  const [busy, setBusy] = useState(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const waitForJob = useCallback(
    async (jobId: string) => {
      for (let attempt = 0; attempt < MAX_POLLS; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
        if (!aliveRef.current) return;
        const result = await getNoticeReparseStatus({ noticeId, jobId }).catch(
          () => null,
        );
        if (!result?.ok) continue;
        if (result.data.status === "SUCCESS") {
          show("AI 重新解析完成");
          router.refresh();
          return;
        }
        if (result.data.status === "FAILED" || result.data.status === "SKIPPED") {
          show(
            `重新解析未完成：${result.data.error ?? result.data.status}`,
            "error",
          );
          router.refresh();
          return;
        }
      }
      if (aliveRef.current) {
        show("解析任务已提交，AI Worker 完成后请刷新页面查看结果");
        router.refresh();
      }
    },
    [noticeId, router, show],
  );

  const handleReparse = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const user = readDemoUser();
      const result = await requestNoticeReparse({
        noticeId,
        actorId: user?.id,
      });
      if (!result.ok) {
        show(result.error, "error");
        return;
      }
      show(
        result.data.reused
          ? "已有解析任务进行中，等待 AI Worker 完成"
          : "已提交重新解析任务，等待 AI Worker 处理",
      );
      await waitForJob(result.data.jobId);
    } catch {
      show("提交重新解析任务失败，请稍后重试", "error");
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  }, [busy, noticeId, router, show, waitForJob]);

  return (
    <Button size="sm" variant="secondary" onClick={handleReparse} disabled={busy}>
      {busy ? "解析中…" : "重新解析"}
    </Button>
  );
}
