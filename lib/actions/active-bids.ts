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

import { prisma } from "../db";
import { decimalToNumber, daysLeft } from "../convert";
import { isEffectiveQuote, stageLabel } from "../flow";
import { regionName } from "../dictionaries";
import type {
  ActionResult,
  ActiveBidListItem,
  ListActiveBidsParams,
  ListResult,
  Stage,
} from "../types";

function stagesForFilter(stage: Stage | "ALL" | null | undefined): Stage[] {
  if (!stage || stage === "ALL") return ACTIVE_BID_STAGES;
  if (stage === "SOURCING" || stage === "QUOTED") return ["SOURCING", "QUOTED"];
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
        { externalId: { contains: keyword } },
        { purchaser: { contains: keyword } },
      ];
      if (/^\d+$/.test(keyword)) {
        keywordOr.push({ id: Number(keyword) });
      }
      and.push({ OR: keywordOr });
    }
    where.AND = and;

    const [total, rows] = await prisma.$transaction([
      prisma.opportunity.count({ where }),
      prisma.opportunity.findMany({
        where,
        orderBy: [{ bidDeadline: "asc" }, { id: "asc" }],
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
        externalId: row.externalId,
        purchaser: row.purchaser,
        regionCode: row.regionCode,
        regionName: regionName(row.regionCode),
        stage: row.stage as Stage,
        stageLabel: stageLabel(row.stage),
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
