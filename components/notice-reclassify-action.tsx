"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { useToast } from "@/components/toast";
import { classifyNotice } from "@/lib/actions/notice-classify";

const LABEL: Record<string, string> = {
  SIMPLE: "简单",
  COMPLEX: "复杂",
  UNKNOWN: "未知",
};

/** 手动重新触发 AI 分类（标讯详情 / 数据补充后使用）。 */
export function NoticeReclassifyAction({ noticeId }: { noticeId: string }) {
  const router = useRouter();
  const { show } = useToast();
  const [loading, setLoading] = useState(false);

  const handleClassify = useCallback(async () => {
    if (loading) return;
    setLoading(true);
    try {
      const user = readDemoUser();
      const result = await classifyNotice({
        noticeId,
        actorId: user?.id,
      });
      if (result.ok) {
        show(
          `AI 分类：${LABEL[result.data.classification] ?? result.data.classification} · ${result.data.reason}`,
        );
        router.refresh();
      } else {
        show(result.error, "error");
      }
    } catch {
      show("AI 分类失败，请稍后重试", "error");
    } finally {
      setLoading(false);
    }
  }, [loading, noticeId, router, show]);

  return (
    <Button size="sm" variant="secondary" onClick={handleClassify} disabled={loading}>
      {loading ? "AI 分类中…" : "重新 AI 分类"}
    </Button>
  );
}
