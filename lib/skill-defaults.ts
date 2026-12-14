/** 确保每类 Skill 至少有一个系统内置版本（用于新增 Skill 类型后的自动补全）。 */
import { prisma } from "./db";
import {
  DEFAULT_SKILL_PACKAGE_KEY_PREFIX,
  SKILL_TYPES,
  skillTypeMeta,
  type SkillType,
} from "./skills";

export async function ensureBuiltinSkill(type: SkillType) {
  const meta = skillTypeMeta(type);
  const packageKey = `${DEFAULT_SKILL_PACKAGE_KEY_PREFIX}${meta.type}`;

  const existing = await prisma.skillPackage.findUnique({ where: { packageKey } });
  if (existing) return existing;

  const activeCount = await prisma.skillPackage.count({
    where: { type, isActive: true },
  });

  try {
    return await prisma.skillPackage.create({
      data: {
        packageKey,
        type,
        name: `系统内置 · ${meta.shortLabel}`,
        version: meta.defaultVersion,
        description: meta.defaultDescription,
        isBuiltin: true,
        fileName: "内置默认",
        rulesText: "defaultRules" in meta ? meta.defaultRules : null,
        isActive: activeCount === 0,
        activatedAt: activeCount === 0 ? new Date() : null,
      },
    });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      return prisma.skillPackage.findUniqueOrThrow({ where: { packageKey } });
    }
    throw error;
  }
}

export async function ensureAllSkillDefaults(): Promise<void> {
  for (const meta of SKILL_TYPES) {
    await ensureBuiltinSkill(meta.type);
  }
}
