/**
 * 服务端登录会话（HttpOnly 签名 Cookie）。
 *
 * - 登录成功后写入签名 Cookie；
 * - 每次请求按 Cookie 中的用户 ID 查询数据库，用户被删除/停用后立即失效；
 * - 仅服务端读取 Cookie，前端 localStorage 只用于展示自动填充，不参与权限判断。
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import type { User } from "@prisma/client";
import { cookies } from "next/headers";

import { prisma } from "./db";

export const SESSION_COOKIE = "bidops_session";
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

function sessionSecret(): string {
  const explicit = process.env.AUTH_SECRET?.trim();
  if (explicit) return explicit;
  // 未显式配置 AUTH_SECRET 时使用稳定兜底，保证本地/已有环境重启后会话不丢。
  return `bidops-internal-session:${process.env.DATABASE_URL ?? "local"}`;
}

function signPayload(payload: string): string {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
}

export function createSessionToken(
  userId: number,
  now: number = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: userId,
      exp: now + SESSION_MAX_AGE_SECONDS * 1000,
    }),
    "utf8",
  ).toString("base64url");
  return `${payload}.${signPayload(payload)}`;
}

export function verifySessionToken(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;

  const expected = signPayload(payload);
  const actualBuffer = Buffer.from(signature, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (
    actualBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(actualBuffer, expectedBuffer)
  ) {
    return null;
  }

  try {
    const data = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { uid?: unknown; exp?: unknown };
    if (
      typeof data.uid !== "number" ||
      !Number.isInteger(data.uid) ||
      typeof data.exp !== "number" ||
      data.exp <= Date.now()
    ) {
      return null;
    }
    return data.uid;
  } catch {
    return null;
  }
}

export interface RequestAuthState {
  /** 是否处于 HTTP 请求/Server Action 上下文；后台脚本直接调用 Action 时为 false */
  inRequest: boolean;
  user: User | null;
}

/** 读取当前请求的登录用户；后台脚本调用时返回 inRequest=false。 */
export async function getRequestAuth(): Promise<RequestAuthState> {
  let cookieStore: Awaited<ReturnType<typeof cookies>>;
  try {
    cookieStore = await cookies();
  } catch {
    return { inRequest: false, user: null };
  }

  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return { inRequest: true, user: null };

  const userId = verifySessionToken(token);
  if (userId === null) return { inRequest: true, user: null };

  try {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 1) {
      return { inRequest: true, user: null };
    }
    return { inRequest: true, user };
  } catch (error) {
    console.error("[auth-session] 读取会话用户失败", error);
    return { inRequest: true, user: null };
  }
}

/** 页面/API 用：仅返回当前启用用户；无会话或用户已删除/停用返回 null。 */
export async function getSessionUser(): Promise<User | null> {
  const auth = await getRequestAuth();
  return auth.inRequest ? auth.user : null;
}

export async function setSessionCookie(userId: number): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set({
    name: SESSION_COOKIE,
    value: createSessionToken(userId),
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.AUTH_COOKIE_SECURE === "1",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}
