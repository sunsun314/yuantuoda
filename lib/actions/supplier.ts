"use server";

import type { Supplier } from "@prisma/client";

import { prisma } from "../db";
import { decimalToNumber, pickId } from "../convert";
import { regionName, regionShortName } from "../dictionaries";
import { resolveCategoryName } from "../category-dict";
import {
  readParsed,
  readSupplierCategories,
  readSupplierPhotos,
  readSupplierQualifications,
  readSupplierRegions,
} from "../mappers";
import type {
  ActionResult,
  IdInput,
  MatchSuppliersInput,
  RecommendSuppliersWithAiInput,
  SupplierMatch,
} from "../types";
import { chatJson, getDeepSeekConfig } from "../ai/deepseek";
import {
  PROMPT_VERSION as SUPPLIER_RECOMMEND_PROMPT_VERSION,
  SUPPLIER_RECOMMEND_SYSTEM_PROMPT,
  buildSupplierRecommendPrompt,
  type SupplierRecommendCandidate,
  type SupplierRecommendContext,
} from "../ai/prompts/supplier-recommend";
import {
  assignSuppliersToGroups,
  buildFallbackSupplierRecommendation,
  normalizeAiSupplierRecommendation,
  type SupplierGroupAssignment,
  type SupplierRecommendation,
} from "../supplier-recommend";
import { systemPromptWithSkillRules } from "../skill-rules";
import { parseJson, stringifyJson } from "../json";
import {
  buildSupplierSourcingPlan,
  supplierMatchesSourcingLocation,
  supplierMatchesSourcingProduct,
  type SupplierSourcingItem,
} from "../supplier-sourcing";
import { resolveActor, writeLog } from "./log";
import { readMaterialTable } from "../material-table";
import { materialNameColumnIndex } from "../material-groups";
import type { SupplierRecommendGroup } from "../ai/prompts/supplier-recommend";

/** 匹配页最多展示的候选数量（契约要求 5~6 个）。 */
const MAX_CANDIDATES = 6;

/** 交给模型重排的候选上限。 */
const AI_CANDIDATE_LIMIT = 30;

/** AI 推荐超时，比询价/报价略长，候选更多。 */
const AI_TIMEOUT_MS = 45_000;

/** 供应商匹配 AI 调用使用的 Skill：规则1（供应商匹配）+ 规则2（商品来源匹配）。 */
const SUPPLIER_MATCH_SKILL = "SUPPLIER_MATCH" as const;
const SUPPLIER_SOURCE_MATCH_SKILL = "SUPPLIER_SOURCE_MATCH" as const;

/** 手机号 / 座机脱敏：保留前 3 位与后 4 位，中间用 ****。 */
function maskPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 7) {
    return `${digits.slice(0, 3)}****${digits.slice(-4)}`;
  }
  return "****";
}

function isExpired(expiresAt: string | null | undefined, now: number): boolean {
  if (!expiresAt) return false;
  const time = Date.parse(expiresAt);
  return Number.isFinite(time) && time < now;
}

