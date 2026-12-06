"use server";

/**
 * 公司主体管理（管理智能仓）：
 * - 一个投标方可以维护多家公司，每家分别持有资质；
 * - 列表返回每家公司的资质数量、30 天内到期数、已过期数；
 * - 仅负责人或管理员可维护；
 * - 公司下仍有资质时不允许删除，避免资质悬空。
 */
import type { Company, Prisma } from "@prisma/client";

import { prisma } from "../db";
import { pickId } from "../convert";
import type {
  ActionResult,
  CompanyItem,
  CompanyStatus,
  CreateCompanyInput,
  DeleteCompanyInput,
  ListCompaniesParams,
  ListResult,
  UpdateCompanyInput,
} from "../types";
import { requireManager } from "../authz";
import {
  normalizeStorageKey,
  removeStorageFile,
  storageUrl,
} from "../storage";
import { writeLog } from "./log";

const DAY = 86_400_000;
const EXPIRING_DAYS = 30;
const STATUSES: CompanyStatus[] = ["ACTIVE", "INACTIVE"];

interface QualificationAggregate {
  total: number;
  expiring: number;
  expired: number;
}

function aggregateQualifications(
  rows: Array<{ companyId: number | null; expiresAt: Date | null }>,
  now: number,
): Map<number, QualificationAggregate> {
  const map = new Map<number, QualificationAggregate>();
  for (const row of rows) {
    if (row.companyId === null) continue;
    const agg = map.get(row.companyId) ?? { total: 0, expiring: 0, expired: 0 };
    agg.total += 1;
    if (row.expiresAt) {
      const daysLeft = Math.ceil((row.expiresAt.getTime() - now) / DAY);
      if (daysLeft < 0) agg.expired += 1;
      else if (daysLeft <= EXPIRING_DAYS) agg.expiring += 1;
    }
    map.set(row.companyId, agg);
  }
  return map;
}

