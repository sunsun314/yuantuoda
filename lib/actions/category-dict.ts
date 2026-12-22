"use server";

import { prisma } from "../db";
import { ensureDefaultCategory, listCategoryOptions } from "../category-dict";
import { stringifyJson } from "../json";
import { readSupplierCategories } from "../mappers";
import type { ActionResult, CategoryOption, IdInput } from "../types";
import { resolveActor, writeLog } from "./log";

const MAX_NAME_LENGTH = 50;

function normalizeName(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, MAX_NAME_LENGTH) : "";
}

/** 生成下一个品类编码：0101 / 0201 / 0301 ... */
function nextCategoryCode(codes: string[]): string {
  let maxMajor = 0;
  const existing = new Set(codes);
  for (const code of codes) {
    const matched = /^(\d{2})\d{2}$/.exec(code);
    if (matched) maxMajor = Math.max(maxMajor, Number(matched[1]));
  }
  let next = maxMajor + 1;
  let code = `${String(next).padStart(2, "0")}01`;
  while (existing.has(code)) {
    next += 1;
    code = `${String(next).padStart(2, "0")}01`;
  }
  return code;
}

export async function listCategories(): Promise<ActionResult<CategoryOption[]>> {
  try {
    return { ok: true, data: await listCategoryOptions() };
  } catch (error) {
    console.error("[listCategories] 读取品类字典失败", error);
    return { ok: false, error: "品类字典加载失败，请稍后重试" };
  }
}

export async function createCategory(input: {
  name: unknown;
  actorId?: IdInput;
}): Promise<ActionResult<CategoryOption>> {
  const name = normalizeName(input?.name);
  if (!name) {
    return { ok: false, code: "INVALID_INPUT", error: "品类名称不能为空" };
  }

  try {
    await ensureDefaultCategory();
    const actor = await resolveActor(input.actorId);
    const result = await prisma.$transaction(async (tx) => {
      const duplicate = await tx.categoryDict.findFirst({ where: { name } });
      if (duplicate) return { status: "DUPLICATE" as const };

      const rows = await tx.categoryDict.findMany({
        select: { code: true, sortOrder: true },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      });
      const code = nextCategoryCode(rows.map((row) => row.code));
      const sortOrder =
        rows.reduce((max, row) => Math.max(max, row.sortOrder), -1) + 1;
      const row = await tx.categoryDict.create({
        data: { code, name, sortOrder },
      });
      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "category.create",
          bizType: "CATEGORY",
          bizId: row.id,
          summary: `新增品类：${row.name}`,
          after: { code: row.code, name: row.name },
        },
        tx,
      );
      return { status: "OK" as const, row };
    });

    if (result.status === "DUPLICATE") {
      return { ok: false, code: "DUPLICATE", error: `品类「${name}」已存在` };
    }
    return {
      ok: true,
      data: { code: result.row.code, name: result.row.name },
    };
  } catch (error) {
    console.error("[createCategory] 新增品类失败", error);
    return { ok: false, error: "新增品类失败，请稍后重试" };
  }
}

export async function renameCategory(input: {
  code: unknown;
  name: unknown;
  actorId?: IdInput;
}): Promise<ActionResult<CategoryOption>> {
  const code = typeof input?.code === "string" ? input.code.trim() : "";
  const name = normalizeName(input?.name);
  if (!code) {
    return { ok: false, code: "INVALID_INPUT", error: "品类编码不能为空" };
  }
  if (!name) {
    return { ok: false, code: "INVALID_INPUT", error: "品类名称不能为空" };
  }

  try {
    const actor = await resolveActor(input.actorId);
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.categoryDict.findUnique({ where: { code } });
      if (!existing) return { status: "NOT_FOUND" as const };
      if (existing.name === name) {
        return {
          status: "OK" as const,
          row: existing,
          previousName: existing.name,
        };
      }
      const duplicate = await tx.categoryDict.findFirst({
        where: { name, NOT: { code } },
      });
      if (duplicate) return { status: "DUPLICATE" as const };

      const row = await tx.categoryDict.update({
        where: { code },
        data: { name, updatedAt: new Date() },
      });

      // 供应商 categories 是 JSON 快照，同步把其中旧的品类名替换掉
      const suppliers = await tx.supplier.findMany({
        where: { categories: { contains: `"${code}"` } },
        select: { id: true, categories: true },
      });
      for (const supplier of suppliers) {
        const list = readSupplierCategories(supplier.categories);
        if (!list.some((item) => item.code === code)) continue;
        const next = list.map((item) =>
          item.code === code ? { code: item.code, name } : item,
        );
        await tx.supplier.update({
          where: { id: supplier.id },
          data: { categories: stringifyJson(next), updatedAt: new Date() },
        });
      }

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "category.rename",
          bizType: "CATEGORY",
          bizId: row.id,
          summary: `修改品类名称：${existing.name} → ${name}`,
          before: { code, name: existing.name },
          after: { code, name },
        },
        tx,
      );
      return {
        status: "OK" as const,
        row,
        previousName: existing.name,
      };
    });

    if (result.status === "NOT_FOUND") {
      return { ok: false, code: "NOT_FOUND", error: "品类不存在或已被删除" };
    }
    if (result.status === "DUPLICATE") {
      return { ok: false, code: "DUPLICATE", error: `品类「${name}」已存在` };
    }
    return {
      ok: true,
      data: { code: result.row.code, name: result.row.name },
    };
  } catch (error) {
    console.error("[renameCategory] 修改品类失败", error);
    return { ok: false, error: "修改品类失败，请稍后重试" };
  }
}

export async function deleteCategory(input: {
  code: unknown;
  actorId?: IdInput;
}): Promise<ActionResult<{ code: string }>> {
  const code = typeof input?.code === "string" ? input.code.trim() : "";
  if (!code) {
    return { ok: false, code: "INVALID_INPUT", error: "品类编码不能为空" };
  }

  try {
    const actor = await resolveActor(input.actorId);
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.categoryDict.findUnique({ where: { code } });
      if (!existing) return { status: "NOT_FOUND" as const };

      const total = await tx.categoryDict.count();
      if (total <= 1) return { status: "LAST" as const };

      const opportunityCount = await tx.opportunity.count({
        where: { categoryCode: code },
      });
      const supplierCount = await tx.supplier.count({
        where: {
          categories: { contains: `"${code}"` },
        },
      });
      if (opportunityCount > 0 || supplierCount > 0) {
        return {
          status: "IN_USE" as const,
          opportunityCount,
          supplierCount,
        };
      }

      await tx.categoryDict.delete({ where: { code } });
      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "category.delete",
          bizType: "CATEGORY",
          bizId: existing.id,
          summary: `删除品类：${existing.name}`,
          before: { code: existing.code, name: existing.name },
        },
        tx,
      );
      return { status: "OK" as const };
    });

    if (result.status === "NOT_FOUND") {
      return { ok: false, code: "NOT_FOUND", error: "品类不存在或已被删除" };
    }
    if (result.status === "LAST") {
      return { ok: false, code: "LAST_CATEGORY", error: "至少保留一个品类" };
    }
    if (result.status === "IN_USE") {
      return {
        ok: false,
        code: "IN_USE",
        error: `该品类已被 ${result.opportunityCount} 个标讯、${result.supplierCount} 家供应商使用，暂不能删除`,
      };
    }
    return { ok: true, data: { code } };
  } catch (error) {
    console.error("[deleteCategory] 删除品类失败", error);
    return { ok: false, error: "删除品类失败，请稍后重试" };
  }
}
