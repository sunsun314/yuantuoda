"use server";

import { prisma } from "../db";
import { decimalToNumber, pickId } from "../convert";
import { categoryName, regionShortName } from "../dictionaries";
import {
  readSupplierCategories,
  readSupplierQualifications,
  readSupplierRegions,
} from "../mappers";
import type {
  ActionResult,
  MatchSuppliersInput,
  SupplierMatch,
} from "../types";

/** 匹配页最多展示的候选数量（契约要求 5~6 个）。 */
const MAX_CANDIDATES = 6;

/** 手机号 / 座机脱敏：保留前 3 位与后 4 位，中间用 ****。 */
function maskPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 7) {
    return `${digits.slice(0, 3)}****${digits.slice(-4)}`;
  }
  return "****";
}

/** 只要有一条资质 expires_at 早于当前时间，就算资质过期。 */
function hasExpiredCredential(
  qualifications: ReturnType<typeof readSupplierQualifications>,
  now: number,
): boolean {
  return qualifications.some((item) => {
    if (!item.expires_at) return false;
    const time = Date.parse(item.expires_at);
    return Number.isFinite(time) && time < now;
  });
}

/** 供应商品类是否覆盖商机品类（按 code 精确匹配）。 */
function matchesCategory(categoryCodes: string[], target: string | null): boolean {
  return Boolean(target && categoryCodes.includes(target));
}

/** 供应商地区是否覆盖目标地区：精确匹配，或覆盖目标省级码。 */
function coversRegion(regions: string[], target: string | null): boolean {
  if (!target) return false;
  if (regions.includes(target)) return true;
  return regions.includes(`${target.slice(0, 2)}0000`);
}

/**
 * 供应商匹配：matchSuppliers({ opportunityId })
 *
 * 规则（Demo 版，确定性可复现）：
 * - 黑名单供应商不返回；
 * - 品类命中 +25，未命中 -15 并写入 missing；
 * - 覆盖目标地区 +15，未覆盖 -10 并写入 missing；
 * - 资质过期 -25 并标记 credentialExpired；
 * - 评分按 (rating-3)*5 加成，历史（报价 + 成交）最多加 10；
 * - 按 matchScore 降序取前 6 个，reasons/missing 全中文。
 */
export async function matchSuppliers(
  input: MatchSuppliersInput,
): Promise<ActionResult<SupplierMatch[]>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const opportunity = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: { id: true, categoryCode: true, regionCode: true },
    });
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const suppliers = await prisma.supplier.findMany({
      orderBy: [{ supplierCode: "asc" }, { id: "asc" }],
    });

    const now = Date.now();
    const targetCategory = opportunity.categoryCode;
    const targetRegion = opportunity.regionCode;
    const categoryLabel =
      categoryName(targetCategory) ?? targetCategory ?? "目标品类";
    const regionLabel =
      regionShortName(targetRegion) ?? targetRegion ?? "目标地区";

    const matches: SupplierMatch[] = [];

    for (const row of suppliers) {
      const blacklisted = row.blacklisted || row.status === "BLACKLISTED";
      // 黑名单不进候选
      if (blacklisted) continue;

      const categoryList = readSupplierCategories(row.categories);
      const regionList = readSupplierRegions(row.regions);
      const qualifications = readSupplierQualifications(row.qualifications);

      const categoryCodes = categoryList.map((item) => item.code);
      const categoryHit = matchesCategory(categoryCodes, targetCategory);
      const regionHit = coversRegion(regionList, targetRegion);
      const credentialExpired = hasExpiredCredential(qualifications, now);

      const reasons: string[] = [];
      const missing: string[] = [];
      let score = 40;

      if (categoryHit) {
        score += 25;
        reasons.push(`品类匹配：${categoryLabel}`);
      } else {
        score -= 15;
        missing.push(`品类不覆盖：${categoryLabel}`);
      }

      if (regionHit) {
        score += 15;
        reasons.push(`覆盖${regionLabel}`);
      } else {
        score -= 10;
        missing.push(`不覆盖${regionLabel}`);
      }

      if (credentialExpired) {
        score -= 25;
        missing.push("资质已过期");
      } else if (qualifications.length > 0) {
        reasons.push("资质在有效期内");
      }

      const rating = decimalToNumber(row.rating);
      if (rating !== null) {
        score += Math.round((rating - 3) * 5);
        reasons.push(`综合评分 ${rating.toFixed(1)}`);
      }

      const historyBonus = Math.min(
        10,
        Math.max(0, row.quoteCount) + Math.round(Math.max(0, row.dealCount) * 0.5),
      );
      score += historyBonus;
      if (row.quoteCount > 0 || row.dealCount > 0) {
        reasons.push(`历史报价 ${row.quoteCount} 次 / 成交 ${row.dealCount} 次`);
      }

      matches.push({
        supplierId: row.id.toString(),
        supplierCode: row.supplierCode,
        name: row.name,
        categories: categoryList.map((item) => item.name || item.code),
        regions: regionList,
        contactPhoneMasked: maskPhone(row.contactPhone),
        rating,
        quoteCount: row.quoteCount,
        dealCount: row.dealCount,
        matchScore: Math.max(0, Math.min(100, Math.round(score))),
        reasons,
        missing,
        blacklisted,
        credentialExpired,
      });
    }

    matches.sort((a, b) => {
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      const ratingDiff = (b.rating ?? 0) - (a.rating ?? 0);
      if (ratingDiff !== 0) return ratingDiff;
      return (a.supplierCode ?? "").localeCompare(b.supplierCode ?? "");
    });

    return { ok: true, data: matches.slice(0, MAX_CANDIDATES) };
  } catch (error) {
    console.error("[matchSuppliers] 供应商匹配失败", error);
    return { ok: false, error: "供应商匹配失败，请稍后重试" };
  }
}
