"use client";

import { Button } from "@/components/button";
import { ErrorState } from "@/components/error-state";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="card">
      <ErrorState
        title="页面加载失败"
        description="服务暂时不可用，请稍后重试。若问题持续，可运行 npm run demo:reset 恢复演示数据。"
        action={<Button onClick={reset}>重试</Button>}
      />
      {error.digest ? (
        <p className="pb-6 text-center text-[11px] text-ink-faint">错误编号：{error.digest}</p>
      ) : null}
    </div>
  );
}
