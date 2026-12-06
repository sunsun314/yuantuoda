import type { User } from "@prisma/client";

import { prisma } from "./db";
import { pickId } from "./convert";

export const MANAGER_ROLES = ["MANAGER", "ADMIN"];

export type ManagerGuard =
  | { ok: true; actor: User }
  | { ok: false; code: string; error: string };

/** 校验操作人是启用状态的负责人/管理员。 */
export async function requireManager(actorId: unknown): Promise<ManagerGuard> {
  const id = pickId(actorId, "actorId");
  if (id === null) {
    return { ok: false, code: "INVALID_ACTOR", error: "缺少操作人信息" };
  }
  const actor = await prisma.user.findUnique({ where: { id } });
  if (!actor || actor.status !== 1 || !MANAGER_ROLES.includes(actor.role)) {
    return { ok: false, code: "FORBIDDEN", error: "仅负责人或管理员可以执行该操作" };
  }
  return { ok: true, actor };
}

export type BidLeadGuard =
  | { ok: true; actor: User }
  | { ok: false; code: string; error: string };

/** 投标负责人（或管理员）才能执行立项/核价审批。 */
export async function requireBidLead(actorId: unknown): Promise<BidLeadGuard> {
  const id = pickId(actorId, "actorId");
  if (id === null) {
    return { ok: false, code: "INVALID_ACTOR", error: "缺少操作人信息" };
  }
  const actor = await prisma.user.findUnique({ where: { id } });
  if (!actor || actor.status !== 1 || !["BID_LEAD", "ADMIN"].includes(actor.role)) {
    return { ok: false, code: "FORBIDDEN", error: "仅投标负责人可以审批" };
  }
  return { ok: true, actor };
}
