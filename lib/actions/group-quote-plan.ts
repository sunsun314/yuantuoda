"use server";

/**
 * 按物料组生成供应商组合方案。
 * 有模型时由模型挑选组合，失败时用规则方案。落地成本一律服务端重算。
 */
import { prisma } from "../db";
import { decimalToNumber, pickId } from "../convert";
import { chatJson, getDeepSeekConfig } from "../ai/deepseek";
import {
  GROUP_QUOTE_PLAN_SYSTEM_PROMPT,
  buildGroupQuotePlanPrompt,
} from "../ai/prompts/group-quote-plan";
import { groupLineAmount, readInquiryGroups } from "../group-quote";
import {
  normalizeGroupPlans,
  readGroupQuotePlans,
  rulePlanSet,
  type GroupPlanGroup,
  type GroupQuotePlanSet,
} from "../group-quote-plan";
import { stringifyJson } from "../json";
import { isCredentialExpired, readQuoteItems } from "../mappers";
import { systemPromptWithSkillRules } from "../skill-rules";
import type { ActionResult } from "../types";
import { resolveActor, writeLog } from "./log";

const EFFECTIVE_STATUSES = ["RECEIVED", "NORMALIZED"];

export async function getGroupQuotePlans(input: {
  opportunityId: unknown;
}): Promise<ActionResult<GroupQuotePlanSet | null>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  try {
    const row = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: { quoteAdviceJson: true },
    });
    if (!row) return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    return {
      ok: true,
      data: readGroupQuotePlans(row.quoteAdviceJson, opportunityId.toString()),
    };
  } catch (error) {
    console.error("[getGroupQuotePlans] 读取组合方案失败", error);
    return { ok: false, error: "组合方案加载失败，请稍后重试" };
  }
}

/**
 * 核实阶段投标负责人调整报价后使用：只按当前已录入报价生成每个物料组的可选项，
 * 不调用 AI 重新推荐，也不覆盖已保存的 quoteAdviceJson。
 */
export async function getGroupQuoteOptions(input: {
  opportunityId: unknown;
}): Promise<ActionResult<GroupQuotePlanSet>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  try {
    const opportunity = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: { id: true, inquiryGroupsJson: true },
    });
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }
    const groups = readInquiryGroups(opportunity.inquiryGroupsJson);
    if (groups.length === 0) {
      return { ok: false, code: "INVALID_INPUT", error: "这个商机没有按物料组询价" };
    }
    const rows = await prisma.supplierQuote.findMany({
      where: { opportunityId },
      include: { supplier: true },
    });
    const quotes = rows
      .filter(
        (row) =>
          EFFECTIVE_STATUSES.includes(row.status) &&
          !row.supplier.blacklisted &&
          row.supplier.status !== "BLACKLISTED",
      )
      .map((row) => ({
        id: row.id.toString(),
        supplierId: row.supplierId.toString(),
        supplierName: row.supplier.name,
        goodsCost: decimalToNumber(row.goodsCost) ?? 0,
        freightCost: decimalToNumber(row.freightCost) ?? 0,
        taxCost: decimalToNumber(row.taxCost) ?? 0,
        otherCost: decimalToNumber(row.otherCost) ?? 0,
        credentialExpired: isCredentialExpired(row.supplier.qualifications),
        items: readQuoteItems(row.items),
      }));
    const planGroups: GroupPlanGroup[] = groups.map((group) => ({
      groupId: group.groupId,
      groupName: group.groupName,
      options: quotes
        .map((quote) => ({
          quoteId: quote.id,
          supplierId: quote.supplierId,
          supplierName: quote.supplierName,
          amount: groupLineAmount(quote.items, group.groupId),
          credentialExpired: quote.credentialExpired,
        }))
        .filter((option) => option.amount > 0)
        .sort((a, b) => a.amount - b.amount),
    }));
    const missing = planGroups.filter((group) => group.options.length === 0);
    if (missing.length > 0) {
      return {
        ok: false,
        code: "NO_QUOTES",
        error: `这些物料组还没有已录入的单价：${missing.map((group) => group.groupName).join("、")}`,
      };
    }
    return {
      ok: true,
      data: {
        kind: "GROUP_PLANS",
        opportunityId: opportunity.id.toString(),
        summary: "按当前已录入报价生成组合选项（不重新调用 AI 推荐）",
        source: "RULE",
        model: null,
        generatedAt: new Date().toISOString(),
        groups: planGroups,
        plans: [],
      },
    };
  } catch (error) {
    console.error("[getGroupQuoteOptions] 读取报价组合选项失败", error);
    return { ok: false, error: "报价组合选项加载失败，请稍后重试" };
  }
}

