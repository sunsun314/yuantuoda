"use server";

import { pickId } from "../convert";
import { prisma } from "../db";
import type { ActionResult, BidReviewOutcome, IdInput } from "../types";
import { resolveActor, writeLog } from "./log";

const OUTCOMES: BidReviewOutcome[] = ["SUCCESS", "FAILED", "EXCEPTION"];
const MAX_SUMMARY_LENGTH = 2000;

export async function saveBidReview(input: {
  opportunityId: IdInput;
  outcome: BidReviewOutcome;
  summary?: string | null;
  actorId?: IdInput;
}): Promise<ActionResult<{ opportunityId: string }>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  if (!OUTCOMES.includes(input.outcome)) {
    return { ok: false, code: "INVALID_INPUT", error: "请选择是否中标" };
  }

  const summary =
    typeof input.summary === "string" ? input.summary.trim() : "";
  if (summary.length > MAX_SUMMARY_LENGTH) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: `经验总结不能超过 ${MAX_SUMMARY_LENGTH} 字`,
    };
  }

  try {
    const actor = await resolveActor(input.actorId);

    return await prisma.$transaction(async (tx) => {
      const opportunity = await tx.opportunity.findUnique({
        where: { id: opportunityId },
        select: { id: true, title: true, review: true },
      });
      if (!opportunity) {
        return {
          ok: false,
          code: "NOT_FOUND",
          error: "商机不存在或已被删除",
        };
      }

      const before = opportunity.review
        ? {
            outcome: opportunity.review.outcome,
            summary: opportunity.review.summary,
          }
        : null;

      const review = await tx.bidReview.upsert({
        where: { opportunityId },
        create: {
          opportunityId,
          outcome: input.outcome,
          summary: summary || null,
          reviewedBy: actor.id,
          reviewedByName: actor.name,
        },
        update: {
          outcome: input.outcome,
          summary: summary || null,
          reviewedBy: actor.id,
          reviewedByName: actor.name,
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "bid.review",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `成交复盘：${opportunity.title}`,
          before,
          after: { outcome: review.outcome, summary: review.summary },
        },
        tx,
      );

      return {
        ok: true,
        data: { opportunityId: String(opportunity.id) },
      };
    });
  } catch (error) {
    console.error("[saveBidReview] 保存成交复盘失败", error);
    return { ok: false, error: "保存成交复盘失败，请稍后重试" };
  }
}
