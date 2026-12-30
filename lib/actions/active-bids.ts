"use server";

/**
 * AI执行列表：
 * - 阶段范围：供应商匹配到投递，不含「完成」；
 * - 未到截止时间的项目正常显示；
 * - 已进入投递的项目，即使截止时间已过或缺失，也继续显示，
 *   避免审批完成后从列表消失；
 * - 支持关键词、阶段筛选与分页。
 */
import type { Prisma } from "@prisma/client";

import { roleLabel } from "@/components/demo-user";

import { prisma } from "../db";
import { decimalToNumber, daysLeft, parseShanghaiDayRange, pickId } from "../convert";
import { isEffectiveQuote, stageLabel } from "../flow";
import { effectiveTenderCode } from "../tender-title";
import type {
  ActionResult,
  ActiveBidListItem,
  HistoryPersonOption,
  ListActiveBidsParams,
  ListResult,
  Stage,
} from "../types";

function stagesForFilter(stage: Stage | "ALL" | null | undefined): Stage[] {
  if (!stage || stage === "ALL") return ACTIVE_BID_STAGES;
  if (stage === "SOURCING") return ["SOURCING"];
  // QUOTED 为历史兼容阶段，与 SUPPLIER_SELECTED 统一归入「定商」筛选
  if (stage === "SUPPLIER_SELECTED" || stage === "QUOTED") {
    return ["QUOTED", "SUPPLIER_SELECTED"];
  }
  if (stage === "PRICED" || stage === "DOC_READY") return ["PRICED", "DOC_READY"];
  return ACTIVE_BID_STAGES.filter((item) => item === stage);
}

const ACTIVE_BID_STAGES: Stage[] = [
  "SHORTLISTED",
  "SOURCING",
  "QUOTED",
  "SUPPLIER_SELECTED",
  "VERIFIED",
  "PRICED",
  "DOC_READY",
];

/** AI执行筛选：当前跟进人下拉选项（启用用户）。 */
export async function listActiveBidOwners(): Promise<
  ActionResult<HistoryPersonOption[]>
> {
  try {
    const users = await prisma.user.findMany({
      where: { status: 1 },
      select: { id: true, displayName: true, role: true },
      orderBy: [{ id: "asc" }],
    });
    return {
      ok: true,
      data: users.map((user) => ({
        id: user.id.toString(),
        name: user.displayName,
        roleLabel: roleLabel(user.role),
      })),
    };
  } catch (error) {
    console.error("[listActiveBidOwners] 查询跟进人失败", error);
    return { ok: false, error: "跟进人选项加载失败，请稍后重试" };
  }
}

export async function listActiveBids(
  filters: ListActiveBidsParams = {},
): Promise<ActionResult<ListResult<ActiveBidListItem>>> {
  try {
    const page = Math.max(1, Math.trunc(Number(filters.page ?? 1)) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Math.trunc(Number(filters.pageSize ?? 20)) || 20),
    );
    const now = new Date();

    const where: Prisma.OpportunityWhereInput = {
      stage: {
        in: stagesForFilter(filters.stage),
      },
    };
    const and: Prisma.OpportunityWhereInput[] = [
      {
        OR: [
          { bidDeadline: { gt: now } },
          { bidDeadline: null },
          { stage: { in: ["PRICED", "DOC_READY"] } },
        ],
      },
    ];

    const keyword = filters.keyword?.trim();
    if (keyword) {
      const keywordOr: Prisma.OpportunityWhereInput[] = [
        { title: { contains: keyword } },
        { projectCode: { contains: keyword } },
        { tenderCode: { contains: keyword } },
        { externalId: { contains: keyword } },
        { purchaser: { contains: keyword } },
      ];
      if (/^\d+$/.test(keyword)) {
        keywordOr.push({ id: Number(keyword) });
      }
      and.push({ OR: keywordOr });
    }

    const ownerRaw = filters.ownerId?.toString().trim();
    if (ownerRaw === "UNASSIGNED") {
      and.push({ ownerId: null });
    } else if (ownerRaw) {
      const ownerId = pickId(ownerRaw, "ownerId");
      if (ownerId === null) {
        return { ok: false, code: "INVALID_INPUT", error: "当前跟进人取值不合法" };
      }
      and.push({ ownerId });
    }

    const dayRange = parseShanghaiDayRange(filters.deadlineFrom, filters.deadlineTo);
    if (!dayRange.ok) {
      return { ok: false, code: "INVALID_INPUT", error: dayRange.error };
    }
    if (Object.keys(dayRange.filter).length > 0) {
      where.bidDeadline = dayRange.filter;
    }

    const publishRange = parseShanghaiDayRange(filters.publishFrom, filters.publishTo);
    if (!publishRange.ok) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        error: publishRange.error.replace(/^截止/g, "发布"),
      };
    }
    if (Object.keys(publishRange.filter).length > 0) {
      where.publishAt = publishRange.filter;
    }

    where.AND = and;

    const deadlineSort = filters.sort === "deadline_desc" ? "desc" : "asc";
    const [total, rows] = await prisma.$transaction([
      prisma.opportunity.count({ where }),
      prisma.opportunity.findMany({
        where,
        orderBy: [
          { bidDeadline: { sort: deadlineSort, nulls: "last" } },
          { id: deadlineSort },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          owner: { select: { displayName: true } },
          quotes: {
            select: {
              status: true,
              isSelected: true,
              supplier: { select: { name: true } },
            },
          },
        },
      }),
    ]);

    const items: ActiveBidListItem[] = rows.map((row) => {
      const selected = row.quotes.find((quote) => quote.isSelected);
      const left = daysLeft(row.bidDeadline);
      return {
        id: row.id.toString(),
        title: row.title,
        projectCode: row.projectCode,
        tenderCode: effectiveTenderCode(row),
        externalId: row.externalId,
        purchaser: row.purchaser,
        stage: row.stage as Stage,
        stageLabel: stageLabel(row.stage),
        publishAt: row.publishAt ? row.publishAt.toISOString() : null,
        bidDeadline: row.bidDeadline ? row.bidDeadline.toISOString() : "",
        daysLeft: left ?? 0,
        ownerName: row.owner?.displayName ?? null,
        quoteCount: row.quotes.length,
        validQuoteCount: row.quotes.filter((quote) => isEffectiveQuote(quote.status))
          .length,
        selectedSupplierName: selected?.supplier.name ?? null,
        bidPrice: decimalToNumber(row.bidPrice),
        updatedAt: row.updatedAt.toISOString(),
      };
    });

    return { ok: true, data: { items, total } };
  } catch (error) {
    console.error("[listActiveBids] 查询AI执行失败", error);
    return { ok: false, error: "AI投标执行查询失败，请稍后重试" };
  }
}
