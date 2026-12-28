"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/components/cn";
import {
  clearDemoUser,
  DEFAULT_DEMO_USER,
  readDemoUser,
  roleLabel,
  writeDemoUser,
  type DemoUser,
} from "@/components/demo-user";
import { getCurrentUser, logout } from "@/lib/actions/auth";
import { ToastProvider } from "@/components/toast";
import { CRAWLER_SOURCE_OPTIONS } from "@/lib/dictionaries";
import { skillTypeBySlug } from "@/lib/skills";

const NAV_ITEMS = [
  {
    href: "/",
    label: "主看板",
    match: (pathname: string) => pathname === "/",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="3.5" y="3.5" width="7" height="7" rx="1.4" stroke="currentColor" strokeWidth="1.5" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="1.4" stroke="currentColor" strokeWidth="1.5" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="1.4" stroke="currentColor" strokeWidth="1.5" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="1.4" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    ),
  },
  {
    href: "/approvals",
    label: "审批中心",
    roles: ["BID_LEAD", "MANAGER", "ADMIN"],
    match: (pathname: string) => pathname.startsWith("/approvals"),
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M9 4.5h6M8 3h8v3H8z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M6 5.5h12v15H6z" stroke="currentColor" strokeWidth="1.5" />
        <path d="m9 12 2 2 4-4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    href: "/users",
    label: "管理智能仓",
    managerOnly: true,
    match: (pathname: string) =>
      pathname.startsWith("/users") ||
      pathname.startsWith("/crawl-runs") ||
      pathname.startsWith("/company-qualifications") ||
      pathname.startsWith("/quote-templates"),
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="9" cy="8.2" r="3.2" stroke="currentColor" strokeWidth="1.5" />
        <path d="M3.5 19.5c.7-3 2.9-4.6 5.5-4.6s4.8 1.6 5.5 4.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M16 5.2a2.8 2.8 0 0 1 0 5.6M17.4 14.9c1.9.3 3.1 1.8 3.6 4.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    href: "/notices",
    label: "AI 投标标讯",
    match: (pathname: string) => pathname.startsWith("/notices"),
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M7 3.8h7.2L19 8.6v11.6H7a1.6 1.6 0 0 1-1.6-1.6V5.4A1.6 1.6 0 0 1 7 3.8Z"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path d="M14 4v4.6h4.6M9.4 12.5h5.2M9.4 16h3.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    href: "/opportunities",
    label: "AI投标执行",
    match: (pathname: string) => pathname.startsWith("/opportunities"),
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M4 19.5h16M6.5 19.5V9.2l5-3.7 5 3.7v10.3" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M9.5 19.5v-4.2h4.8v4.2M9 9.8h5.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    href: "/history",
    label: "AI成交反馈",
    match: (pathname: string) => pathname.startsWith("/history"),
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M4 5.5h16v13H4z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M8 9h8M8 12.5h8M8 16h5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M7 3.5v4M17 3.5v4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    href: "/skills",
    label: "技能规则管理",
    managerOnly: true,
    match: (pathname: string) => pathname.startsWith("/skills"),
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 3.5 20 8v8l-8 4.5L4 16V8l8-4.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M12 12.2 20 8M12 12.2 4 8M12 12.2v8.3" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        <path d="m8 5.8 8 4.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    href: "/suppliers",
    label: "数字化供应商资产",
    match: (pathname: string) => pathname.startsWith("/suppliers"),
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M4 20.2V8.6l7-3.4V20.2" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M11 10.4h9v9.8h-9" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M3 20.4h18M6.7 10.8h1.6M6.7 13.8h1.6M6.7 16.8h1.6M14 13.6h3M14 16.6h3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    ),
  },
] as const;

