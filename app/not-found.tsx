import Link from "next/link";
import { buttonClass } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";

export default function NotFound() {
  return (
    <>
      <PageHeader title="页面不存在" subtitle="404 · 链接可能已失效" />
      <div className="card">
        <EmptyState
          title="没有找到这个页面"
          description="地址可能输入有误，或者该演示页面尚未开放。可以从标讯列表重新进入。"
          action={
            <>
              <Link href="/" className={buttonClass({ variant: "secondary" })}>
                返回主看板
              </Link>
              <Link href="/notices" className={buttonClass()}>
                查看标讯
              </Link>
            </>
          }
        />
      </div>
    </>
  );
}
