"use server";

import { prisma } from "../db";
import { pickId } from "../convert";
import { getRequestAuth } from "../auth-session";
import type { ActionResult, IdInput } from "../types";

/** 将 Prisma 返回值转换为可安全序列化的纯 JSON（Date → ISO，Decimal → number）。 */
function toPlainJson(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (value && typeof value === "object") {
    if (Array.isArray(value)) return value.map(toPlainJson);
    const maybeDecimal = value as { toNumber?: unknown; toString: () => string };
    if (typeof maybeDecimal.toNumber === "function") {
      const num = (maybeDecimal.toNumber as () => number)();
      return Number.isFinite(num) ? num : maybeDecimal.toString();
    }
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = toPlainJson(item);
    }
    return result;
  }
  return value;
}

/**
 * 调试用：返回标讯（opportunity 表）的完整数据库字段，JSON 对象形式。
 * 包含 opportunity 表的全部标量列（含 parsedJson、files、bidFiles 等）。
 */
export async function getNoticeDebug(
  input: { id: IdInput } | IdInput,
): Promise<ActionResult<Record<string, unknown>>> {
  const auth = await getRequestAuth();
  if (auth.inRequest && !auth.user) {
    return { ok: false, code: "UNAUTHENTICATED", error: "请先登录" };
  }

  const id = pickId(input, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "标讯 ID 不合法" };
  }

  try {
    const row = await prisma.opportunity.findUnique({ where: { id } });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "标讯不存在或已被删除" };
    }
    return {
      ok: true,
      data: toPlainJson(row) as Record<string, unknown>,
    };
  } catch (error) {
    console.error("[getNoticeDebug] 查询标讯调试字段失败", error);
    return { ok: false, error: "标讯调试信息加载失败，请稍后重试" };
  }
}