export async function generateGroupQuotePlans(input: {
  opportunityId: unknown;
  actorId?: unknown;
}): Promise<ActionResult<GroupQuotePlanSet>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const [opportunity, actor] = await Promise.all([
      prisma.opportunity.findUnique({ where: { id: opportunityId } }),
      resolveActor(input.actorId),
    ]);
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }
    const groups = readInquiryGroups(opportunity.inquiryGroupsJson);
    if (groups.length === 0) {
      return { ok: false, code: "INVALID_INPUT", error: "这个商机没有按物料组询价" };
    }

    const rows = await prisma.supplierQuote.findMany({
      where: { opportunityId },
      include: { supplier: true },
    });
    const quotes = rows
      .filter(
        (row) =>
          EFFECTIVE_STATUSES.includes(row.status) &&
          !row.supplier.blacklisted &&
          row.supplier.status !== "BLACKLISTED",
      )
      .map((row) => ({
        id: row.id.toString(),
        supplierId: row.supplierId.toString(),
        supplierName: row.supplier.name,
        goodsCost: decimalToNumber(row.goodsCost) ?? 0,
        freightCost: decimalToNumber(row.freightCost) ?? 0,
        taxCost: decimalToNumber(row.taxCost) ?? 0,
        otherCost: decimalToNumber(row.otherCost) ?? 0,
        credentialExpired: isCredentialExpired(row.supplier.qualifications),
        items: readQuoteItems(row.items),
      }));

    const planGroups: GroupPlanGroup[] = groups.map((group) => ({
      groupId: group.groupId,
      groupName: group.groupName,
      options: quotes
        .map((quote) => ({
          quoteId: quote.id,
          supplierId: quote.supplierId,
          supplierName: quote.supplierName,
          amount: groupLineAmount(quote.items, group.groupId),
          credentialExpired: quote.credentialExpired,
        }))
        .filter((option) => option.amount > 0)
        .sort((a, b) => a.amount - b.amount),
    }));
    const missing = planGroups.filter((group) => group.options.length === 0);
    if (missing.length > 0) {
      return {
        ok: false,
        code: "NO_QUOTES",
        error: `这些物料组还没有已录入的单价：${missing.map((group) => group.groupName).join("、")}`,
      };
    }

    const generatedAt = new Date().toISOString();
    const fallback = rulePlanSet(
      groups,
      planGroups,
      quotes,
      opportunity.id.toString(),
      generatedAt,
    );
    let plans = fallback;
    const config = getDeepSeekConfig();
    if (config) {
      try {
        const systemPrompt = await systemPromptWithSkillRules(
          GROUP_QUOTE_PLAN_SYSTEM_PROMPT,
          "QUOTE_ADVICE",
        );
        const result = await chatJson({
          config,
          system: systemPrompt,
          user: buildGroupQuotePlanPrompt({
            title: opportunity.title,
            purchaser: opportunity.purchaser,
            groups: planGroups.map((group) => ({
              groupId: group.groupId,
              groupName: group.groupName,
              options: group.options.map((option) => ({
                quoteId: option.quoteId,
                supplierName: option.supplierName,
                amount: option.amount,
                credentialExpired: option.credentialExpired,
              })),
            })),
          }),
          timeoutMs: 40_000,
        });
        const normalized = normalizeGroupPlans(
          result.json,
          groups,
          planGroups,
          quotes,
          `deepseek:${config.model}`,
          opportunity.id.toString(),
          generatedAt,
        );
        if (normalized) plans = normalized;
      } catch (error) {
        console.warn(
          "[generateGroupQuotePlans] 使用规则方案：",
          error instanceof Error ? error.message.slice(0, 200) : error,
        );
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.opportunity.update({
        where: { id: opportunity.id },
        data: {
          quoteAdviceJson: stringifyJson(plans),
          quoteAdviceAt: new Date(generatedAt),
          quoteAdviceModel: plans.model ?? "rule:group-plans",
          updatedAt: new Date(),
        },
      });
      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "quote.advice",
          bizType: "OPPORTUNITY",
          bizId: opportunity.id,
          summary: `生成供应商组合：${plans.source === "AI" ? "AI" : "规则"} ${plans.plans.length} 套`,
          after: {
            source: plans.source,
            planCount: plans.plans.length,
            titles: plans.plans.map((plan) => plan.title),
          },
        },
        tx,
      );
    });

    return { ok: true, data: plans };
  } catch (error) {
    console.error("[generateGroupQuotePlans] 生成组合方案失败", error);
    return { ok: false, error: "供应商组合生成失败，请稍后重试" };
  }
}
