"use server";

/**
 * 公司资质信息管理（管理智能仓）：
 * - 列表 / 汇总 / 新增 / 编辑 / 删除；
 * - 仅负责人或管理员可维护；
 * - 有效期按「长期有效 / 有效 / 30 天内到期 / 已过期」派生，不单独存状态字段。
 */
import type { Prisma, CompanyQualification } from "@prisma/client";

import { prisma } from "../db";
import { pickId } from "../convert";
import {
  companyQualificationTypeName,
  isCompanyQualificationType,
} from "../dictionaries";
import type {
  ActionResult,
  CompanyQualificationItem,
  CompanyQualificationStatus,
  CompanyQualificationSummary,
  CompanyQualificationSummaryParams,
  CompanyQualificationValidity,
  CreateCompanyQualificationInput,
  DeleteCompanyQualificationInput,
  ListCompanyQualificationsParams,
  ListResult,
  UpdateCompanyQualificationInput,
} from "../types";
import { requireManager } from "../authz";
import { writeLog } from "./log";

const DAY = 86_400_000;
const EXPIRING_DAYS = 30;
const STATUSES: CompanyQualificationStatus[] = ["ACTIVE", "INACTIVE"];

function validityOf(
  expiresAt: Date | null,
  now: number,
): { validity: CompanyQualificationValidity; daysLeft: number | null } {
  if (!expiresAt) return { validity: "PERMANENT", daysLeft: null };
  const daysLeft = Math.ceil((expiresAt.getTime() - now) / DAY);
  if (daysLeft < 0) return { validity: "EXPIRED", daysLeft };
  if (daysLeft <= EXPIRING_DAYS) return { validity: "EXPIRING", daysLeft };
  return { validity: "VALID", daysLeft };
}

type QualificationWithCompany = CompanyQualification & {
  company: { name: string } | null;
};

