"use server";

/**
 * 公司主体管理（管理智能仓）：
 * - 一个投标方可以维护多家公司；
 * - 每家公司维护基础信息、联系方式、地址与公司公章；
 * - 仅负责人或管理员可维护。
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
  ListCompanyOptionsParams,
  ListResult,
  UpdateCompanyInput,
  CompanyOption,
} from "../types";
import { requireManager } from "../authz";
import {
  normalizeStorageKey,
  removeStorageFile,
  storageUrl,
} from "../storage";
import { resolveActor, writeLog } from "./log";

const STATUSES: CompanyStatus[] = ["ACTIVE", "INACTIVE"];

function mapCompany(row: Company): CompanyItem {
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
    businessLicensePath: row.businessLicensePath,
    businessLicenseUrl: row.businessLicensePath
      ? storageUrl(row.businessLicensePath)
      : null,
    businessLicenseName: row.businessLicenseName,
    businessLicenseSize: row.businessLicenseSize,
    bankAccountPath: row.bankAccountPath,
    bankAccountUrl: row.bankAccountPath
      ? storageUrl(row.bankAccountPath)
      : null,
    bankAccountName: row.bankAccountName,
    bankAccountSize: row.bankAccountSize,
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
    businessLicensePath: row.businessLicensePath,
    bankAccountPath: row.bankAccountPath,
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
  businessLicensePath: string | null;
  businessLicenseName: string | null;
  businessLicenseSize: number | null;
  bankAccountPath: string | null;
  bankAccountName: string | null;
  bankAccountSize: number | null;
}

interface NormalizedCompanyImage {
  path: string | null;
  name: string | null;
  size: number | null;
}

function normalizeCompanyImage(
  pathValue: unknown,
  nameValue: unknown,
  sizeValue: unknown,
  prefix: string,
  label: string,
): { ok: true; data: NormalizedCompanyImage } | { ok: false; error: string } {
  const rawPath = text(pathValue);
  if (rawPath) {
    if (!new RegExp(`^(${prefix}|demo)/`).test(rawPath)) {
      return { ok: false, error: `${label}文件路径不合法` };
    }
    try {
      normalizeStorageKey(rawPath);
    } catch {
      return { ok: false, error: `${label}文件路径不合法` };
    }
  }

  const rawSize = Number(sizeValue);
  return {
    ok: true,
    data: {
      path: rawPath || null,
      name: rawPath ? optionalText(nameValue, 200) : null,
      size:
        rawPath && Number.isFinite(rawSize) && rawSize > 0
          ? Math.trunc(rawSize)
          : null,
    },
  };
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
  businessLicensePath?: unknown;
  businessLicenseName?: unknown;
  businessLicenseSize?: unknown;
  bankAccountPath?: unknown;
  bankAccountName?: unknown;
  bankAccountSize?: unknown;
}): { ok: true; data: NormalizedCompany } | { ok: false; error: string } {
  const name = text(input.name);
  if (!name) return { ok: false, error: "请填写公司名称" };
  if (name.length > 120) return { ok: false, error: "公司名称不能超过 120 字" };

  const rawStatus = text(input.status);
  const status: CompanyStatus = STATUSES.includes(rawStatus as CompanyStatus)
    ? (rawStatus as CompanyStatus)
    : "ACTIVE";

  const seal = normalizeCompanyImage(
    input.sealPath,
    input.sealName,
    input.sealSize,
    "company-seal",
    "公章",
  );
  if (!seal.ok) return seal;

  const businessLicense = normalizeCompanyImage(
    input.businessLicensePath,
    input.businessLicenseName,
    input.businessLicenseSize,
    "company-license",
    "营业执照",
  );
  if (!businessLicense.ok) return businessLicense;

  const bankAccount = normalizeCompanyImage(
    input.bankAccountPath,
    input.bankAccountName,
    input.bankAccountSize,
    "company-bank-account",
    "公司银行账户",
  );
  if (!bankAccount.ok) return bankAccount;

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
      sealPath: seal.data.path,
      sealName: seal.data.name,
      sealSize: seal.data.size,
      businessLicensePath: businessLicense.data.path,
      businessLicenseName: businessLicense.data.name,
      businessLicenseSize: businessLicense.data.size,
      bankAccountPath: bankAccount.data.path,
      bankAccountName: bankAccount.data.name,
      bankAccountSize: bankAccount.data.size,
    },
  };
}

/** 报价文件生成页面使用：所有启用公司，供业务员选择。 */
export async function listCompanyOptions(
  input: ListCompanyOptionsParams,
): Promise<ActionResult<CompanyOption[]>> {
  await resolveActor(input.actorId);

  try {
    const rows = await prisma.company.findMany({
      where: { status: "ACTIVE" },
      orderBy: [{ id: "asc" }],
      select: {
        id: true,
        name: true,
        shortName: true,
        creditCode: true,
        legalPerson: true,
        address: true,
        contactName: true,
        contactPhone: true,
        sealPath: true,
      },
    });

    return {
      ok: true,
      data: rows.map((row) => ({
        id: row.id.toString(),
        name: row.name,
        shortName: row.shortName,
        creditCode: row.creditCode,
        legalPerson: row.legalPerson,
        address: row.address,
        contactName: row.contactName,
        contactPhone: row.contactPhone,
        sealUrl: row.sealPath ? storageUrl(row.sealPath) : null,
      })),
    };
  } catch (error) {
    console.error("[listCompanyOptions] 加载失败", error);
    return { ok: false, error: "公司列表加载失败，请稍后重试" };
  }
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
        { contactName: { contains: keyword } },
      ];
    }
    if (input.status === "ACTIVE" || input.status === "INACTIVE") {
      where.status = input.status;
    }

    const [total, rows] = await Promise.all([
      prisma.company.count({ where }),
      prisma.company.findMany({
        where,
        orderBy: [{ status: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return { ok: true, data: { items: rows.map(mapCompany), total } };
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

    return { ok: true, data: mapCompany(row) };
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

    const replacedImages = [
      [before.sealPath, row.sealPath, "company-seal/"],
      [before.businessLicensePath, row.businessLicensePath, "company-license/"],
      [before.bankAccountPath, row.bankAccountPath, "company-bank-account/"],
    ] as const;
    for (const [beforePath, afterPath, prefix] of replacedImages) {
      if (beforePath && beforePath !== afterPath && beforePath.startsWith(prefix)) {
        await removeStorageFile(beforePath).catch(() => undefined);
      }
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

    return { ok: true, data: mapCompany(row) };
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
    const before = await prisma.company.findUnique({ where: { id } });
    if (!before) {
      return { ok: false, code: "NOT_FOUND", error: "公司不存在或已被删除" };
    }

    await prisma.company.delete({ where: { id } });

    for (const [pathValue, prefix] of [
      [before.sealPath, "company-seal/"],
      [before.businessLicensePath, "company-license/"],
      [before.bankAccountPath, "company-bank-account/"],
    ] as const) {
      if (pathValue && pathValue.startsWith(prefix)) {
        await removeStorageFile(pathValue).catch(() => undefined);
      }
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
