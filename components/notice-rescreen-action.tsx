"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { useToast } from "@/components/toast";
import { screenNotice } from "@/lib/actions/notice-screening";

/** 手动重新触发 AI 筛选（标讯详情 / 数据补充后使用）。 */
export function NoticeRescreenAction({ noticeId }: { noticeId: string }) {
  const router = useRouter();
  const { show } = useToast();
  const [loading, setLoading] = useState(false);

  const handleScreen = useCallback(async () => {
    if (loading) return;
    setLoading(true);
    try {
      const user = readDemoUser();
      const result = await screenNotice({
        noticeId,
        actorId: user?.id,
      });
      if (result.ok) {
        show(
          `AI 筛选：${
            result.data.status === "PASSED"
              ? "通过"
              : result.data.status === "FAILED"
                ? "未通过"
                : "未识别"
          } · ${result.data.reason}`,
        );
        router.refresh();
      } else {
        show(result.error, "error");
      }
    } catch {
      show("AI 筛选失败，请稍后重试", "error");
    } finally {
      setLoading(false);
    }
  }, [loading, noticeId, router, show]);

  return (
    <Button size="sm" variant="secondary" onClick={handleScreen} disabled={loading}>
      {loading ? "AI 筛选中…" : "重新 AI 筛选"}
    </Button>
  );
}