/** 只要有一条资质 expires_at 早于当前时间，就算资质过期。 */
function hasExpiredCredential(
  qualifications: ReturnType<typeof readSupplierQualifications>,
  now: number,
): boolean {
  return qualifications.some((item) => isExpired(item.expires_at, now));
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

interface ScoredSupplier {
  row: Supplier;
  match: SupplierMatch;
  categoryHit: boolean;
  regionHit: boolean;
  credentialExpired: boolean;
  photoCount: number;
}

/**
 * 规则打分：规则（Demo 版，确定性可复现）：
 * - 黑名单供应商不返回；
 * - 品类命中 +25，未命中 -15 并写入 missing；
 * - 覆盖目标地区 +15，未覆盖 -10 并写入 missing；
 * - 资质过期 -25 并标记 credentialExpired；
 * - 评分按 (rating-3)*5 加成，历史（报价 + 成交）最多加 10；
 * - 按 matchScore 降序。
 */
function scoreSuppliers(
  rows: Supplier[],
  targetCategory: string | null,
  targetRegion: string | null,
  categoryLabel: string,
  regionLabel: string,
  now: number,
  options: { ignoreBusinessLicenseExpiry?: boolean } = {},
): ScoredSupplier[] {
  const scored: ScoredSupplier[] = [];

  for (const row of rows) {
    const blacklisted = row.blacklisted || row.status === "BLACKLISTED";
    // 黑名单不进候选
    if (blacklisted) continue;

    const categoryList = readSupplierCategories(row.categories);
    const regionList = readSupplierRegions(row.regions);
    const qualifications = readSupplierQualifications(row.qualifications);

    const categoryCodes = categoryList.map((item) => item.code);
    const categoryHit = matchesCategory(categoryCodes, targetCategory);
    const regionHit = coversRegion(regionList, targetRegion);
    // 推荐场景可以忽略营业执照有效期；其他过期资质仍参与规则判断
    const credentialExpired = options.ignoreBusinessLicenseExpiry
      ? qualifications.some(
          (item) => item.type !== "BUSINESS_LICENSE" && isExpired(item.expires_at, now),
        )
      : hasExpiredCredential(qualifications, now);

    const reasons: string[] = [];
    const missing: string[] = [];
    let score = 40;

    if (targetCategory) {
      if (categoryHit) {
        score += 25;
        reasons.push(`品类匹配：${categoryLabel}`);
      } else {
        score -= 15;
        missing.push(`品类不覆盖：${categoryLabel}`);
      }
    }

    if (targetRegion) {
      if (regionHit) {
        score += 15;
        reasons.push(`覆盖${regionLabel}`);
      } else {
        score -= 10;
        missing.push(`不覆盖${regionLabel}`);
      }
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

    scored.push({
      row,
      categoryHit,
      regionHit,
      credentialExpired,
      photoCount: readSupplierPhotos(row.photos).length,
      match: {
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
      },
    });
  }

  scored.sort((a, b) => {
    if (b.match.matchScore !== a.match.matchScore) {
      return b.match.matchScore - a.match.matchScore;
    }
    const ratingDiff = (b.match.rating ?? 0) - (a.match.rating ?? 0);
    if (ratingDiff !== 0) return ratingDiff;
    return (a.match.supplierCode ?? "").localeCompare(b.match.supplierCode ?? "");
  });

  return scored;
}

/**
 * 供应商匹配：matchSuppliers({ opportunityId })
 *
 * 返回按规则分排序的前 6 家，黑名单已排除。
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
      select: {
        id: true,
        categoryCode: true,
        regionCode: true,
        parsedJson: true,
      },
    });
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const suppliers = await prisma.supplier.findMany({
      orderBy: [{ supplierCode: "asc" }, { id: "asc" }],
    });

    const targetCategory = opportunity.categoryCode;
    const targetRegion = opportunity.regionCode;
    const categoryLabel =
      (await resolveCategoryName(targetCategory)) ?? targetCategory ?? "目标品类";
    const regionLabel =
      regionShortName(targetRegion) ?? targetRegion ?? "目标地区";

    // 与 AI 推荐共用第一阶段：先按供应商选择依据圈定货品来源池，
    // 避免品类/地区为空时把全部供应商按编号取前 6 家。
    const parsed = readParsed(opportunity.parsedJson);
    const basisRows = await prisma.supplierSelectionBasis.findMany({
      select: { type: true, market: true, location: true, mainProducts: true },
    });
    const sourcing = buildSupplierSourcingPlan({
      requirements: parsed?.requirements ?? [],
      fallbackProduct: parsed?.fields?.product ?? null,
      projectLocation:
        parsed?.fields?.projectLocation ?? regionName(targetRegion) ?? null,
      basisRows,
    });
    const sourcePool = sourceCandidatePool(suppliers, sourcing);

    const scored = scoreSuppliers(
      sourcePool.pool,
      targetCategory,
      targetRegion,
      categoryLabel,
      regionLabel,
      Date.now(),
    );

    return {
      ok: true,
      data: scored.slice(0, MAX_CANDIDATES).map(({ row, match }) => {
        const sourcingLabel = sourcePool.labels.get(row.id);
        return sourcingLabel
          ? { ...match, reasons: [`来源：${sourcingLabel}`, ...match.reasons] }
          : match;
      }),
    };
  } catch (error) {
    console.error("[matchSuppliers] 供应商匹配失败", error);
    return { ok: false, error: "供应商匹配失败，请稍后重试" };
  }
}

function toCandidate(
  scored: ScoredSupplier,
  sourcingLabel?: string | null,
  matchedGroupIds: string[] = [],
): SupplierRecommendCandidate {
  const { row, match } = scored;
  return {
    supplierId: match.supplierId,
    name: match.name,
    hasDealHistory: row.dealCount > 0,
    coversDeliveryProvince: scored.regionHit,
    photoCount: scored.photoCount,
    categoryHit: scored.categoryHit,
    rating: match.rating,
    quoteCount: match.quoteCount,
    dealCount: match.dealCount,
    ruleScore: match.matchScore,
    missing: sourcingLabel
      ? match.missing.filter(
          (item) =>
            !item.startsWith("不覆盖") && !item.startsWith("品类不覆盖"),
        )
      : match.missing,
    sourcing: sourcingLabel ?? null,
    matchedProduct: sourcingLabel ?? null,
    matchedGroupIds,
  };
}

const MAX_RECOMMEND_GROUPS = 15;

function isPlaceholderGroupName(name: string): boolean {
  return /^第\s*\d+\s*组$/.test(name.trim());
}

/** 只使用产品明细里已保存的分组，不再把需求行或总推荐拆成组。 */
function groupsFromMaterialTable(
  materialTableJson: string | null,
): SupplierRecommendGroup[] {
  const table = readMaterialTable(materialTableJson);
  if (!table) return [];
  const nameIndex = materialNameColumnIndex(table.columns);
  return (table.groups ?? [])
    .filter((group) => group.rowIndexes.length > 0 && group.name.trim())
    .slice(0, MAX_RECOMMEND_GROUPS)
    .map((group) => {
      const materialNames = group.rowIndexes
        .map((index) => (nameIndex >= 0 ? table.rows[index]?.[nameIndex] ?? "" : ""))
        .map((value) => value.replace(/\s+/g, " ").trim())
        .filter(Boolean);
      const matchNames = [
        ...new Set(
          [...materialNames, group.name.trim()].filter(
            (name) => name && !isPlaceholderGroupName(name),
          ),
        ),
      ];
      return {
        groupId: group.id,
        name: group.name.trim(),
        rowCount: group.rowIndexes.length,
        matchNames,
      };
    });
}

function supplierMatchesGroup(
  supplier: {
    primaryCategory?: string | null;
    mainProducts?: string | null;
    supplyCategorySummary?: string | null;
  },
  group: SupplierRecommendGroup,
): boolean {
  const names = group.matchNames?.length ? group.matchNames : [group.name];
  return names.some((name) => supplierMatchesSourcingProduct(supplier, name));
}

/** 按第一阶段来源筛选第二阶段候选供应商。 */
function sourceCandidatePool(
  suppliers: Supplier[],
  sourcing: SupplierSourcingItem[],
): {
  pool: Supplier[];
  labels: Map<number, string>;
  note: string | null;
} {
  const labels = new Map<number, string>();
  const known = sourcing.filter(
    (item) => item.kind !== "UNKNOWN" && item.location,
  );
  if (known.length === 0) {
    return { pool: suppliers, labels, note: null };
  }

  const groups = known.map((item) => {
    const productRows = suppliers.filter((supplier) =>
      supplierMatchesSourcingProduct(supplier, item.product),
    );
    const locationRows = productRows.filter((supplier) =>
      supplierMatchesSourcingLocation(supplier, item.location),
    );
    return { item, productRows, locationRows };
  });

  // 只要有一个商品能按来源地找到供应商，就只使用来源地供应商；
  // 某个商品在来源地没有候选时，不再用全国 productRows 兜底，
  // 否则会出现“来源写广东、供应商却是天津/河北”的矛盾。
  const hasLocationMatch = groups.some((group) => group.locationRows.length > 0);
  const selected = new Map<number, Supplier>();
  for (const group of groups) {
    const { item, productRows, locationRows } = group;
    const chosen = hasLocationMatch ? locationRows : productRows;
    if (chosen.length === 0) continue;
    const label = `${item.product} → ${item.typeLabel}：${item.location}${
      item.market ? `（${item.market}）` : ""
    }`;
    for (const supplier of chosen) {
      selected.set(supplier.id, supplier);
      if (!labels.has(supplier.id)) labels.set(supplier.id, label);
    }
  }

  if (selected.size === 0) {
    return {
      pool: suppliers,
      labels,
      note: "来源地没有匹配供应商，第二阶段回退到全部供应商",
    };
  }

  return { pool: [...selected.values()], labels, note: null };
}

async function prepareRecommendContext(opportunityId: number): Promise<
  ActionResult<{ ctx: SupplierRecommendContext; title: string }>
> {
  const opportunity = await prisma.opportunity.findUnique({
    where: { id: opportunityId },
    select: {
      id: true,
      title: true,
      categoryCode: true,
      regionCode: true,
      parsedJson: true,
      materialTableJson: true,
    },
  });
  if (!opportunity) {
    return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
  }

  const recommendGroups = groupsFromMaterialTable(opportunity.materialTableJson);
  if (recommendGroups.length === 0) {
    return { ok: false, code: "NO_GROUPS", error: "请先在产品明细中保存分组" };
  }

  const suppliers = await prisma.supplier.findMany({
    orderBy: [{ supplierCode: "asc" }, { id: "asc" }],
  });
  const targetCategory = opportunity.categoryCode;
  const targetRegion = opportunity.regionCode;
  const categoryLabel =
    (await resolveCategoryName(targetCategory)) ?? targetCategory ?? "目标品类";
  const regionLabel = regionShortName(targetRegion) ?? targetRegion ?? "目标地区";
  const parsed = readParsed(opportunity.parsedJson);
  const basisRows = await prisma.supplierSelectionBasis.findMany({
    select: { type: true, market: true, location: true, mainProducts: true },
  });
  const sourcing = buildSupplierSourcingPlan({
    requirements: recommendGroups.flatMap((group) =>
      (group.matchNames?.length ? group.matchNames : [group.name]).map((name) => ({
        name,
      })),
    ),
    projectLocation:
      parsed?.fields?.projectLocation ?? regionName(targetRegion) ?? null,
    basisRows,
  });
  const sourcePool = sourceCandidatePool(suppliers, sourcing);
  const scored = scoreSuppliers(
    sourcePool.pool,
    targetCategory,
    targetRegion,
    categoryLabel,
    regionLabel,
    Date.now(),
    { ignoreBusinessLicenseExpiry: true },
  );
  if (scored.length === 0) {
    return { ok: false, code: "NO_CANDIDATES", error: "当前没有可推荐的供应商" };
  }

  const ctx: SupplierRecommendContext = {
    projectTitle: opportunity.title,
    categoryName: categoryLabel,
    regionName: regionLabel,
    sourcing,
    groups: recommendGroups,
    candidates: scored.slice(0, AI_CANDIDATE_LIMIT).map((item) => {
      const matchedGroupIds = recommendGroups
        .filter((group) => supplierMatchesGroup(item.row, group))
        .map((group) => group.groupId);
      return toCandidate(item, sourcePool.labels.get(item.row.id), matchedGroupIds);
    }),
  };
  return { ok: true, data: { ctx, title: opportunity.title } };
}

/**
 * AI 供应商推荐：recommendSuppliersWithAi({ opportunityId })
 *
 * 按已保存的物料组，每组从候选中指定一家，并保留该组的多家备选。
 */
export async function recommendSuppliersWithAi(
  input: RecommendSuppliersWithAiInput,
): Promise<ActionResult<SupplierRecommendation>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const prepared = await prepareRecommendContext(opportunityId);
    if (!prepared.ok) return prepared;
    const { ctx } = prepared.data;
    const opportunity = { id: opportunityId, title: prepared.data.title };

    const generatedAt = new Date();
    const config = getDeepSeekConfig();
    let recommendation: SupplierRecommendation | null = null;
    let aiError: string | null = null;

    if (config) {
      try {
        const matchPrompt = await systemPromptWithSkillRules(
          SUPPLIER_RECOMMEND_SYSTEM_PROMPT,
          SUPPLIER_MATCH_SKILL,
        );
        const systemPrompt = await systemPromptWithSkillRules(
          matchPrompt,
          SUPPLIER_SOURCE_MATCH_SKILL,
        );
        const result = await chatJson({
          config,
          system: systemPrompt,
          user: buildSupplierRecommendPrompt(ctx),
          timeoutMs: AI_TIMEOUT_MS,
        });
        recommendation = normalizeAiSupplierRecommendation(
          result.json,
          ctx,
          opportunity.id.toString(),
          `deepseek:${config.model}`,
          SUPPLIER_RECOMMEND_PROMPT_VERSION,
          generatedAt.toISOString(),
        );
        if (!recommendation) aiError = "模型输出缺少有效推荐";
      } catch (error) {
        aiError =
          error instanceof Error ? error.message.slice(0, 200) : "模型调用失败";
      }
    } else {
      aiError = "未配置 DEEPSEEK_API_KEY";
    }

    if (!recommendation) {
      console.warn("[recommendSuppliersWithAi] 使用规则兜底：", aiError);
      recommendation = buildFallbackSupplierRecommendation(
        ctx,
        opportunity.id.toString(),
        aiError ?? "模型未返回有效结果，已使用规则排序",
        generatedAt.toISOString(),
      );
    }

    try {
      await prisma.opportunity.update({
        where: { id: opportunity.id },
        data: {
          supplierRecommendationJson: stringifyJson(recommendation),
          supplierRecommendationAt: generatedAt,
          supplierRecommendationModel: recommendation.model,
        },
      });
    } catch (error) {
      console.warn("[recommendSuppliersWithAi] 保存推荐结果失败", error);
    }

    try {
      const actor = await resolveActor(input.actorId);
      await writeLog({
        userId: actor.id,
        userName: actor.name,
        action: "supplier.ai_recommend",
        bizType: "OPPORTUNITY",
        bizId: opportunity.id,
        summary: `生成供应商推荐：${recommendation.items.length} 家（${
          recommendation.source === "AI" ? "AI" : "规则兜底"
        }）`,
        after: {
          source: recommendation.source,
          model: recommendation.model,
          count: recommendation.items.length,
          candidateCount: ctx.candidates.length,
        },
      });
    } catch (error) {
      // 日志失败不影响推荐结果
      console.warn("[recommendSuppliersWithAi] 写操作日志失败：", error);
    }

    return { ok: true, data: recommendation };
  } catch (error) {
    console.error("[recommendSuppliersWithAi] 供应商推荐失败", error);
    return { ok: false, error: "供应商推荐失败，请稍后重试" };
  }
}


