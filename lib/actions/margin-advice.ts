"use server";

/**
 * 目标毛利率推荐：读取招标事实，并加载「毛利率推荐」Skill 的当前规则。
 * 模型不可用或输出无效时，回落到规则基准 12%。
 */
import { prisma } from "../db";
import { categoryName, regionName } from "../dictionaries";
import { decimalToNumber, pickId } from "../convert";
import { chatJson, getDeepSeekConfig } from "../ai/deepseek";
import {
  MARGIN_ADVICE_SYSTEM_PROMPT,
  buildMarginAdvicePrompt,
  type MarginAdvicePromptInput,
} from "../ai/prompts/margin-advice";
import { readCostJson, DEFAULT_TARGET_MARGIN } from "../cost";
import { readGroupSelections } from "../group-quote";
import { stringifyJson } from "../json";
import { readMarginAdvice, clampMarginPercent, type MarginAdvice } from "../margin-advice";
import { readParsed } from "../mappers";
import { ensureBuiltinSkill } from "../skill-defaults";
import { loadActiveSkillRules, systemPromptWithSkillRules } from "../skill-rules";
import type { ActionResult } from "../types";
import { resolveActor, writeLog } from "./log";

function fallbackAdvice(skillName: string | null, reason: string): MarginAdvice {
  return {
    marginPercent: DEFAULT_TARGET_MARGIN * 100,
    reason,
    source: "RULE",
    model: null,
    generatedAt: new Date().toISOString(),
    skillName,
  };
}

function uniqueText(values: Array<string | null | undefined>): string | null {
  const items = values
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((item) => item.length > 0);
  const unique = [...new Set(items)];
  return unique.length > 0 ? unique.join("；") : null;
}

async function buildInput(opportunityId: number): Promise<MarginAdvicePromptInput | null> {
  const opportunity = await prisma.opportunity.findUnique({ where: { id: opportunityId } });
  if (!opportunity) return null;
  const parsed = readParsed(opportunity.parsedJson);
  const fields = parsed?.fields;
  const selections = readGroupSelections(opportunity.groupSelectionsJson);
  const quotes = await prisma.supplierQuote.findMany({
    where: { opportunityId },
    select: { id: true, paymentTerms: true, supplier: { select: { name: true } } },
  });
  const selectedIds = new Set(selections.map((item) => item.quoteId));
  const selectedQuotes = quotes.filter((quote) => selectedIds.has(quote.id.toString()));
  const paymentFromQuotes = selectedQuotes.map((quote) => quote.paymentTerms);
  const cost = readCostJson(opportunity.costJson);
  const product = uniqueText([
    categoryName(opportunity.categoryCode),
    fields?.product,
    ...selections.map((item) => item.groupName),
  ]);

  return {
    title: opportunity.title,
    projectCode: opportunity.projectCode,
    purchaser: opportunity.purchaser?.trim() || null,
    paymentCycle: uniqueText([fields?.paymentCycle, fields?.payment, ...paymentFromQuotes]),
    productType: product,
    location: uniqueText([fields?.projectLocation, regionName(opportunity.regionCode)]),
    suppliers:
      selections.length > 0
        ? selections.map((item) => ({
            groupName: item.groupName,
            supplierName: item.supplierName,
            amount: item.amount,
          }))
        : selectedQuotes.map((quote) => ({
            groupName: "整单",
            supplierName: quote.supplier.name,
            amount: null,
          })),
    budgetAmount: decimalToNumber(opportunity.budgetAmount),
    landedCost: cost?.landedCost ?? decimalToNumber(opportunity.bidPrice),
  };
}

async function saveAdvice(opportunityId: number, advice: MarginAdvice) {
  await prisma.opportunity.update({
    where: { id: opportunityId },
    data: {
      marginAdviceJson: stringifyJson(advice),
      marginAdviceAt: new Date(advice.generatedAt),
    },
  });
}

export async function getMarginAdvice(input: {
  opportunityId: unknown;
}): Promise<ActionResult<MarginAdvice | null>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }
  try {
    const row = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: { marginAdviceJson: true },
    });
    if (!row) return { ok: false, code: "NOT_FOUND", error: "商机不存在" };
    return { ok: true, data: readMarginAdvice(row.marginAdviceJson) };
  } catch (error) {
    console.error("[getMarginAdvice] 读取毛利率推荐失败", error);
    return { ok: false, error: "毛利率推荐加载失败，请稍后重试" };
  }
}

export async function generateMarginAdvice(input: {
  opportunityId: unknown;
  actorId?: unknown;
}): Promise<ActionResult<MarginAdvice>> {
  const opportunityId = pickId(input.opportunityId, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    await ensureBuiltinSkill("MARGIN_ADVICE");
    const [context, actor, skill] = await Promise.all([
      buildInput(opportunityId),
      resolveActor(input.actorId),
      loadActiveSkillRules("MARGIN_ADVICE"),
    ]);
    if (!context) return { ok: false, code: "NOT_FOUND", error: "商机不存在" };

    const skillName = skill ? `${skill.name} v${skill.version}` : null;
    let advice = fallbackAdvice(
      skillName,
      "模型暂不可用，按当前毛利率规则的基准值推荐 12%。",
    );
    const config = getDeepSeekConfig();
    if (config) {
      try {
        const systemPrompt = await systemPromptWithSkillRules(
          MARGIN_ADVICE_SYSTEM_PROMPT,
          "MARGIN_ADVICE",
        );
        const result = await chatJson({
          config,
          system: systemPrompt,
          user: buildMarginAdvicePrompt(context),
          timeoutMs: 40_000,
        });
        const json = result.json as { marginPercent?: unknown; reason?: unknown };
        const marginPercent = clampMarginPercent(json.marginPercent);
        const reason = typeof json.reason === "string" ? json.reason.trim() : "";
        if (marginPercent !== null && reason) {
          advice = {
            marginPercent,
            reason,
            source: "AI",
            model: `deepseek:${config.model}`,
            generatedAt: new Date().toISOString(),
            skillName,
          };
        }
      } catch (error) {
        console.error("[generateMarginAdvice] 模型推荐失败，改用 12%", error);
      }
    }

    await saveAdvice(opportunityId, advice);
    await writeLog({
      userId: actor.id,
      userName: actor.name,
      action: "margin.advice",
      bizType: "OPPORTUNITY",
      bizId: opportunityId,
      summary: `推荐目标毛利率 ${advice.marginPercent}%`,
      after: {
        marginPercent: advice.marginPercent,
        source: advice.source,
        skillName,
      },
    });
    return { ok: true, data: advice };
  } catch (error) {
    console.error("[generateMarginAdvice] 推荐失败", error);
    return { ok: false, error: "毛利率推荐失败，请稍后重试" };
  }
}
