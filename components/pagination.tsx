import Link from "next/link";
import { cn } from "@/components/cn";

function pageWindow(current: number, total: number): number[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const start = Math.max(2, Math.min(current - 1, total - 4));
  const end = Math.min(total - 1, Math.max(current + 1, 5));
  return [1, ...Array.from({ length: end - start + 1 }, (_, index) => start + index), total];
}

const LINK_BASE =
  "inline-flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-[13px] tabular-nums transition-colors";

export function Pagination({
  page,
  total,
  pageSize = 20,
  hrefForPage,
}: {
  page: number;
  total: number;
  pageSize?: number;
  hrefForPage: (page: number) => string;
}) {
  if (total === 0) return null;

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const pages = pageWindow(safePage, totalPages);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-1 pt-3 text-[13px] text-ink-muted">
      <span>
        共 <span className="tabular-nums text-ink">{total}</span> 条 · 每页 {pageSize} 条 · 第{" "}
        <span className="tabular-nums text-ink">{safePage}</span> / {totalPages} 页
      </span>
      <nav className="flex items-center gap-1" aria-label="分页">
        {safePage > 1 ? (
          <Link href={hrefForPage(safePage - 1)} className={cn(LINK_BASE, "hover:bg-surface text-ink-muted")}>
            上一页
          </Link>
        ) : (
          <span className={cn(LINK_BASE, "cursor-not-allowed text-ink-faint")}>上一页</span>
        )}

        {pages.map((item, index) => {
          const previous = pages[index - 1];
          const gap = previous !== undefined && item - previous > 1;

          return (
            <span key={item} className="flex items-center gap-1">
              {gap ? <span className="px-1 text-ink-faint">…</span> : null}
              <Link
                href={hrefForPage(item)}
                aria-current={item === safePage ? "page" : undefined}
                className={cn(
                  LINK_BASE,
                  item === safePage
                    ? "bg-brand text-white"
                    : "text-ink-muted hover:bg-surface hover:text-ink",
                )}
              >
                {item}
              </Link>
            </span>
          );
        })}

        {safePage < totalPages ? (
          <Link href={hrefForPage(safePage + 1)} className={cn(LINK_BASE, "hover:bg-surface text-ink-muted")}>
            下一页
          </Link>
        ) : (
          <span className={cn(LINK_BASE, "cursor-not-allowed text-ink-faint")}>下一页</span>
        )}
      </nav>
    </div>
  );
}