function mapRow(row: QualificationWithCompany): CompanyQualificationItem {
  const { validity, daysLeft } = validityOf(row.expiresAt, Date.now());
  return {
    id: row.id.toString(),
    companyId: row.companyId === null ? null : row.companyId.toString(),
    companyName: row.company?.name ?? null,
    type: row.type,
    typeName: companyQualificationTypeName(row.type),
    name: row.name,
    number: row.number,
    issuer: row.issuer,
    issuedAt: row.issuedAt ? row.issuedAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    status: row.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
    validity,
    daysLeft,
    remark: row.remark,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function snapshot(row: CompanyQualification) {
  return {
    id: row.id,
    companyId: row.companyId,
    type: row.type,
    name: row.name,
    number: row.number,
    issuer: row.issuer,
    issuedAt: row.issuedAt ? row.issuedAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    status: row.status,
  };
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown, max: number): string | null {
  const trimmed = text(value);
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

function parseDate(value: unknown): Date | null | undefined {
  const raw = text(value);
  if (!raw) return null;
  const time = Date.parse(raw);
  if (!Number.isFinite(time)) return undefined;
  return new Date(time);
}

interface NormalizedFields {
  type: string;
  name: string;
  number: string | null;
  issuer: string | null;
  issuedAt: Date | null;
  expiresAt: Date | null;
  status: CompanyQualificationStatus;
  remark: string | null;
}

function normalizeFields(input: {
  type?: unknown;
  name?: unknown;
  number?: unknown;
  issuer?: unknown;
  issuedAt?: unknown;
  expiresAt?: unknown;
  status?: unknown;
  remark?: unknown;
}): { ok: true; data: NormalizedFields } | { ok: false; error: string } {
  if (!isCompanyQualificationType(input.type)) {
    return { ok: false, error: "请选择有效的资质类型" };
  }
  const name = text(input.name);
  if (!name) return { ok: false, error: "请填写资质名称" };
  if (name.length > 120) return { ok: false, error: "资质名称不能超过 120 字" };

  const issuedAt = parseDate(input.issuedAt);
  if (issuedAt === undefined) return { ok: false, error: "发证日期格式不正确" };
  const expiresAt = parseDate(input.expiresAt);
  if (expiresAt === undefined) return { ok: false, error: "有效期格式不正确" };
  if (issuedAt && expiresAt && issuedAt.getTime() > expiresAt.getTime()) {
    return { ok: false, error: "有效期不能早于发证日期" };
  }

  const rawStatus = text(input.status);
  const status: CompanyQualificationStatus = STATUSES.includes(
    rawStatus as CompanyQualificationStatus,
  )
    ? (rawStatus as CompanyQualificationStatus)
    : "ACTIVE";

  return {
    ok: true,
    data: {
      type: input.type,
      name,
      number: optionalText(input.number, 100),
      issuer: optionalText(input.issuer, 120),
      issuedAt,
      expiresAt,
      status,
      remark: optionalText(input.remark, 500),
    },
  };
}

export async function listCompanyQualifications(
  input: ListCompanyQualificationsParams,
): Promise<ActionResult<ListResult<CompanyQualificationItem>>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  try {
    const page = Math.max(1, Math.trunc(Number(input.page ?? 1)) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Math.trunc(Number(input.pageSize ?? 20)) || 20),
    );

    const where: Prisma.CompanyQualificationWhereInput = {};
    const companyId = pickId(input.companyId ?? null, "companyId");
    if (companyId !== null) where.companyId = companyId;
    const keyword = input.keyword?.trim();
    if (keyword) {
      where.OR = [
        { name: { contains: keyword } },
        { number: { contains: keyword } },
        { issuer: { contains: keyword } },
      ];
    }
    if (isCompanyQualificationType(input.type)) where.type = input.type;
    if (input.status === "ACTIVE" || input.status === "INACTIVE") {
      where.status = input.status;
    }

    const [total, rows] = await Promise.all([
      prisma.companyQualification.count({ where }),
      prisma.companyQualification.findMany({
        where,
        include: { company: { select: { name: true } } },
        orderBy: [
          { status: "asc" },
          { expiresAt: { sort: "asc", nulls: "last" } },
          { id: "desc" },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      ok: true,
      data: { items: rows.map(mapRow), total },
    };
  } catch (error) {
    console.error("[listCompanyQualifications] 加载失败", error);
    return { ok: false, error: "公司资质列表加载失败，请稍后重试" };
  }
}

export async function getCompanyQualificationSummary(
  input: CompanyQualificationSummaryParams,
): Promise<ActionResult<CompanyQualificationSummary>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  try {
    const now = new Date();
    const soon = new Date(now.getTime() + EXPIRING_DAYS * DAY);
    const companyId = pickId(input.companyId ?? null, "companyId");
    const base: Prisma.CompanyQualificationWhereInput =
      companyId === null ? {} : { companyId };
    const [total, active, permanent, expired, expiring, valid] = await Promise.all([
      prisma.companyQualification.count({ where: base }),
      prisma.companyQualification.count({ where: { ...base, status: "ACTIVE" } }),
      prisma.companyQualification.count({ where: { ...base, expiresAt: null } }),
      prisma.companyQualification.count({
        where: { ...base, expiresAt: { lt: now } },
      }),
      prisma.companyQualification.count({
        where: { ...base, expiresAt: { gte: now, lte: soon } },
      }),
      prisma.companyQualification.count({
        where: { ...base, expiresAt: { gt: soon } },
      }),
    ]);
    return { ok: true, data: { total, active, valid, expiring, expired, permanent } };
  } catch (error) {
    console.error("[getCompanyQualificationSummary] 汇总失败", error);
    return { ok: false, error: "公司资质汇总加载失败，请稍后重试" };
  }
}

export async function createCompanyQualification(
  input: CreateCompanyQualificationInput,
): Promise<ActionResult<CompanyQualificationItem>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const normalized = normalizeFields(input);
  if (!normalized.ok) return { ok: false, code: "INVALID_INPUT", error: normalized.error };

  const companyId = pickId(input.companyId, "companyId");
  if (companyId === null) {
    return { ok: false, code: "INVALID_INPUT", error: "请选择归属公司" };
  }

  try {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!company) {
      return { ok: false, code: "NOT_FOUND", error: "归属公司不存在或已被删除" };
    }

    const row = await prisma.companyQualification.create({
      data: { ...normalized.data, companyId, updatedAt: new Date() },
      include: { company: { select: { name: true } } },
    });

    await writeLog({
      userId: guard.actor.id,
      userName: guard.actor.displayName,
      action: "company_qualification.create",
      bizType: "SYSTEM",
      bizId: row.id,
      summary: `新增公司资质：${row.name}`,
      after: snapshot(row),
    });

    return { ok: true, data: mapRow(row) };
  } catch (error) {
    console.error("[createCompanyQualification] 新增失败", error);
    return { ok: false, error: "新增公司资质失败，请稍后重试" };
  }
}

export async function updateCompanyQualification(
  input: UpdateCompanyQualificationInput,
): Promise<ActionResult<CompanyQualificationItem>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const id = pickId(input, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "资质 ID 不合法" };
  }

  const normalized = normalizeFields(input);
  if (!normalized.ok) return { ok: false, code: "INVALID_INPUT", error: normalized.error };

  const companyId = pickId(input.companyId, "companyId");
  if (companyId === null) {
    return { ok: false, code: "INVALID_INPUT", error: "请选择归属公司" };
  }

  try {
    const before = await prisma.companyQualification.findUnique({ where: { id } });
    if (!before) {
      return { ok: false, code: "NOT_FOUND", error: "资质不存在或已被删除" };
    }
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!company) {
      return { ok: false, code: "NOT_FOUND", error: "归属公司不存在或已被删除" };
    }

    const row = await prisma.companyQualification.update({
      where: { id },
      data: { ...normalized.data, companyId, updatedAt: new Date() },
      include: { company: { select: { name: true } } },
    });

    await writeLog({
      userId: guard.actor.id,
      userName: guard.actor.displayName,
      action: "company_qualification.update",
      bizType: "SYSTEM",
      bizId: row.id,
      summary: `更新公司资质：${row.name}`,
      before: snapshot(before),
      after: snapshot(row),
    });

    return { ok: true, data: mapRow(row) };
  } catch (error) {
    console.error("[updateCompanyQualification] 更新失败", error);
    return { ok: false, error: "更新公司资质失败，请稍后重试" };
  }
}

export async function deleteCompanyQualification(
  input: DeleteCompanyQualificationInput,
): Promise<ActionResult<{ id: string }>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const id = pickId(input, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "资质 ID 不合法" };
  }

  try {
    const before = await prisma.companyQualification.findUnique({ where: { id } });
    if (!before) {
      return { ok: false, code: "NOT_FOUND", error: "资质不存在或已被删除" };
    }

    await prisma.companyQualification.delete({ where: { id } });

    await writeLog({
      userId: guard.actor.id,
      userName: guard.actor.displayName,
      action: "company_qualification.delete",
      bizType: "SYSTEM",
      bizId: before.id,
      summary: `删除公司资质：${before.name}`,
      before: snapshot(before),
    });

    return { ok: true, data: { id: before.id.toString() } };
  } catch (error) {
    console.error("[deleteCompanyQualification] 删除失败", error);
    return { ok: false, error: "删除公司资质失败，请稍后重试" };
  }
}
