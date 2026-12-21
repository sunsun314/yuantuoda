"use server";

/**
 * 技能管理：按类型查询 Skill 包、启用某个版本、恢复系统内置默认。
 * 仅负责人 / 管理员可访问。
 */
import { prisma } from "../db";
import { pickId } from "../convert";
import { requireManager } from "../authz";
import {
  DEFAULT_SKILL_PACKAGE_KEY_PREFIX,
  SKILL_TYPES,
  isSkillType,
  skillTypeMeta,
} from "../skills";
import type {
  SkillOverviewItem,
  SkillPackageList,
  SkillType,
} from "../skills";
import { skillPackageToSummary } from "../skill-package";
import { ensureAllSkillDefaults, ensureBuiltinSkill } from "../skill-defaults";
import type { ActionResult } from "../types";
import { writeLog } from "./log";

function validateType(type: unknown): SkillType | null {
  return isSkillType(type) ? type : null;
}

export async function listSkillPackages(input: {
  type: unknown;
  actorId: unknown;
}): Promise<ActionResult<SkillPackageList>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;
  const type = validateType(input.type);
  if (!type) {
    return { ok: false, code: "INVALID_TYPE", error: "Skill 类型不合法" };
  }

  try {
    await ensureBuiltinSkill(type);
    const rows = await prisma.skillPackage.findMany({
      where: { type },
      orderBy: [{ isActive: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    });
    const items = rows.map(skillPackageToSummary);
    const meta = skillTypeMeta(type);

    return {
      ok: true,
      data: {
        type,
        label: meta.label,
        shortLabel: meta.shortLabel,
        description: meta.description,
        defaultDescription: meta.defaultDescription,
        active: items.find((item) => item.isActive) ?? null,
        items,
      },
    };
  } catch (error) {
    console.error("[listSkillPackages] 加载 Skill 失败", error);
    return { ok: false, error: "Skill 列表加载失败，请稍后重试" };
  }
}

export async function listSkillOverview(input: {
  actorId: unknown;
}): Promise<ActionResult<SkillOverviewItem[]>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  try {
    await ensureAllSkillDefaults();
    const rows = await prisma.skillPackage.findMany({
      orderBy: [{ type: "asc" }, { isActive: "desc" }, { createdAt: "desc" }],
    });

    return {
      ok: true,
      data: SKILL_TYPES.map((meta) => {
        const packages = rows.filter((row) => row.type === meta.type);
        const active = packages.find((row) => row.isActive) ?? null;
        return {
          type: meta.type,
          slug: meta.slug,
          label: meta.label,
          shortLabel: meta.shortLabel,
          description: meta.description,
          activeName: active
            ? active.isBuiltin
              ? `系统内置 · ${meta.shortLabel}`
              : active.name
            : null,
          activeVersion: active?.version ?? null,
          packageCount: packages.length,
        };
      }),
    };
  } catch (error) {
    console.error("[listSkillOverview] 加载技能概览失败", error);
    return { ok: false, error: "技能概览加载失败，请稍后重试" };
  }
}

export async function activateSkillPackage(input: {
  packageId: unknown;
  actorId: unknown;
}): Promise<ActionResult<{ id: string }>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;
  const packageId = pickId(input.packageId, "packageId");
  if (packageId === null) {
    return { ok: false, code: "INVALID_ID", error: "Skill 包 ID 不合法" };
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const target = await tx.skillPackage.findUnique({
        where: { id: packageId },
      });
      if (!target) {
        return { ok: false, code: "NOT_FOUND", error: "Skill 包不存在" };
      }
      const type = validateType(target.type);
      if (!type) {
        return { ok: false, code: "INVALID_TYPE", error: "Skill 类型不合法" };
      }
      if (target.isActive) {
        return { ok: true, data: { id: target.id.toString() } };
      }

      const previous = await tx.skillPackage.findFirst({
        where: { type, isActive: true },
        orderBy: { id: "desc" },
      });
      const now = new Date();
      await tx.skillPackage.updateMany({
        where: { type },
        data: { isActive: false },
      });
      await tx.skillPackage.update({
        where: { id: target.id },
        data: { isActive: true, activatedAt: now, updatedAt: now },
      });

      await writeLog(
        {
          userId: guard.actor.id,
          userName: guard.actor.displayName,
          action: "skill.activate",
          bizType: "SKILL",
          bizId: target.id,
          summary: `启用 Skill：${skillTypeMeta(type).shortLabel} · ${target.name} v${target.version}`,
          before: previous
            ? { packageId: previous.id, name: previous.name, version: previous.version }
            : null,
          after: {
            packageId: target.id,
            type,
            name: target.name,
            version: target.version,
            filePath: target.filePath,
          },
        },
        tx,
      );

      return { ok: true, data: { id: target.id.toString() } };
    });
  } catch (error) {
    console.error("[activateSkillPackage] 启用 Skill 失败", error);
    return { ok: false, error: "启用 Skill 失败，请稍后重试" };
  }
}

export async function resetDefaultSkill(input: {
  type: unknown;
  actorId: unknown;
}): Promise<ActionResult<{ id: string }>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;
  const type = validateType(input.type);
  if (!type) {
    return { ok: false, code: "INVALID_TYPE", error: "Skill 类型不合法" };
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const builtin = await tx.skillPackage.findUnique({
        where: { packageKey: `${DEFAULT_SKILL_PACKAGE_KEY_PREFIX}${type}` },
      });
      if (!builtin) {
        return {
          ok: false,
          code: "NO_DEFAULT",
          error: "该 Skill 没有系统内置默认配置",
        };
      }

      const previous = await tx.skillPackage.findFirst({
        where: { type, isActive: true },
        orderBy: { id: "desc" },
      });
      const now = new Date();
      await tx.skillPackage.updateMany({
        where: { type },
        data: { isActive: false },
      });
      await tx.skillPackage.update({
        where: { id: builtin.id },
        data: { isActive: true, activatedAt: now, updatedAt: now },
      });

      await writeLog(
        {
          userId: guard.actor.id,
          userName: guard.actor.displayName,
          action: "skill.reset_default",
          bizType: "SKILL",
          bizId: builtin.id,
          summary: `恢复默认 Skill：${skillTypeMeta(type).shortLabel}`,
          before: previous
            ? { packageId: previous.id, name: previous.name, version: previous.version }
            : null,
          after: {
            packageId: builtin.id,
            type,
            name: builtin.name,
            version: builtin.version,
          },
        },
        tx,
      );

      return { ok: true, data: { id: builtin.id.toString() } };
    });
  } catch (error) {
    console.error("[resetDefaultSkill] 恢复默认 Skill 失败", error);
    return { ok: false, error: "恢复默认失败，请稍后重试" };
  }
}
