import type { User } from "@prisma/client";

import { prisma } from "./db";
import { pickId } from "./convert";
import { getRequestAuth } from "./auth-session";

export const MANAGER_ROLES = ["MANAGER", "ADMIN"];

export type ManagerGuard =
  | { ok: true; actor: User }
  | { ok: false; code: string; error: string };

async function resolveGuardActor(
  actorId: unknown,
): Promise<{ ok: true; actor: User } | { ok: false; code: string; error: string }> {
  const auth = await getRequestAuth();
  if (auth.inRequest) {
    if (!auth.user) {
      return { ok: false, code: "UNAUTHENTICATED", error: "请先登录" };
    }
    return { ok: true, actor: auth.user };
  }

  // 后台脚本/测试直接调用 Action：仅非 HTTP 请求上下文允许按 actorId 查询。
  const id = pickId(actorId, "actorId");
  if (id === null) {
    return { ok: false, code: "INVALID_ACTOR", error: "缺少操作人信息" };
  }
  const actor = await prisma.user.findUnique({ where: { id } });
  if (!actor || actor.status !== 1) {
    return { ok: false, code: "INVALID_ACTOR", error: "操作人不存在或已停用" };
  }
  return { ok: true, actor };
}

/** 校验当前登录用户是启用状态的负责人/管理员。 */
export async function requireManager(actorId?: unknown): Promise<ManagerGuard> {
  const resolved = await resolveGuardActor(actorId);
  if (!resolved.ok) return resolved;
  if (!MANAGER_ROLES.includes(resolved.actor.role)) {
    return { ok: false, code: "FORBIDDEN", error: "仅负责人或管理员可以执行该操作" };
  }
  return resolved;
}

export type BidLeadGuard =
  | { ok: true; actor: User }
  | { ok: false; code: string; error: string };

/** 投标负责人、部门负责人（或管理员）才能执行立项/核价审批。 */
export async function requireBidLead(actorId?: unknown): Promise<BidLeadGuard> {
  const resolved = await resolveGuardActor(actorId);
  if (!resolved.ok) return resolved;
  if (!["BID_LEAD", "MANAGER", "ADMIN"].includes(resolved.actor.role)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      error: "仅投标负责人或部门负责人可以审批",
    };
  }
  return resolved;
}

/** 恢复已作废标讯：投标负责人、部门负责人或管理员可操作。 */
export async function requireNoticeRestore(actorId?: unknown): Promise<BidLeadGuard> {
  const resolved = await resolveGuardActor(actorId);
  if (!resolved.ok) return resolved;
  if (!["BID_LEAD", "MANAGER", "ADMIN"].includes(resolved.actor.role)) {
    return {
      ok: false,
      code: "FORBIDDEN",
      error: "仅投标负责人或部门负责人可以恢复已作废标讯",
    };
  }
  return resolved;
}
