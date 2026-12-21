"use server";

/**
 * 报价文件模板管理：
 * - 上传在 /api/quote-templates/upload（仅负责人/管理员）；
 * - 列表：登录用户可读取，供生成报价文件时选择；
 * - 删除：仅负责人/管理员，同时删除模板文件和记录。
 */
import { prisma } from "../db";
import { pickId } from "../convert";
import { requireManager } from "../authz";
import { mapQuoteTemplate } from "../quote-template";
import { getRequestAuth } from "../auth-session";
import { removeStorageFile } from "../storage";
import type { ActionResult, IdInput, QuoteTemplateItem } from "../types";
import { resolveActor, writeLog } from "./log";

export async function listQuoteTemplates(input: {
  actorId?: IdInput;
} = {}): Promise<ActionResult<QuoteTemplateItem[]>> {
  try {
    const auth = await getRequestAuth();
    if (auth.inRequest) {
      if (!auth.user) {
        return { ok: false, code: "UNAUTHENTICATED", error: "请先登录" };
      }
    } else {
      // 后台/测试调用兼容
      await resolveActor(input.actorId);
    }
    const rows = await prisma.quoteTemplate.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return { ok: true, data: rows.map(mapQuoteTemplate) };
  } catch (error) {
    console.error("[listQuoteTemplates] 读取报价模板失败", error);
    return { ok: false, error: "报价模板加载失败，请稍后重试" };
  }
}

export async function deleteQuoteTemplate(input: {
  id: IdInput;
  actorId?: IdInput;
}): Promise<ActionResult<{ id: string }>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;
  const id = pickId(input.id, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "报价模板 ID 不合法" };
  }

  try {
    const row = await prisma.quoteTemplate.findUnique({ where: { id } });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "报价模板不存在或已删除" };
    }

    await prisma.quoteTemplate.delete({ where: { id } });
    await removeStorageFile(row.filePath).catch(() => undefined);
    await writeLog({
      userId: guard.actor.id,
      userName: guard.actor.displayName,
      action: "quote_template.delete",
      bizType: "SYSTEM",
      bizId: row.id,
      summary: `删除报价模板：${row.name}（${row.fileName}）`,
      before: {
        id: row.id,
        name: row.name,
        fileName: row.fileName,
        filePath: row.filePath,
      },
    });
    return { ok: true, data: { id: row.id.toString() } };
  } catch (error) {
    console.error("[deleteQuoteTemplate] 删除报价模板失败", error);
    return { ok: false, error: "删除报价模板失败，请稍后重试" };
  }
}
