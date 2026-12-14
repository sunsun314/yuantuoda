import { parseJson } from "./json";

export interface MarginAdvice {
  marginPercent: number;
  reason: string;
  source: "AI" | "RULE";
  model: string | null;
  generatedAt: string;
  skillName: string | null;
}

export function clampMarginPercent(value: unknown): number | null {
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  const percent = num > 0 && num <= 0.9 ? num * 100 : num;
  if (percent < 0 || percent > 90) return null;
  return Math.round(percent * 10) / 10;
}

export function readMarginAdvice(raw: string | null | undefined): MarginAdvice | null {
  const value = parseJson<Partial<MarginAdvice> | null>(raw, null);
  const marginPercent = clampMarginPercent(value?.marginPercent);
  if (!value || marginPercent === null || typeof value.reason !== "string" || !value.reason.trim()) {
    return null;
  }
  return {
    marginPercent,
    reason: value.reason.trim(),
    source: value.source === "AI" ? "AI" : "RULE",
    model: typeof value.model === "string" ? value.model : null,
    generatedAt: typeof value.generatedAt === "string" ? value.generatedAt : new Date().toISOString(),
    skillName: typeof value.skillName === "string" ? value.skillName : null,
  };
}
