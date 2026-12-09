"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/components/cn";

const SECTIONS = [
  {
    href: "/suppliers",
    index: "01",
    title: "供应商档案",
    description: "维护供应商基础信息、资质、报价与黑名单。",
    match: (pathname: string) => pathname === "/suppliers",
  },
  {
    href: "/suppliers/selection",
    index: "02",
    title: "供应商选择依据",
    description: "预留模块：维护供应商选择的基础信息与知识依据。",
    match: (pathname: string) => pathname.startsWith("/suppliers/selection"),
  },
] as const;

export function SupplierTabs() {
  const pathname = usePathname();

  return (
    <div className="mb-4 grid gap-3 md:grid-cols-2">
      {SECTIONS.map((section) => {
        const active = section.match(pathname);
        return (
          <Link
            key={section.href}
            href={section.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "card group flex items-start justify-between gap-3 px-4 py-3.5 transition-colors",
              active ? "border-brand/50 bg-brand-soft/30" : "hover:border-brand/40",
            )}
          >
            <div className="flex min-w-0 items-start gap-2.5">
              <span
                className={cn(
                  "flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[12px] font-semibold",
                  active ? "bg-brand text-white" : "bg-brand-soft text-brand",
                )}
              >
                {section.index}
              </span>
              <div className="min-w-0">
                <h2
                  className={cn(
                    "truncate text-[14px] font-semibold",
                    active ? "text-brand" : "text-ink group-hover:text-brand",
                  )}
                >
                  {section.title}
                </h2>
                <p className="mt-1 text-[12px] leading-5 text-ink-muted">
                  {section.description}
                </p>
              </div>
            </div>
            <span
              className={cn(
                "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium",
                active ? "bg-brand/10 text-brand" : "bg-surface text-ink-faint",
              )}
            >
              {active ? "当前" : "进入 →"}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
