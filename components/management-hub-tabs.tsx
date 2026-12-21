"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/components/cn";

const SECTIONS = [
  {
    href: "/users",
    index: "01",
    shortLabel: "账号与权限",
    title: "用户管理",
    description: "维护账号、角色、启用状态与登录记录。",
    match: (pathname: string) => pathname.startsWith("/users"),
  },
  {
    href: "/crawl-runs",
    index: "02",
    shortLabel: "采集与运行",
    title: "爬虫管理",
    description: "按来源查看采集任务、运行记录与新增标讯。",
    match: (pathname: string) => pathname.startsWith("/crawl-runs"),
  },
  {
    href: "/company-qualifications",
    index: "03",
    shortLabel: "资质与证照",
    title: "公司资质管理",
    description: "维护公司全称、联系方式、地址与公司公章。",
    match: (pathname: string) => pathname.startsWith("/company-qualifications"),
  },
  {
    href: "/quote-templates",
    index: "04",
    shortLabel: "报价文件模板",
    title: "报价文件模板",
    description: "维护固定报价文件 Word 模板，供生成报价文件时选用。",
    match: (pathname: string) => pathname.startsWith("/quote-templates"),
  },
] as const;

export function ManagementHubTabs() {
  const pathname = usePathname();

  return (
    <div className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      {SECTIONS.map((section) => {
        const active = section.match(pathname);
        return (
          <Link
            key={section.href}
            href={section.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "card group flex flex-col justify-between px-4 py-3.5 transition-colors",
              active
                ? "border-brand/50 bg-brand-soft/30"
                : "hover:border-brand/40",
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={cn(
                    "flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[12px] font-semibold",
                    active
                      ? "bg-brand text-white"
                      : "bg-brand-soft text-brand",
                  )}
                >
                  {section.index}
                </span>
                <div className="min-w-0">
                  <div className="text-[11px] leading-4 text-ink-faint">
                    {section.shortLabel}
                  </div>
                  <h2
                    className={cn(
                      "truncate text-[14px] font-semibold",
                      active ? "text-brand" : "text-ink group-hover:text-brand",
                    )}
                  >
                    {section.title}
                  </h2>
                </div>
              </div>
              <span
                className={cn(
                  "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium",
                  active
                    ? "bg-brand/10 text-brand"
                    : "bg-surface text-ink-faint",
                )}
              >
                {active ? "当前" : "进入 →"}
              </span>
            </div>
            <p className="mt-2.5 text-[12px] leading-5 text-ink-muted">
              {section.description}
            </p>
          </Link>
        );
      })}
    </div>
  );
}
