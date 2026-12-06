"use server";

/**
 * 供应商资质人工核验：
 * - 在匹配页弹窗浏览营业执照、厂区照片、完税证明、门头照后确认；
 * - 将 qualifications 中每项的 verified_at 更新为当前时间；
 * - 不改动有效期，过期状态仍由 expires_at 单独判断。
 */
import { prisma } from "../db";
import { pickId } from "../convert";
import { stringifyJson } from "../json";
import { readSupplierQualifications } from "../mappers";
import type { ActionResult } from "../types";
import { writeLog } from "./log";

export async function verifySupplierCredentials(input: {
  supplierId: unknown;
  actorId: unknown;
}): Promise<ActionResult<{ id: string; verifiedAt: string }>> {
  const supplierId = pickId(input.supplierId, "supplierId");
  const actorId = pickId(input.actorId, "actorId");
  if (supplierId === null) {
    return { ok: false, code: "INVALID_ID", error: "供应商 ID 不合法" };
  }

  try {
    const actor = actorId === null ? null : await prisma.user.findUnique({ where: { id: actorId } });
    if (actorId !== null && (!actor || actor.status !== 1)) {
      return { ok: false, code: "INVALID_ACTOR", error: "操作人不存在或已停用" };
    }

    const supplier = await prisma.supplier.findUnique({ where: { id: supplierId } });
    if (!supplier) {
      return { ok: false, code: "NOT_FOUND", error: "供应商不存在" };
    }

    const before = readSupplierQualifications(supplier.qualifications);
    if (before.length === 0) {
      return { ok: false, code: "NO_CREDENTIALS", error: "该供应商还没有登记资质材料" };
    }

    const now = new Date();
    const verifiedAt = now.toISOString();
    const after = before.map((item) => ({ ...item, verified_at: verifiedAt }));

    await prisma.$transaction(async (tx) => {
      await tx.supplier.update({
        where: { id: supplierId },
        data: {
          qualifications: stringifyJson(after),
          updatedAt: now,
        },
      });
      await writeLog(
        {
          userId: actor?.id ?? null,
          userName: actor?.displayName ?? "演示用户",
          action: "supplier.credentials_verified",
          bizType: "SUPPLIER",
          bizId: supplier.id,
          summary: `核验供应商 ${supplier.name} 的资质材料（${after.length} 项）`,
          before: before.map((item) => ({
            type: item.type,
            verified_at: item.verified_at ?? null,
          })),
          after: after.map((item) => ({
            type: item.type,
            verified_at: item.verified_at,
          })),
        },
        tx,
      );
    });

    return { ok: true, data: { id: supplier.id.toString(), verifiedAt } };
  } catch (error) {
    console.error("[verifySupplierCredentials] 资质核验失败", error);
    return { ok: false, error: "资质核验失败，请稍后重试" };
  }
}
