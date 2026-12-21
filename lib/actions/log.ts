"use server";

import type { Prisma } from "@prisma/client";

import { prisma } from "../db";
import type { DbClient } from "../db";
import { idToString, pickId, toIntId } from "../convert";
import { parseJson, toJsonColumn } from "../json";
import { getRequestAuth } from "../auth-session";
import type {
  ActionResult,
  ListLogsParams,
  ListResult,
  LogEntryInput,
  LogItem,
} from "../types";

const DEFAULT_USERNAME = "demo";

/**
 * 取当前操作人。
 * - HTTP 请求/Server Action：以服务端登录会话为准，忽略前端传入的 actorId；
 * - 后台脚本/测试：无请求上下文时兼容原 actorId / demo 兜底；
 * - 找不到用户时返回 id=null，日志仍可用 userName 快照追溯。
 */
export async function resolveActor(
  userId?: unknown,
): Promise<{ id: number | null; name: string; role: string }> {
  const auth = await getRequestAuth();
  if (auth.inRequest) {
    if (!auth.user) {
      throw new Error("未登录或登录已失效，请重新登录");
    }
    return {
      id: auth.user.id,
      name: auth.user.displayName,
      role: auth.user.role,
    };
  }
  const parsedId = pickId(userId ?? null, "userId");
  if (parsedId !== null) {
    const user = await prisma.user.findUnique({ where: { id: parsedId } });
    if (user) return { id: user.id, name: user.displayName, role: user.role };
  }
  const fallback = await prisma.user.findUnique({
    where: { username: DEFAULT_USERNAME },
  });
  if (fallback) {
    return { id: fallback.id, name: fallback.displayName, role: fallback.role };
  }
  return { id: null, name: "演示用户", role: "BIDDER" };
}

/**
 * 写操作日志。所有写 Action 必须调用，且带上 before / after / summary。
 * 传入事务客户端时与业务变更同事务提交。
 */
export async function writeLog(
  entry: LogEntryInput,
  tx?: DbClient,
): Promise<void> {
  const client = tx ?? prisma;
  const userId = toIntId(entry.userId);
  let userName = entry.userName ?? null;

  if (!userName && userId !== null) {
    const user = await client.user.findUnique({ where: { id: userId } });
    userName = user?.displayName ?? null;
  }

  await client.operationLog.create({
    data: {
      userId,
      userName,
      action: entry.action,
      bizType: entry.bizType,
      bizId: toIntId(entry.bizId),
      summary: entry.summary ?? null,
      beforeJson: entry.before === undefined ? null : toJsonColumn(entry.before),
      afterJson: entry.after === undefined ? null : toJsonColumn(entry.after),
      ip: entry.ip ?? null,
      userAgent: entry.userAgent ?? null,
      createdAt: new Date(),
    },
  });
}

function mapLog(row: {
  id: number;
  userId: number | null;
  userName: string | null;
  action: string;
  bizType: string;
  bizId: number | null;
  summary: string | null;
  beforeJson: string | null;
  afterJson: string | null;
  createdAt: Date;
}): LogItem {
  return {
    id: row.id.toString(),
    userId: idToString(row.userId),
    userName: row.userName,
    action: row.action,
    bizType: row.bizType,
    bizId: idToString(row.bizId),
    summary: row.summary,
    before: parseJson<unknown>(row.beforeJson, null),
    after: parseJson<unknown>(row.afterJson, null),
    beforeJson: row.beforeJson,
    afterJson: row.afterJson,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * 操作日志分页查询。
 * filters: { bizType?, bizId?, userId?, action?, page?, pageSize? }
 */
export async function listLogs(
  filters: ListLogsParams = {},
): Promise<ActionResult<ListResult<LogItem>>> {
  try {
    const page = Math.max(1, Math.trunc(Number(filters.page ?? 1)) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Math.trunc(Number(filters.pageSize ?? 20)) || 20),
    );

    const where: Prisma.OperationLogWhereInput = {};
    if (filters.bizType && filters.bizType !== "ALL") {
      where.bizType = String(filters.bizType);
    }
    if (filters.action) {
      where.action = String(filters.action);
    }
    const keyword = filters.keyword?.trim();
    if (keyword) {
      where.OR = [
        { summary: { contains: keyword } },
        { action: { contains: keyword } },
        { userName: { contains: keyword } },
      ];
    }
    const bizId = toIntId(filters.bizId);
    if (bizId !== null) where.bizId = bizId;
    const userId = toIntId(filters.userId);
    if (userId !== null) where.userId = userId;

    const [total, rows] = await prisma.$transaction([
      prisma.operationLog.count({ where }),
      prisma.operationLog.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return { ok: true, data: { items: rows.map(mapLog), total } };
  } catch (error) {
    console.error("[listLogs] 查询操作日志失败", error);
    return { ok: false, error: "操作日志查询失败，请稍后重试" };
  }
}
