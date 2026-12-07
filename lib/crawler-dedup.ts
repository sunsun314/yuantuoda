/**
 * 爬虫去重与 AI 任务幂等。
 *
 * 去重顺序：
 * 1. source + externalId（数据库唯一键）；
 * 2. sourceUrl 完全相同；
 * 3. 同一采购方下，标题标准化后完全相同（跨来源也能识别）。
 *
 * 命中任一条即视为已存在，调用方应跳过详情解析、文件下载与入库。
 */
import type { Prisma } from "@prisma/client";

import { prisma } from "./db";

export type DedupMatch = "externalId" | "sourceUrl" | "title";

export interface CrawlDedupInput {
  source: string;
  externalId?: string | null;
  sourceUrl?: string | null;
  title: string;
  purchaser?: string | null;
}

export interface CrawlDedupResult {
  duplicate: boolean;
  existingId: number | null;
  matchBy: DedupMatch | null;
}

/** 标题标准化：全半角、空白、标点、常见公告后缀。 */
export function normalizeCrawlTitle(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\s\u3000]+/g, "")
    .replace(/[（）()【】\[\]「」『』《》〈〉<>:：,，.。;；、\-—_/\\|·•]/g, "")
    .replace(/(询价公告|询价单|采购公告|招标公告|竞价公告|招募公告|询价|采购)$/g, "")
    .toLowerCase();
}

export async function findCrawlDuplicate(
  input: CrawlDedupInput,
): Promise<CrawlDedupResult> {
  const externalId = input.externalId?.trim();
  if (externalId) {
    const row = await prisma.opportunity.findUnique({
      where: {
        source_externalId: { source: input.source, externalId },
      },
      select: { id: true },
    });
    if (row) {
      return { duplicate: true, existingId: row.id, matchBy: "externalId" };
    }
  }

  const sourceUrl = input.sourceUrl?.trim();
  if (sourceUrl) {
    const row = await prisma.opportunity.findFirst({
      where: { sourceUrl },
      select: { id: true },
    });
    if (row) {
      return { duplicate: true, existingId: row.id, matchBy: "sourceUrl" };
    }
  }

  const title = normalizeCrawlTitle(input.title);
  if (!title) {
    return { duplicate: false, existingId: null, matchBy: null };
  }

  const where: Prisma.OpportunityWhereInput = {};
  const purchaser = input.purchaser?.trim();
  if (purchaser) {
    where.purchaser = purchaser;
  } else {
    // 没有采购方时只在本来源内比较，避免误伤
    where.source = input.source;
  }

  const rows = await prisma.opportunity.findMany({
    where,
    select: { id: true, title: true },
    orderBy: { id: "desc" },
    take: 300,
  });

  for (const row of rows) {
    if (normalizeCrawlTitle(row.title) === title) {
      return { duplicate: true, existingId: row.id, matchBy: "title" };
    }
  }

  return { duplicate: false, existingId: null, matchBy: null };
}

/**
 * 投递 AI 解析任务：已有 PENDING / RUNNING / SUCCESS 任务时不再重复创建。
 * 返回 true 表示本次新建了任务。
 */
export async function enqueueAiParseJobOnce(
  opportunityId: number,
): Promise<boolean> {
  const existing = await prisma.aiParseJob.findFirst({
    where: {
      opportunityId,
      status: { in: ["PENDING", "RUNNING", "SUCCESS"] },
    },
    select: { id: true },
  });
  if (existing) return false;

  await prisma.aiParseJob.create({
    data: { opportunityId, status: "PENDING" },
  });
  return true;
}