function mapCompany(
  row: Company,
  agg: QualificationAggregate | undefined,
): CompanyItem {
  return {
    id: row.id.toString(),
    name: row.name,
    shortName: row.shortName,
    creditCode: row.creditCode,
    legalPerson: row.legalPerson,
    address: row.address,
    contactName: row.contactName,
    contactPhone: row.contactPhone,
    status: row.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
    remark: row.remark,
    sealPath: row.sealPath,
    sealUrl: row.sealPath ? storageUrl(row.sealPath) : null,
    sealName: row.sealName,
    sealSize: row.sealSize,
    qualificationCount: agg?.total ?? 0,
    expiringCount: agg?.expiring ?? 0,
    expiredCount: agg?.expired ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function snapshot(row: Company) {
  return {
    id: row.id,
    name: row.name,
    shortName: row.shortName,
    creditCode: row.creditCode,
    legalPerson: row.legalPerson,
    address: row.address,
    contactName: row.contactName,
    contactPhone: row.contactPhone,
    status: row.status,
    sealPath: row.sealPath,
  };
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown, max: number): string | null {
  const trimmed = text(value);
  return trimmed ? trimmed.slice(0, max) : null;
}

interface NormalizedCompany {
  name: string;
  shortName: string | null;
  creditCode: string | null;
  legalPerson: string | null;
  address: string | null;
  contactName: string | null;
  contactPhone: string | null;
  status: CompanyStatus;
  remark: string | null;
  sealPath: string | null;
  sealName: string | null;
  sealSize: number | null;
}

function normalizeCompany(input: {
  name?: unknown;
  shortName?: unknown;
  creditCode?: unknown;
  legalPerson?: unknown;
  address?: unknown;
  contactName?: unknown;
  contactPhone?: unknown;
  status?: unknown;
  remark?: unknown;
  sealPath?: unknown;
  sealName?: unknown;
  sealSize?: unknown;
}): { ok: true; data: NormalizedCompany } | { ok: false; error: string } {
  const name = text(input.name);
  if (!name) return { ok: false, error: "请填写公司名称" };
  if (name.length > 120) return { ok: false, error: "公司名称不能超过 120 字" };

  const rawStatus = text(input.status);
  const status: CompanyStatus = STATUSES.includes(rawStatus as CompanyStatus)
    ? (rawStatus as CompanyStatus)
    : "ACTIVE";

  const rawSealPath = text(input.sealPath);
  if (rawSealPath) {
    if (!/^(company-seal|demo)\//.test(rawSealPath)) {
      return { ok: false, error: "公章文件路径不合法" };
    }
    try {
      normalizeStorageKey(rawSealPath);
    } catch {
      return { ok: false, error: "公章文件路径不合法" };
    }
  }
  const sealSizeRaw = Number(input.sealSize);
  const sealSize =
    rawSealPath && Number.isFinite(sealSizeRaw) && sealSizeRaw > 0
      ? Math.trunc(sealSizeRaw)
      : null;

  return {
    ok: true,
    data: {
      name,
      shortName: optionalText(input.shortName, 60),
      creditCode: optionalText(input.creditCode, 64),
      legalPerson: optionalText(input.legalPerson, 60),
      address: optionalText(input.address, 200),
      contactName: optionalText(input.contactName, 60),
      contactPhone: optionalText(input.contactPhone, 40),
      status,
      remark: optionalText(input.remark, 500),
      sealPath: rawSealPath || null,
      sealName: rawSealPath ? optionalText(input.sealName, 200) : null,
      sealSize,
    },
  };
}

async function creditCodeTaken(
  creditCode: string | null,
  excludeId?: number,
): Promise<boolean> {
  if (!creditCode) return false;
  const row = await prisma.company.findUnique({ where: { creditCode } });
  return Boolean(row && row.id !== excludeId);
}

export async function listCompanies(
  input: ListCompaniesParams,
): Promise<ActionResult<ListResult<CompanyItem>>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  try {
    const page = Math.max(1, Math.trunc(Number(input.page ?? 1)) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Math.trunc(Number(input.pageSize ?? 50)) || 50),
    );

    const where: Prisma.CompanyWhereInput = {};
    const keyword = input.keyword?.trim();
    if (keyword) {
      where.OR = [
        { name: { contains: keyword } },
        { shortName: { contains: keyword } },
        { creditCode: { contains: keyword } },
      ];
    }
    if (input.status === "ACTIVE" || input.status === "INACTIVE") {
      where.status = input.status;
    }

    const [total, rows, qualificationRows] = await Promise.all([
      prisma.company.count({ where }),
      prisma.company.findMany({
        where,
        orderBy: [{ status: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.companyQualification.findMany({
        select: { companyId: true, expiresAt: true },
      }),
    ]);

    const aggregates = aggregateQualifications(qualificationRows, Date.now());

    return {
      ok: true,
      data: {
        items: rows.map((row) => mapCompany(row, aggregates.get(row.id))),
        total,
      },
    };
  } catch (error) {
    console.error("[listCompanies] 加载失败", error);
    return { ok: false, error: "公司列表加载失败，请稍后重试" };
  }
}

export async function createCompany(
  input: CreateCompanyInput,
): Promise<ActionResult<CompanyItem>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const normalized = normalizeCompany(input);
  if (!normalized.ok) return { ok: false, code: "INVALID_INPUT", error: normalized.error };

  try {
    if (await creditCodeTaken(normalized.data.creditCode)) {
      return { ok: false, code: "DUPLICATE", error: "统一社会信用代码已存在" };
    }

    const row = await prisma.company.create({
      data: { ...normalized.data, updatedAt: new Date() },
    });

    await writeLog({
      userId: guard.actor.id,
      userName: guard.actor.displayName,
      action: "company.create",
      bizType: "SYSTEM",
      bizId: row.id,
      summary: `新增公司：${row.name}`,
      after: snapshot(row),
    });

    return { ok: true, data: mapCompany(row, undefined) };
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      return { ok: false, code: "DUPLICATE", error: "统一社会信用代码已存在" };
    }
    console.error("[createCompany] 新增失败", error);
    return { ok: false, error: "新增公司失败，请稍后重试" };
  }
}

export async function updateCompany(
  input: UpdateCompanyInput,
): Promise<ActionResult<CompanyItem>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const id = pickId(input, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "公司 ID 不合法" };
  }

  const normalized = normalizeCompany(input);
  if (!normalized.ok) return { ok: false, code: "INVALID_INPUT", error: normalized.error };

  try {
    const before = await prisma.company.findUnique({ where: { id } });
    if (!before) {
      return { ok: false, code: "NOT_FOUND", error: "公司不存在或已被删除" };
    }
    if (await creditCodeTaken(normalized.data.creditCode, id)) {
      return { ok: false, code: "DUPLICATE", error: "统一社会信用代码已存在" };
    }

    const row = await prisma.company.update({
      where: { id },
      data: { ...normalized.data, updatedAt: new Date() },
    });

    if (
      before.sealPath &&
      before.sealPath !== row.sealPath &&
      before.sealPath.startsWith("company-seal/")
    ) {
      await removeStorageFile(before.sealPath).catch(() => undefined);
    }

    await writeLog({
      userId: guard.actor.id,
      userName: guard.actor.displayName,
      action: "company.update",
      bizType: "SYSTEM",
      bizId: row.id,
      summary: `更新公司：${row.name}`,
      before: snapshot(before),
      after: snapshot(row),
    });

    const qualificationRows = await prisma.companyQualification.findMany({
      where: { companyId: id },
      select: { companyId: true, expiresAt: true },
    });
    const aggregates = aggregateQualifications(qualificationRows, Date.now());

    return { ok: true, data: mapCompany(row, aggregates.get(row.id)) };
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      return { ok: false, code: "DUPLICATE", error: "统一社会信用代码已存在" };
    }
    console.error("[updateCompany] 更新失败", error);
    return { ok: false, error: "更新公司失败，请稍后重试" };
  }
}

export async function deleteCompany(
  input: DeleteCompanyInput,
): Promise<ActionResult<{ id: string }>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const id = pickId(input, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "公司 ID 不合法" };
  }

  try {
    const before = await prisma.company.findUnique({
      where: { id },
      include: { _count: { select: { qualifications: true } } },
    });
    if (!before) {
      return { ok: false, code: "NOT_FOUND", error: "公司不存在或已被删除" };
    }
    if (before._count.qualifications > 0) {
      return {
        ok: false,
        code: "HAS_QUALIFICATIONS",
        error: `该公司下还有 ${before._count.qualifications} 条资质，请先删除或调整归属`,
      };
    }

    await prisma.company.delete({ where: { id } });

    if (before.sealPath && before.sealPath.startsWith("company-seal/")) {
      await removeStorageFile(before.sealPath).catch(() => undefined);
    }

    await writeLog({
      userId: guard.actor.id,
      userName: guard.actor.displayName,
      action: "company.delete",
      bizType: "SYSTEM",
      bizId: before.id,
      summary: `删除公司：${before.name}`,
      before: snapshot(before),
    });

    return { ok: true, data: { id: before.id.toString() } };
  } catch (error) {
    console.error("[deleteCompany] 删除失败", error);
    return { ok: false, error: "删除公司失败，请稍后重试" };
  }
}
