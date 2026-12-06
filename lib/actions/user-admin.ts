"use server";

/**
 * 用户管理（仅负责人/管理员）：
 * - 列表 / 新增 / 编辑 / 重置密码 / 删除；
 * - 密码使用 sha256 存储（Demo 口径，与种子一致），日志不记录密码或哈希；
 * - 不允许负责人修改自己的角色/状态，也不允许删除自己或最后一个负责人/管理员。
 */
import { createHash } from "node:crypto";
import type { Prisma, User } from "@prisma/client";

import { prisma } from "../db";
import { pickId } from "../convert";
import type {
  ActionResult,
  CreateUserInput,
  DeleteUserInput,
  ListResult,
  ListUsersParams,
  ResetPasswordInput,
  UpdateUserInput,
  UserListItem,
} from "../types";
import { writeLog } from "./log";
import { requireManager } from "../authz";

const ROLES = ["BIDDER", "SOURCING", "BID_LEAD", "MANAGER", "ADMIN"];
const MANAGER_ROLES = ["MANAGER", "ADMIN"];

function hashPassword(password: string): string {
  return createHash("sha256").update(password, "utf8").digest("hex");
}

function mapUser(row: User): UserListItem {
  return {
    id: row.id.toString(),
    username: row.username,
    displayName: row.displayName,
    role: row.role,
    status: row.status,
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function snapshot(row: User) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    role: row.role,
    status: row.status,
  };
}

async function isLastManager(id: number): Promise<boolean> {
  const remaining = await prisma.user.count({
    where: { role: { in: MANAGER_ROLES }, status: 1, id: { not: id } },
  });
  return remaining === 0;
}

export async function listUsers(
  input: ListUsersParams,
): Promise<ActionResult<ListResult<UserListItem>>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  try {
    const page = Math.max(1, Math.trunc(Number(input.page ?? 1)) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Math.trunc(Number(input.pageSize ?? 20)) || 20),
    );
    const where: Prisma.UserWhereInput = {};
    const keyword = input.keyword?.trim();
    if (keyword) {
      where.OR = [
        { username: { contains: keyword } },
        { displayName: { contains: keyword } },
      ];
    }
    if (input.role && input.role !== "ALL") where.role = input.role;
    if (input.status === "ACTIVE") where.status = 1;
    if (input.status === "DISABLED") where.status = 0;

    const [total, rows] = await prisma.$transaction([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        orderBy: [{ role: "asc" }, { createdAt: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return { ok: true, data: { items: rows.map(mapUser), total } };
  } catch (error) {
    console.error("[listUsers] 查询用户失败", error);
    return { ok: false, error: "用户列表查询失败，请稍后重试" };
  }
}

export async function createUser(
  input: CreateUserInput,
): Promise<ActionResult<{ id: string }>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const username = input.username?.trim();
  const displayName = input.displayName?.trim();
  if (!username || !/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
    return { ok: false, code: "INVALID_INPUT", error: "账号需为 3–32 位字母、数字或 _ . -" };
  }
  if (!displayName) {
    return { ok: false, code: "INVALID_INPUT", error: "请填写姓名" };
  }
  if (!ROLES.includes(input.role)) {
    return { ok: false, code: "INVALID_INPUT", error: "角色不合法" };
  }
  if (!input.password || input.password.length < 6) {
    return { ok: false, code: "INVALID_INPUT", error: "密码至少 6 位" };
  }

  try {
    const existing = await prisma.user.findUnique({ where: { username } });
    if (existing) {
      return { ok: false, code: "DUPLICATE", error: "账号已存在" };
    }

    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          username,
          displayName,
          role: input.role,
          status: input.status === 0 ? 0 : 1,
          passwordHash: hashPassword(input.password),
        },
      });
      await writeLog(
        {
          userId: guard.actor.id,
          userName: guard.actor.displayName,
          action: "user.create",
          bizType: "USER",
          bizId: user.id,
          summary: `新增用户 ${user.username}（${user.displayName}）`,
          after: snapshot(user),
        },
        tx,
      );
      return user;
    });

    return { ok: true, data: { id: created.id.toString() } };
  } catch (error) {
    console.error("[createUser] 新增用户失败", error);
    return { ok: false, error: "新增用户失败，请稍后重试" };
  }
}

