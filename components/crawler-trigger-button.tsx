"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { useToast } from "@/components/toast";
import { triggerCrawlerRun } from "@/lib/actions/crawl-runs";

/** 手动触发一次采集，用于爬虫管理概览与详情页。 */
export function CrawlerTriggerButton({
  source,
  sourceName,
  running = false,
  frameworkOnly = false,
  variant = "primary",
  size = "md",
}: {
  source: string;
  sourceName: string;
  running?: boolean;
  frameworkOnly?: boolean;
  variant?: "primary" | "secondary";
  size?: "sm" | "md";
}) {
  const router = useRouter();
  const { show } = useToast();
  const [triggering, setTriggering] = useState(false);

  const handleTrigger = useCallback(async () => {
    const user = readDemoUser();
    setTriggering(true);
    try {
      const result = await triggerCrawlerRun({
        actorId: user?.id,
        source,
      });
      if (result.ok) {
        show(`已触发 ${sourceName} 采集，稍后刷新查看运行记录`);
        window.setTimeout(() => router.refresh(), 3500);
      } else {
        show(result.error, "error");
      }
    } catch {
      show("触发采集失败，请稍后重试", "error");
    } finally {
      setTriggering(false);
    }
  }, [router, show, source, sourceName]);

  return (
    <Button
      size={size}
      variant={variant}
      onClick={handleTrigger}
      disabled={triggering || running}
      title={frameworkOnly ? "框架阶段：只检查连通性并记录运行日志" : undefined}
    >
      {running
        ? "运行中…"
        : triggering
          ? "触发中…"
          : frameworkOnly
            ? "测试框架"
            : "立即采集"}
    </Button>
  );
}
