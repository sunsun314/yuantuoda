"use server";

/**
 * AI成交反馈列表：
 * - 已完成：SUBMITTED / WON / LOST；
 * - 已过期：仍处于入围→文件就绪，但投标截止时间已过；
 * - 已作废：ABANDONED；流标：FAILED；
 * - 正常进行中（入围→文件就绪且未过截止）不会出现在这里。
 */
import type { Prisma } from "@prisma/client";

import { prisma } from "../db";
import { decimalToNumber } from "../convert";
import { regionName } from "../dictionaries";
import { stageLabel } from "../flow";
import type {
  ActionResult,
  BidHistoryItem,
  BidHistoryStatus,
  BidReviewOutcome,
  ListBidHistoryParams,
  ListResult,
  Stage,
} from "../types";

const COMPLETED_STAGES: Stage[] = ["SUBMITTED", "WON", "LOST"];
const EXPIRABLE_STAGES: Stage[] = [
  "SHORTLISTED",
  "SOURCING",
  "QUOTED",
  "SUPPLIER_SELECTED",
  "VERIFIED",
  "PRICED",
  "DOC_READY",
];

/** 历史里“已过期”的范围：已立项但过截止的项目 + 从未立项、已过截止的标讯。 */
const EXPIRED_STAGES: Stage[] = [...EXPIRABLE_STAGES, "NEW"];

function historyStatusOf(
  stage: Stage,
  bidDeadline: Date | null,
  now: Date,
): BidHistoryStatus | null {
  if (stage === "WON" || stage === "LOST" || stage === "SUBMITTED") return stage;
  if (stage === "ABANDONED" || stage === "FAILED") return stage;
  if (
    (EXPIRABLE_STAGES.includes(stage) || stage === "NEW") &&
    bidDeadline &&
    bidDeadline <= now
  ) {
    return "EXPIRED";
  }
  return null;
}

export async function listBidHistory(
  filters: ListBidHistoryParams = {},
): Promise<ActionResult<ListResult<BidHistoryItem>>> {
  try {
    const page = Math.max(1, Math.trunc(Number(filters.page ?? 1)) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Math.trunc(Number(filters.pageSize ?? 20)) || 20),
    );
    const now = new Date();
    const status = filters.status ?? "ALL";

    const conditions: Prisma.OpportunityWhereInput[] = [];

    if (status === "COMPLETED") {
      conditions.push({ stage: { in: COMPLETED_STAGES } });
    } else if (status === "EXPIRED") {
      conditions.push({
        stage: { in: EXPIRED_STAGES },
        bidDeadline: { lte: now },
      });
    } else if (status === "ABANDONED" || status === "FAILED") {
      conditions.push({ stage: status });
    } else if (status === "SUBMITTED" || status === "WON" || status === "LOST") {
      conditions.push({ stage: status });
    } else {
      conditions.push({
        OR: [
          { stage: { in: COMPLETED_STAGES } },
          { stage: "ABANDONED" },
          { stage: "FAILED" },
          { stage: { in: EXPIRED_STAGES }, bidDeadline: { lte: now } },
        ],
      });
    }

    const keyword = filters.keyword?.trim();
    if (keyword) {
      conditions.push({
        OR: [
          { title: { contains: keyword } },
          { projectCode: { contains: keyword } },
          { externalId: { contains: keyword } },
          { purchaser: { contains: keyword } },
        ],
      });
    }

    const where: Prisma.OpportunityWhereInput = { AND: conditions };

    const [total, rows] = await prisma.$transaction([
      prisma.opportunity.count({ where }),
      prisma.opportunity.findMany({
        where,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          owner: { select: { displayName: true } },
          quotes: {
            select: {
              isSelected: true,
              supplier: { select: { name: true } },
            },
          },
          review: {
            select: {
              outcome: true,
              summary: true,
              reviewedByName: true,
              updatedAt: true,
            },
          },
        },
      }),
    ]);

    const items: BidHistoryItem[] = rows
      .map((row) => {
        const stage = row.stage as Stage;
        const historyStatus = historyStatusOf(stage, row.bidDeadline, now);
        if (!historyStatus) return null;
        const selected = row.quotes.find((quote) => quote.isSelected);
        return {
          id: row.id.toString(),
          title: row.title,
          projectCode: row.projectCode,
          externalId: row.externalId,
          purchaser: row.purchaser,
          regionCode: row.regionCode,
          regionName: regionName(row.regionCode),
          stage,
          stageLabel: stageLabel(stage),
          historyStatus,
          bidDeadline: row.bidDeadline ? row.bidDeadline.toISOString() : "",
          ownerName: row.owner?.displayName ?? null,
          selectedSupplierName: selected?.supplier.name ?? null,
          bidPrice: decimalToNumber(row.bidPrice),
          review: row.review
            ? {
                outcome: row.review.outcome as BidReviewOutcome,
                summary: row.review.summary,
                reviewedByName: row.review.reviewedByName,
                updatedAt: row.review.updatedAt.toISOString(),
              }
            : null,
          updatedAt: row.updatedAt.toISOString(),
        } satisfies BidHistoryItem;
      })
      .filter((item): item is BidHistoryItem => item !== null);

    return { ok: true, data: { items, total } };
  } catch (error) {
    console.error("[listBidHistory] 查询AI成交反馈失败", error);
    return { ok: false, error: "AI成交反馈查询失败，请稍后重试" };
  }
}