export async function updateUser(
  input: UpdateUserInput,
): Promise<ActionResult<{ id: string }>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const id = pickId(input.id, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "用户 ID 不合法" };
  }
  if (input.role !== undefined && !ROLES.includes(input.role)) {
    return { ok: false, code: "INVALID_INPUT", error: "角色不合法" };
  }
  if (input.username !== undefined && !/^[A-Za-z0-9_.-]{3,32}$/.test(input.username.trim())) {
    return { ok: false, code: "INVALID_INPUT", error: "账号格式不正确" };
  }
  if (input.displayName !== undefined && !input.displayName.trim()) {
    return { ok: false, code: "INVALID_INPUT", error: "姓名不能为空" };
  }

  try {
    const target = await prisma.user.findUnique({ where: { id } });
    if (!target) {
      return { ok: false, code: "NOT_FOUND", error: "用户不存在" };
    }

    const changesRole = input.role !== undefined && input.role !== target.role;
    const changesStatus = input.status !== undefined && input.status !== target.status;
    if (guard.actor.id === target.id && (changesRole || changesStatus)) {
      return {
        ok: false,
        code: "SELF_PROTECTED",
        error: "不能修改自己的角色或状态",
      };
    }

    const targetIsManager = MANAGER_ROLES.includes(target.role) && target.status === 1;
    const demoting =
      targetIsManager &&
      ((changesRole && !MANAGER_ROLES.includes(input.role ?? "")) ||
        (changesStatus && input.status === 0));
    if (demoting && (await isLastManager(target.id))) {
      return {
        ok: false,
        code: "LAST_MANAGER",
        error: "至少需要保留一个启用状态的负责人或管理员",
      };
    }

    if (input.username !== undefined && input.username.trim() !== target.username) {
      const duplicated = await prisma.user.findUnique({
        where: { username: input.username.trim() },
      });
      if (duplicated) {
        return { ok: false, code: "DUPLICATE", error: "账号已存在" };
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id },
        data: {
          username: input.username?.trim(),
          displayName: input.displayName?.trim(),
          role: input.role,
          status: input.status,
          updatedAt: new Date(),
        },
      });
      await writeLog(
        {
          userId: guard.actor.id,
          userName: guard.actor.displayName,
          action: "user.update",
          bizType: "USER",
          bizId: user.id,
          summary: `修改用户 ${user.username}（${user.displayName}）`,
          before: snapshot(target),
          after: snapshot(user),
        },
        tx,
      );
      return user;
    });

    return { ok: true, data: { id: updated.id.toString() } };
  } catch (error) {
    console.error("[updateUser] 修改用户失败", error);
    return { ok: false, error: "修改用户失败，请稍后重试" };
  }
}

export async function resetUserPassword(
  input: ResetPasswordInput,
): Promise<ActionResult<{ id: string }>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const id = pickId(input.id, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "用户 ID 不合法" };
  }
  if (!input.password || input.password.length < 6) {
    return { ok: false, code: "INVALID_INPUT", error: "密码至少 6 位" };
  }

  try {
    const target = await prisma.user.findUnique({ where: { id } });
    if (!target) {
      return { ok: false, code: "NOT_FOUND", error: "用户不存在" };
    }

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { passwordHash: hashPassword(input.password), updatedAt: new Date() },
      });
      await writeLog(
        {
          userId: guard.actor.id,
          userName: guard.actor.displayName,
          action: "user.reset_password",
          bizType: "USER",
          bizId: target.id,
          summary: `重置用户 ${target.username} 的密码`,
          before: { username: target.username },
          after: { username: target.username, passwordReset: true },
        },
        tx,
      );
    });

    return { ok: true, data: { id: target.id.toString() } };
  } catch (error) {
    console.error("[resetUserPassword] 重置密码失败", error);
    return { ok: false, error: "重置密码失败，请稍后重试" };
  }
}

export async function deleteUser(
  input: DeleteUserInput,
): Promise<ActionResult<{ id: string }>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const id = pickId(input.id, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "用户 ID 不合法" };
  }
  if (guard.actor.id === id) {
    return { ok: false, code: "SELF_PROTECTED", error: "不能删除当前登录用户" };
  }

  try {
    const target = await prisma.user.findUnique({ where: { id } });
    if (!target) {
      return { ok: false, code: "NOT_FOUND", error: "用户不存在" };
    }
    if (MANAGER_ROLES.includes(target.role) && target.status === 1) {
      if (await isLastManager(target.id)) {
        return {
          ok: false,
          code: "LAST_MANAGER",
          error: "至少需要保留一个启用状态的负责人或管理员",
        };
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.user.delete({ where: { id } });
      await writeLog(
        {
          userId: guard.actor.id,
          userName: guard.actor.displayName,
          action: "user.delete",
          bizType: "USER",
          bizId: target.id,
          summary: `删除用户 ${target.username}（${target.displayName}）`,
          before: snapshot(target),
        },
        tx,
      );
    });

    return { ok: true, data: { id: target.id.toString() } };
  } catch (error) {
    console.error("[deleteUser] 删除用户失败", error);
    return { ok: false, error: "删除用户失败，请稍后重试" };
  }
}
