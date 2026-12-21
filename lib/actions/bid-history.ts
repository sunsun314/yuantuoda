"use server";

/**
 * AI成交反馈列表：
 * - 已完成：SUBMITTED / WON / LOST；
 * - 已过期：仍处于入围→文件就绪，但投标截止时间已过；
 * - 已作废：ABANDONED；流标：FAILED；
 * - 正常进行中（入围→文件就绪且未过截止）不会出现在这里。
 */
import type { Prisma } from "@prisma/client";

import { roleLabel } from "@/components/demo-user";

import { prisma } from "../db";
import { decimalToNumber, pickId, shanghaiDateString } from "../convert";
import { regionName } from "../dictionaries";
import { effectiveTenderCode } from "../tender-title";
import { stageLabel } from "../flow";
import type {
  ActionResult,
  BidHistoryItem,
  BidHistoryStatus,
  BidReviewOutcome,
  HistoryPersonOption,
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

function reviewerNameOf(
  approvals: Array<{ type: string; decidedByName: string | null }>,
): string | null {
  const price = approvals.find((item) => item.type === "FINAL_PRICE" && item.decidedByName);
  if (price?.decidedByName) return price.decidedByName;
  const project = approvals.find((item) => item.type === "PROJECT_CREATE" && item.decidedByName);
  if (project?.decidedByName) return project.decidedByName;
  return approvals.find((item) => item.decidedByName)?.decidedByName ?? null;
}

const REVIEWER_ROLES = ["BID_LEAD", "MANAGER", "ADMIN"];

/** 成交反馈筛选项：执行人是可负责项目的用户，审核人是能审批的角色。 */
export async function listHistoryPeople(): Promise<
  ActionResult<{ executors: HistoryPersonOption[]; reviewers: HistoryPersonOption[] }>
> {
  try {
    const users = await prisma.user.findMany({
      where: { status: 1 },
      select: { id: true, displayName: true, role: true },
      orderBy: [{ role: "asc" }, { id: "asc" }],
    });
    const toOption = (user: (typeof users)[number]): HistoryPersonOption => ({
      id: user.id.toString(),
      name: user.displayName,
      roleLabel: roleLabel(user.role),
    });
    return {
      ok: true,
      data: {
        executors: users.map(toOption),
        reviewers: users.filter((user) => REVIEWER_ROLES.includes(user.role)).map(toOption),
      },
    };
  } catch (error) {
    console.error("[listHistoryPeople] 查询筛选人员失败", error);
    return { ok: false, error: "筛选人员加载失败，请稍后重试" };
  }
}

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
          { tenderCode: { contains: keyword } },
          { externalId: { contains: keyword } },
          { purchaser: { contains: keyword } },
        ],
      });
    }

    const executorId = pickId(filters.executorId, "executorId");
    if (executorId !== null) {
      conditions.push({ ownerId: executorId });
    }
    const reviewerId = pickId(filters.reviewerId, "reviewerId");
    if (reviewerId !== null) {
      conditions.push({
        approvals: {
          some: {
            decidedBy: reviewerId,
            status: { in: ["APPROVED", "REJECTED"] },
          },
        },
      });
    }
    if (filters.bidDate === "today") {
      const today = shanghaiDateString(now);
      const start = new Date(`${today}T00:00:00+08:00`);
      conditions.push({
        bidAt: {
          gte: start,
          lt: new Date(start.getTime() + 86_400_000),
        },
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
          approvals: {
            where: {
              status: { in: ["APPROVED", "REJECTED"] },
              decidedByName: { not: null },
            },
            select: { type: true, decidedByName: true, decidedAt: true },
            orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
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
          tenderCode: effectiveTenderCode(row),
          externalId: row.externalId,
          purchaser: row.purchaser,
          regionCode: row.regionCode,
          regionName: regionName(row.regionCode),
          stage,
          stageLabel: stageLabel(stage),
          historyStatus,
          bidDeadline: row.bidDeadline ? row.bidDeadline.toISOString() : "",
          ownerName: row.owner?.displayName ?? null,
          reviewerName: reviewerNameOf(row.approvals),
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
