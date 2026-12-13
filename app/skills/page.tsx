"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { buttonClass } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { readDemoUser, type DemoUser } from "@/components/demo-user";
import { PageHeader } from "@/components/page-header";
import { listSkillOverview } from "@/lib/actions/skill";
import type { SkillOverviewItem } from "@/lib/skills";

export default function SkillsPage() {
  const [user, setUser] = useState<DemoUser | null | undefined>(undefined);
  const [items, setItems] = useState<SkillOverviewItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setUser(readDemoUser());
  }, []);

  const allowed = Boolean(
    user && ["MANAGER", "ADMIN"].includes(user.role),
  );

  useEffect(() => {
    if (!user || !allowed) return;
    let alive = true;
    setLoading(true);
    setError(null);

    listSkillOverview({ actorId: user.id })
      .then((result) => {
        if (!alive) return;
        if (result.ok) setItems(result.data);
        else setError(result.error);
      })
      .catch(() => {
        if (alive) setError("技能概览加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [allowed, user]);

  if (user === undefined) {
    return (
      <>
        <PageHeader title="技能规则管理" subtitle="正在加载…" />
        <div className="card h-48 animate-pulse bg-white" />
      </>
    );
  }

  if (!allowed) {
    return (
      <>
        <PageHeader title="技能规则管理" subtitle="仅负责人/管理员可访问" />
        <div className="card">
          <EmptyState
            title="没有访问权限"
            description="技能包管理会影响后续任务，仅负责人或管理员可以维护。请使用 manager 账号登录。"
            action={
              <Link href="/login" className={buttonClass()}>
                去登录
              </Link>
            }
          />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="技能规则管理"
        subtitle="按业务环节管理 Skill ZIP、版本、解析记录与当前启用版本"
      />

      <section className="card mb-4 px-5 py-4">
        <div className="text-[13px] leading-6 text-ink-muted">
          每个 Skill 类型独立存储 ZIP 和解析记录。上传后可以查看解析出的名称、版本与描述，
          再选择是否设为当前使用；恢复默认只切换回系统内置版本，不会删除已上传的包。
        </div>
      </section>

      {error ? (
        <div className="card mb-4 px-4 py-3 text-[13px] text-status-danger">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="grid gap-3 lg:grid-cols-2">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="card h-40 animate-pulse bg-white" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {(items ?? []).map((item, index) => (
            <Link
              key={item.type}
              href={`/skills/${item.slug}`}
              className="card group flex flex-col justify-between px-5 py-4 transition-colors hover:border-brand/50"
            >
              <div>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand-soft text-[12px] font-semibold text-brand">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[11px] leading-4 text-ink-faint">
                        {item.shortLabel}
                      </div>
                      <h2 className="truncate text-[14px] font-semibold text-ink group-hover:text-brand">
                        {item.label}
                      </h2>
                    </div>
                  </div>
                  <span className="inline-flex items-center rounded bg-surface px-2 py-0.5 text-[11px] text-ink-muted">
                    {item.packageCount} 个版本
                  </span>
                </div>
                <p className="mt-3 text-[12px] leading-5 text-ink-muted">
                  {item.description}
                </p>
              </div>

              <div className="mt-4 flex flex-wrap items-end justify-between gap-2 border-t border-line pt-3">
                <div className="min-w-0 text-[12px] leading-5">
                  <div className="text-ink-faint">当前使用</div>
                  <div className="truncate text-ink">
                    {item.activeName ?? "尚未启用"}
                    {item.activeVersion ? (
                      <span className="ml-1 text-ink-muted">v{item.activeVersion}</span>
                    ) : null}
                  </div>
                </div>
                <span className="text-[12px] font-medium text-brand">
                  管理 Skill →
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
