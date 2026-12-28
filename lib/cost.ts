/**
 * 最终确认卡计算与存储形状。
 *
 * 最终确认卡存于 opportunity.cost_json（MySQL 下为 TEXT），
 * 金额计算只在服务端做，前端只拿 DTO 展示。
 */
import { parseJson } from "./json";

/** 默认目标毛利率 12% */
export const DEFAULT_TARGET_MARGIN = 0.12;
/** 目标毛利率上限（保证 1 - margin > 0） */
export const MAX_TARGET_MARGIN = 0.9;

/** cost_json 的存储形状（金额均为元，保留 2 位）。 */
export interface CostJson {
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  /** 落地成本 = 货值 + 运费 + 税费 + 其他 */
  landedCost: number;
  /** 目标毛利率 0 ~ 0.9 */
  targetMargin: number;
  /** 建议报价 = landedCost / (1 - targetMargin) */
  suggestedPrice: number;
  /** 签署时间 ISO 字符串；改金额后会清空 */
  signedAt: string | null;
  /** 签署人显示名 */
  signedBy: string | null;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 非负金额读取，非法值返回 fallback。 */
export function toMoney(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return round2(num);
}

export function isValidMargin(value: unknown): value is number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 && num <= MAX_TARGET_MARGIN;
}

export interface CostParts {
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
}

export function computeLandedCost(parts: CostParts): number {
  return round2(parts.goodsCost + parts.freightCost + parts.taxCost + parts.otherCost);
}

/** 建议报价 = 落地成本 / (1 - 毛利率)；margin 不在 0~0.9 时返回 0。 */
export function computeSuggestedPrice(landedCost: number, margin: number): number {
  if (!isValidMargin(margin)) return 0;
  if (landedCost <= 0) return 0;
  return round2(landedCost / (1 - margin));
}

/** 读取 cost_json；空值 / 结构不合法返回 null，避免脏数据直接进 DTO。 */
export function readCostJson(raw: string | null | undefined): CostJson | null {
  const parsed = parseJson<Partial<CostJson> | null>(raw, null);
  if (!parsed || typeof parsed !== "object") return null;

  const goodsCost = toMoney(parsed.goodsCost);
  const freightCost = toMoney(parsed.freightCost);
  const taxCost = toMoney(parsed.taxCost);
  const otherCost = toMoney(parsed.otherCost);
  const landedCost =
    typeof parsed.landedCost === "number" && Number.isFinite(parsed.landedCost)
      ? round2(parsed.landedCost)
      : computeLandedCost({ goodsCost, freightCost, taxCost, otherCost });
  const targetMargin = isValidMargin(parsed.targetMargin)
    ? round2(Number(parsed.targetMargin))
    : DEFAULT_TARGET_MARGIN;
  const suggestedPrice =
    typeof parsed.suggestedPrice === "number" && Number.isFinite(parsed.suggestedPrice)
      ? round2(parsed.suggestedPrice)
      : computeSuggestedPrice(landedCost, targetMargin);

  return {
    goodsCost,
    freightCost,
    taxCost,
    otherCost,
    landedCost,
    targetMargin,
    suggestedPrice,
    signedAt: typeof parsed.signedAt === "string" && parsed.signedAt ? parsed.signedAt : null,
    signedBy: typeof parsed.signedBy === "string" && parsed.signedBy ? parsed.signedBy : null,
  };
}

/** 由分项与毛利重算整张最终确认卡，保留签署信息（调用方决定是否清空）。 */
export function buildCostJson(
  parts: CostParts,
  targetMargin: number,
  signed: { signedAt: string | null; signedBy: string | null } = {
    signedAt: null,
    signedBy: null,
  },
): CostJson {
  const landedCost = computeLandedCost(parts);
  return {
    goodsCost: round2(parts.goodsCost),
    freightCost: round2(parts.freightCost),
    taxCost: round2(parts.taxCost),
    otherCost: round2(parts.otherCost),
    landedCost,
    targetMargin,
    suggestedPrice: computeSuggestedPrice(landedCost, targetMargin),
    signedAt: signed.signedAt,
    signedBy: signed.signedBy,
  };
}

/** 金额 / 毛利率是否与已存最终确认卡一致（用于判断签署是否需要失效）。 */
export function isSameCostInput(
  previous: CostJson | null,
  parts: CostParts,
  targetMargin: number,
): boolean {
  if (!previous) return false;
  const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
  return (
    same(previous.goodsCost, parts.goodsCost) &&
    same(previous.freightCost, parts.freightCost) &&
    same(previous.taxCost, parts.taxCost) &&
    same(previous.otherCost, parts.otherCost) &&
    same(previous.targetMargin, targetMargin)
  );
}
