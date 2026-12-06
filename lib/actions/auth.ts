"use server";

/**
 * Demo 登录：按数据库用户校验密码（sha256，与种子/用户管理一致）。
 * 成功后更新 lastLoginAt，并写登录日志；不记录密码。
 */
import { createHash } from "node:crypto";

import { prisma } from "../db";
import type { ActionResult } from "../types";
import { writeLog } from "./log";

export interface LoginInput {
  username: string;
  password: string;
}

export interface LoginResult {
  id: string;
  username: string;
  displayName: string;
  role: string;
}

function hashPassword(password: string): string {
  return createHash("sha256").update(password, "utf8").digest("hex");
}

export async function login(input: LoginInput): Promise<ActionResult<LoginResult>> {
  const username = input.username?.trim();
  if (!username || !input.password) {
    return { ok: false, code: "INVALID_INPUT", error: "请输入账号和密码" };
  }

  try {
    const user = await prisma.user.findUnique({ where: { username } });
    if (
      !user ||
      user.status !== 1 ||
      user.passwordHash !== hashPassword(input.password)
    ) {
      await writeLog({
        userName: username,
        action: "user.login_failed",
        bizType: "USER",
        summary: `登录失败：${username}`,
      });
      return { ok: false, code: "INVALID_CREDENTIALS", error: "账号或密码不正确" };
    }

    const now = new Date();
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: now, updatedAt: now },
    });
    await writeLog({
      userId: user.id,
      userName: user.displayName,
      action: "user.login",
      bizType: "USER",
      bizId: user.id,
      summary: `用户 ${user.username} 登录`,
      after: { lastLoginAt: now.toISOString() },
    });

    return {
      ok: true,
      data: {
        id: user.id.toString(),
        username: user.username,
        displayName: user.displayName,
        role: user.role,
      },
    };
  } catch (error) {
    console.error("[login] 登录失败", error);
    return { ok: false, error: "登录失败，请稍后重试" };
  }
}
