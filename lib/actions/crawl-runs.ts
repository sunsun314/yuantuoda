"use server";

/**
 * 爬虫运行记录查询（仅负责人/管理员）：
 * - 每轮开始/结束时间、来源、状态、扫描数、新增数；
 * - 新增标讯明细存 itemsJson，按轮次返回；
 * - 支持来源、状态筛选与分页。
 */
import type { Prisma } from "@prisma/client";

import { prisma } from "../db";
import { requireManager } from "../authz";
import { noticeSourceName } from "../dictionaries";
import type {
  ActionResult,
  CrawlRunItem,
  CrawlRunListItem,
  CrawlRunStatus,
  ListCrawlRunsParams,
  ListResult,
} from "../types";

const STATUSES: CrawlRunStatus[] = [
  "RUNNING",
  "SUCCESS",
  "PARTIAL",
  "FAILED",
  "STOPPED",
];

function parseItems(raw: string): CrawlRunItem[] {
  try {
    const value = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value
      .filter((item) => item && typeof item === "object")
      .map((item) => ({
        noticeId:
          item.noticeId === null || item.noticeId === undefined
            ? null
            : String(item.noticeId),
        externalId:
          typeof item.externalId === "string" ? item.externalId : null,
        title: typeof item.title === "string" ? item.title : "（无标题）",
        sourceUrl:
          typeof item.sourceUrl === "string" ? item.sourceUrl : null,
      }));
  } catch {
    return [];
  }
}

export async function listCrawlRuns(
  input: ListCrawlRunsParams,
): Promise<ActionResult<ListResult<CrawlRunListItem>>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  try {
    const page = Math.max(1, Math.trunc(Number(input.page ?? 1)) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Math.trunc(Number(input.pageSize ?? 20)) || 20),
    );
    const where: Prisma.CrawlRunWhereInput = {};
    if (input.source && input.source !== "ALL") where.source = input.source;
    if (input.status && input.status !== "ALL") {
      if (!STATUSES.includes(input.status)) {
        return { ok: false, code: "INVALID_INPUT", error: "状态筛选不合法" };
      }
      where.status = input.status;
    }

    const [total, rows] = await prisma.$transaction([
      prisma.crawlRun.count({ where }),
      prisma.crawlRun.findMany({
        where,
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const items: CrawlRunListItem[] = rows.map((row) => {
      const durationSeconds =
        row.finishedAt === null
          ? null
          : Math.max(
              0,
              Math.round(
                (row.finishedAt.getTime() - row.startedAt.getTime()) / 1000,
              ),
            );
      return {
        id: row.id.toString(),
        source: row.source,
        sourceLabel: noticeSourceName(row.source),
        startedAt: row.startedAt.toISOString(),
        finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
        durationSeconds,
        status: row.status as CrawlRunStatus,
        scannedCount: row.scannedCount,
        newCount: row.newCount,
        errorMessage: row.errorMessage,
        items: parseItems(row.itemsJson),
        createdAt: row.createdAt.toISOString(),
      };
    });

    return { ok: true, data: { items, total } };
  } catch (error) {
    console.error("[listCrawlRuns] 查询爬虫记录失败", error);
    return { ok: false, error: "爬虫记录查询失败，请稍后重试" };
  }
}
