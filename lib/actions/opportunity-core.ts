/**
 * 商机状态流转内核（非 Server Action）。
 *
 * 从 lib/actions/opportunity.ts 抽出来，供 cost.ts 在同一事务内复用：
 * 签最终确认卡时需要在事务里连续推进 SUPPLIER_SELECTED → VERIFIED → PRICED。
 * 这里不加 "use server"，避免把事务客户端暴露成可被前端调用的 Action。
 */
import type { DbClient } from "../db";
import {
  assertGate,
  canTransition,
  isEffectiveQuote,
  nextDueFor,
  stageLabel,
} from "../flow";
import type { GateContext } from "../flow";
import { parseJsonArray } from "../json";
import { readCostJson } from "../cost";
import type {
  ActionResult,
  DemoFile,
  Stage,
  TransitionResult,
} from "../types";
import { writeLog } from "./log";

export type ActorRef = { id: number | null; name: string };

/**
 * 按目标阶段收集门禁数据（5 表模型下能算的都在这里算）。
 * - PRICED：最终确认卡已签署；
 * - DOC_READY：报价文件已生成；
 * - SUBMITTED：由 document.ts 校验当前阶段与报价文件后推进。
 */
export async function buildGateContext(
  client: DbClient,
  opportunityId: number,
  to: Stage,
): Promise<GateContext> {
  switch (to) {
    case "QUOTED": {
      const rows = await client.supplierQuote.findMany({
        where: { opportunityId },
        select: { supplierId: true },
      });
      return { inquiryCount: new Set(rows.map((row) => row.supplierId)).size };
    }
    case "SUPPLIER_SELECTED": {
      const rows = await client.supplierQuote.findMany({
        where: { opportunityId },
        select: { status: true },
      });
      return {
        validQuoteCount: rows.filter((row) => isEffectiveQuote(row.status)).length,
      };
    }
    case "PRICED": {
      const [row, approved] = await Promise.all([
        client.opportunity.findUnique({
          where: { id: opportunityId },
          select: { costJson: true },
        }),
        client.approval.findFirst({
          where: {
            opportunityId,
            type: "FINAL_PRICE",
            status: "APPROVED",
          },
          select: { id: true },
        }),
      ]);
      const cost = readCostJson(row?.costJson);
      return {
        costSigned: Boolean(cost?.signedAt),
        priceApproved: Boolean(approved),
      };
    }
    case "DOC_READY": {
      const row = await client.opportunity.findUnique({
        where: { id: opportunityId },
        select: { bidFiles: true },
      });
      return {
        documentGenerated:
          parseJsonArray<DemoFile>(row?.bidFiles).filter(
            (file) => Boolean(file) && typeof file.path === "string",
          ).length > 0,
      };
    }
    case "SUBMITTED":
      return {};
    default:
      return {};
  }
}

/** 单步流转核心：校验转移表 + 门禁，事务内更新 stage 并写日志。 */
export async function applyTransition(
  tx: DbClient,
  actor: ActorRef,
  opportunityId: number,
  to: Stage,
  reason: string | null,
): Promise<ActionResult<TransitionResult>> {
  const row = await tx.opportunity.findUnique({ where: { id: opportunityId } });
  if (!row) {
    return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
  }

  const from = row.stage as Stage;
  if (from === to) {
    return { ok: true, data: { stage: from } };
  }
  if (!canTransition(from, to, { reason })) {
    if (to === "ABANDONED" || to === "FAILED") {
      return {
        ok: false,
        code: "REASON_REQUIRED",
        error: `转为${stageLabel(to)}必须填写原因`,
      };
    }
    return {
      ok: false,
      code: "INVALID_TRANSITION",
      error: `不能从 ${stageLabel(from)} 直接到 ${stageLabel(to)}`,
    };
  }

  const gate = assertGate(
    { stage: from },
    to,
    await buildGateContext(tx, opportunityId, to),
  );
  if (!gate.ok) return gate;

  const now = new Date();
  const nextDueAt = nextDueFor(to, now);

  await tx.opportunity.update({
    where: { id: opportunityId },
    data: { stage: to, nextDueAt, updatedAt: now },
  });

  await writeLog(
    {
      userId: actor.id,
      userName: actor.name,
      action: "opportunity.stage_change",
      bizType: "OPPORTUNITY",
      bizId: row.id,
      summary: `阶段 ${stageLabel(from)} → ${stageLabel(to)}`,
      before: { stage: from, nextDueAt: row.nextDueAt?.toISOString() ?? null },
      after: { stage: to, reason, nextDueAt: nextDueAt?.toISOString() ?? null },
    },
    tx,
  );

  return { ok: true, data: { stage: to } };
}

/** 读取最终确认卡里的签署时间（供门禁复用）。 */
export function readCostSignedAt(costJson: string | null | undefined): string | null {
  const cost = readCostJson(costJson);
  return cost?.signedAt ?? null;
}