function breadcrumb(pathname: string): string {
  if (pathname === "/") return "主看板";
  if (pathname === "/notices") return "AI 投标标讯列表";
  if (pathname === "/opportunities") return "AI投标执行";
  if (pathname === "/history") return "AI成交反馈";
  if (pathname === "/approvals") return "审批中心";
  if (pathname === "/users") return "管理智能仓";
  if (pathname === "/crawl-runs") return "管理智能仓 · 爬虫管理";
  if (pathname === "/company-qualifications") return "管理智能仓 · 公司资质管理";
  if (pathname === "/quote-templates") return "管理智能仓 · 报价文件模板";
  if (pathname.startsWith("/crawl-runs/")) {
    const source = pathname.split("/")[2] ?? "";
    const short =
      CRAWLER_SOURCE_OPTIONS.find((item) => item.code === source)?.short ??
      "爬虫管理";
    return `管理智能仓 · ${short}`;
  }
  if (pathname === "/skills") return "技能规则管理";
  if (pathname.startsWith("/skills/")) {
    const slug = pathname.split("/")[2] ?? "";
    return skillTypeBySlug(slug)?.shortLabel ?? "技能规则管理";
  }
  if (pathname.startsWith("/notices/")) return "AI 投标标讯详情";
  if (pathname === "/suppliers") return "数字化供应商资产";
  if (pathname.startsWith("/suppliers/")) return "数字化供应商资产";
  if (pathname === "/logs") return "操作日志";
  if (pathname.startsWith("/opportunities/")) {
    if (pathname.endsWith("/match")) return "供应商匹配";
    if (pathname.endsWith("/quotes")) return "询价";
    if (pathname.endsWith("/selection")) return "定商";
    if (pathname.endsWith("/cost")) return "核实";
    if (pathname.endsWith("/documents")) return "投递";
    return "立项";
  }
  return "";
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<DemoUser>(DEFAULT_DEMO_USER);

  useEffect(() => {
    const stored = readDemoUser();
    setUser(stored ?? DEFAULT_DEMO_USER);
    if (pathname === "/login") return;
    let alive = true;
    getCurrentUser()
      .then((result) => {
        if (!alive || !result.ok) return;
        if (!result.data) {
          clearDemoUser();
          router.replace("/login");
          return;
        }
        const next: DemoUser = {
          id: result.data.id,
          username: result.data.username,
          name: result.data.displayName,
          role: result.data.role,
        };
        writeDemoUser(next);
        setUser(next);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [pathname, router]);

  const visibleNav = NAV_ITEMS.filter((item) => {
    if ("roles" in item && Array.isArray(item.roles)) {
      return item.roles.includes(user.role);
    }
    if ("managerOnly" in item && item.managerOnly) {
      return ["MANAGER", "ADMIN"].includes(user.role);
    }
    return true;
  });

  const handleLogout = async () => {
    await logout().catch(() => undefined);
    clearDemoUser();
    router.push("/login");
  };

  if (pathname === "/login") {
    return <>{children}</>;
  }

  return (
    <ToastProvider>
      <div className="flex min-h-screen bg-surface">
        <aside className="sticky top-0 flex h-screen w-[220px] shrink-0 flex-col border-r border-line bg-white">
          <div className="flex h-14 items-center gap-2.5 border-b border-line px-4">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-brand text-[15px] font-semibold text-white">
              标
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[14px] font-semibold leading-5 text-ink">
                投标作业系统
              </span>
              <span className="block text-[11px] leading-4 tracking-wide text-ink-faint">DEMO v0.2</span>
            </span>
          </div>

          <nav className="flex-1 space-y-1 px-2 py-3" aria-label="主菜单">
            {visibleNav.map((item) => {
              const active = item.match(pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex h-9 items-center gap-2.5 rounded-md px-3 text-[13px] transition-colors",
                    active
                      ? "bg-brand-soft font-medium text-brand"
                      : "text-ink-muted hover:bg-surface hover:text-ink",
                  )}
                >
                  {active ? (
                    <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r bg-brand" />
                  ) : null}
                  <span className={active ? "text-brand" : "text-ink-faint"}>{item.icon}</span>
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="border-t border-line px-4 py-3 text-[11px] leading-5 text-ink-faint">
            投标作业系统
            <br />
            v0.2
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-line bg-white/95 px-6 backdrop-blur">
            <div className="flex min-w-0 items-center gap-2 text-[13px] text-ink-muted">
              <span className="text-ink-faint">投标作业</span>
              <span className="text-ink-faint">/</span>
              <span className="truncate font-medium text-ink">{breadcrumb(pathname)}</span>
            </div>

            <div className="flex shrink-0 items-center gap-3">
              <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-status-warn/10 px-2.5 text-[11px] font-medium text-status-warn">
                <span className="h-1.5 w-1.5 rounded-full bg-status-warn" />
                演示环境
              </span>

              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-soft text-[12px] font-semibold text-brand">
                  {user.name.slice(0, 1)}
                </span>
                <span className="leading-4">
                  <span className="block text-[13px] font-medium text-ink">{user.name}</span>
                  <span className="block text-[11px] text-ink-faint">{roleLabel(user.role)}</span>
                </span>
              </div>

              <button
                type="button"
                onClick={() => void handleLogout()}
                className="h-8 rounded-md px-2 text-[12px] text-ink-muted transition-colors hover:bg-surface hover:text-ink"
              >
                退出
              </button>
            </div>
          </header>

          <main className="min-w-0 flex-1 px-6 py-5">
            <div className="mx-auto w-full max-w-[1440px]">{children}</div>
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