export interface GroupSupplierBoard {
  groups: SupplierGroupAssignment[];
  source: "AI" | "RULE" | null;
  summary: string | null;
  generatedAt: string | null;
}

/**
 * 按当前物料分组组织推荐名单。
 * 分组以产品明细里已保存的组为准；每组返回多家供应商，第一家为当前推荐。
 */
export async function getGroupSupplierBoard(input: {
  opportunityId: IdInput;
}): Promise<ActionResult<GroupSupplierBoard>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const prepared = await prepareRecommendContext(opportunityId);
    if (!prepared.ok) {
      if (prepared.code === "NO_GROUPS") {
        return {
          ok: true,
          data: { groups: [], source: null, summary: prepared.error, generatedAt: null },
        };
      }
      return prepared;
    }

    const saved = await getSupplierRecommendation({ opportunityId });
    const savedGroups = saved.ok ? saved.data?.groupAssignments ?? [] : [];
    const savedById = new Map(savedGroups.map((group) => [group.groupId, group]));
    const ruleGroups = assignSuppliersToGroups(
      prepared.data.ctx.groups,
      prepared.data.ctx.candidates,
    );
    const groups = ruleGroups.map((group) => {
      const savedGroup = savedById.get(group.groupId);
      if (!savedGroup || savedGroup.options.length < 2) return group;
      const options =
        savedGroup.options.length >= group.options.length ? savedGroup.options : group.options;
      const stillThere = options.some((option) => option.supplierId === savedGroup.supplierId);
      if (!stillThere) return group;
      return {
        ...group,
        supplierId: savedGroup.supplierId,
        name: savedGroup.name,
        reason: savedGroup.reason,
        risk: savedGroup.risk,
        options,
      };
    });
    const usedSaved = groups.some((group, index) => group !== ruleGroups[index]);

    return {
      ok: true,
      data: {
        groups,
        source: usedSaved && saved.ok ? saved.data?.source ?? "RULE" : "RULE",
        summary: `已按 ${groups.length} 个物料组分别列出推荐供应商。`,
        generatedAt: usedSaved && saved.ok ? saved.data?.generatedAt ?? null : null,
      },
    };
  } catch (error) {
    console.error("[getGroupSupplierBoard] 读取失败", error);
    return { ok: false, error: "物料组推荐加载失败，请稍后重试" };
  }
}

/** 读取已保存的供应商推荐结果（立项后自动生成）。 */
export async function getSupplierRecommendation(input: {
  opportunityId: IdInput;
}): Promise<ActionResult<SupplierRecommendation | null>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const row = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: {
        id: true,
        supplierRecommendationJson: true,
        supplierRecommendationAt: true,
      },
    });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }
    if (!row.supplierRecommendationJson) {
      return { ok: true, data: null };
    }

    const parsed = parseJson<SupplierRecommendation | null>(
      row.supplierRecommendationJson,
      null,
    );
    if (
      !parsed ||
      !Array.isArray(parsed.items) ||
      (parsed.source !== "AI" && parsed.source !== "RULE")
    ) {
      return { ok: true, data: null };
    }

    return {
      ok: true,
      data: {
        ...parsed,
        opportunityId: row.id.toString(),
        generatedAt:
          parsed.generatedAt ||
          row.supplierRecommendationAt?.toISOString() ||
          new Date().toISOString(),
      },
    };
  } catch (error) {
    console.error("[getSupplierRecommendation] 读取推荐失败", error);
    return { ok: false, error: "供应商推荐加载失败，请稍后重试" };
  }
}
