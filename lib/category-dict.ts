/**
 * 品类字典（category_dict）读取与默认数据兜底。
 *
 * 供应商的 categories、标讯的 categoryCode 均引用这里的 code；
 * 字典通过页面内弹窗维护，默认只保留「钢板」一个品类。
 */
import { prisma } from "./db";
import type { CategoryOption } from "./types";

export const DEFAULT_CATEGORY: CategoryOption = {
  code: "0101",
  name: "钢板",
};

/** 品类字典为空时自动补一个默认「钢板」，避免新库或升级后下拉为空。 */
export async function ensureDefaultCategory(): Promise<void> {
  const count = await prisma.categoryDict.count();
  if (count > 0) return;
  await prisma.categoryDict.createMany({
    data: [
      {
        code: DEFAULT_CATEGORY.code,
        name: DEFAULT_CATEGORY.name,
        sortOrder: 0,
      },
    ],
    skipDuplicates: true,
  });
}

export async function listCategoryOptions(): Promise<CategoryOption[]> {
  await ensureDefaultCategory();
  const rows = await prisma.categoryDict.findMany({
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: { code: true, name: true },
  });
  return rows.map((row) => ({ code: row.code, name: row.name }));
}

export async function loadCategoryNameMap(): Promise<Map<string, string>> {
  const rows = await listCategoryOptions();
  return new Map(rows.map((row) => [row.code, row.name]));
}

export async function resolveCategoryName(
  code: string | null | undefined,
): Promise<string | null> {
  if (!code) return null;
  const map = await loadCategoryNameMap();
  return map.get(code) ?? null;
}
