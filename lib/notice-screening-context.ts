/**
 * 标讯筛选上下文准备：
 * - 附件提取文本 <= 10000 字：直接使用原文；
 * - > 10000 字：保留付款/结算/质保/验收等关键条款原文，并对全文分块做结构化事实摘要；
 * - 摘要按文本 hash + Prompt 版本缓存，避免每次筛选重复调用模型。
 */
import { createHash } from "node:crypto";

import { chatJson, type DeepSeekConfig } from "./ai/deepseek";
import type { ScreeningContextCache } from "./types";

export const SCREENING_DIRECT_TEXT_LIMIT = 10_000;
export const SCREENING_CONTEXT_VERSION = "screening-context-v1";
const SUMMARY_CHUNK_CHARS = 16_000;
const SUMMARY_CHUNK_OVERLAP = 600;
const SUMMARY_CONCURRENCY = 2;
const MAX_KEY_CLAUSE_CHARS = 7_000;
const MAX_SUMMARY_CHARS = 4_000;
const MAX_PROMPT_CONTEXT_CHARS = 12_000;

const HIGH_PRIORITY_KEYWORDS = [
  "付款",
  "支付",
  "结算",
  "货款",
  "账期",
  "发票",
  "承兑",
  "银信",
  "质保",
  "质量保证金",
  "质保金",
  "宽限期",
  "延期",
  "顺延",
  "保证金",
  "标书费",
  "CA",
  "响应截止",
  "投标截止",
  "报价截止",
];

const LOW_PRIORITY_KEYWORDS = ["验收", "完工", "竣工", "交付"];

const SUMMARY_SYSTEM_PROMPT = `你是标讯文档事实摘要助手。请只对用户提供的一段标讯文档做事实压缩，不得推测、不得编造、不得补充输入中没有的信息。
严格输出 JSON，不要 Markdown、不要解释，格式固定为：
{"summary":"不超过500字的中文事实摘要"}

摘要必须优先保留以下事实，涉及数字、比例、期限、金额的表述必须原样保留：
1. 付款方式、付款节点、付款周期、宽限期、质保金、质保期
2. 投标保证金/标书费/CA 要求
3. 验收、完工、竣工相关约定
4. 响应/投标/报价截止时间
5. 供应商资格、地域、资质等特殊限制
如果本段没有上述信息，只概述本段涉及的采购内容和主要技术要求，不要输出无关内容。`;

function intervalMerge(intervals: Array<[number, number]>): Array<[number, number]> {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

function collectKeywordWindows(
  text: string,
  keywords: string[],
  budget: number,
): Array<[number, number]> {
  if (budget <= 0) return [];
  const windows: Array<[number, number]> = [];
  const windowBefore = 180;
  const windowAfter = 420;
  for (const keyword of keywords) {
    let from = 0;
    while (from < text.length) {
      const index = text.indexOf(keyword, from);
      if (index < 0) break;
      windows.push([
        Math.max(0, index - windowBefore),
        Math.min(text.length, index + keyword.length + windowAfter),
      ]);
      from = index + keyword.length;
    }
  }
  const merged = intervalMerge(windows);
  const selected: Array<[number, number]> = [];
  let used = 0;
  for (const [start, end] of merged) {
    if (used >= budget) break;
    const available = budget - used;
    const sliceEnd = Math.min(end, start + available);
    selected.push([start, sliceEnd]);
    used += sliceEnd - start;
  }
  return selected;
}

export function extractKeyClauseSnippets(text: string): string {
  const high = collectKeywordWindows(
    text,
    HIGH_PRIORITY_KEYWORDS,
    MAX_KEY_CLAUSE_CHARS,
  );
  const remaining = MAX_KEY_CLAUSE_CHARS - high.reduce((sum, [a, b]) => sum + (b - a), 0);
  const low = remaining > 0
    ? collectKeywordWindows(text, LOW_PRIORITY_KEYWORDS, remaining)
    : [];
  const all = intervalMerge([...high, ...low]);
  return all
    .map(([start, end]) => text.slice(start, end).replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n...\n")
    .slice(0, MAX_KEY_CLAUSE_CHARS);
}

export function extractPaymentClause(snippets: string): string | null {
  if (!snippets.trim()) return null;
  const match = /(结算和付款|货款支付方式|付款方式|付款周期|支付方式)/.exec(snippets);
  if (!match) return null;
  const start = Math.max(0, match.index - 80);
  return snippets.slice(start, start + 900).trim() || null;
}

function splitChunks(text: string): string[] {
  const chunks: string[] = [];
  const step = SUMMARY_CHUNK_CHARS - SUMMARY_CHUNK_OVERLAP;
  for (let start = 0; start < text.length; start += step) {
    const end = Math.min(text.length, start + SUMMARY_CHUNK_CHARS);
    const chunk = text.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= text.length) break;
  }
  return chunks;
}

async function summarizeChunk(
  config: DeepSeekConfig,
  chunk: string,
  index: number,
  total: number,
): Promise<string> {
  const result = await chatJson({
    config,
    system: SUMMARY_SYSTEM_PROMPT,
    user: `这是第 ${index + 1}/${total} 段标讯文档：\n\n${chunk}`,
    timeoutMs: 60_000,
    maxTokens: 1600,
  });
  const value = result.json as { summary?: unknown };
  const summary =
    typeof value.summary === "string" ? value.summary.trim() : "";
  return summary.slice(0, 900);
}

async function summarizeChunks(
  config: DeepSeekConfig,
  text: string,
): Promise<string | null> {
  const chunks = splitChunks(text);
  if (chunks.length === 0) return null;
  const results = new Array<string>(chunks.length).fill("");
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(SUMMARY_CONCURRENCY, chunks.length) },
    async () => {
      while (cursor < chunks.length) {
        const index = cursor;
        cursor += 1;
        try {
          results[index] = await summarizeChunk(
            config,
            chunks[index],
            index,
            chunks.length,
          );
        } catch (error) {
          console.warn(
            `[screening-context] 第 ${index + 1}/${chunks.length} 段摘要失败：`,
            error instanceof Error ? error.message : error,
          );
        }
      }
    },
  );
  await Promise.all(workers);
  const merged = results
    .map((item, index) => (item ? `${index + 1}. ${item}` : ""))
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_SUMMARY_CHARS);
  return merged || null;
}

export interface PreparedScreeningContext {
  promptText: string;
  keyClauses: string;
  summary: string | null;
  paymentClause: string | null;
  cache: ScreeningContextCache | null;
  fromCache: boolean;
}

export async function prepareScreeningContext(input: {
  documentText: string;
  config: DeepSeekConfig | null;
  existingCache?: ScreeningContextCache | null;
}): Promise<PreparedScreeningContext> {
  const text = input.documentText ?? "";
  if (text.length <= SCREENING_DIRECT_TEXT_LIMIT) {
    return {
      promptText: text,
      keyClauses: "",
      summary: null,
      paymentClause: null,
      cache: null,
      fromCache: false,
    };
  }

  const textHash = createHash("sha256").update(text).digest("hex");
  const existing = input.existingCache;
  if (
    existing &&
    existing.version === SCREENING_CONTEXT_VERSION &&
    existing.textHash === textHash &&
    existing.mode === "COMPRESSED"
  ) {
    return {
      promptText: buildPromptContext(existing.keyClauses ?? "", existing.summary ?? ""),
      keyClauses: existing.keyClauses ?? "",
      summary: existing.summary ?? "",
      paymentClause: existing.paymentClause ?? extractPaymentClause(existing.keyClauses ?? ""),
      cache: existing,
      fromCache: true,
    };
  }

  const keyClauses = extractKeyClauseSnippets(text);
  const paymentClause = extractPaymentClause(keyClauses);
  let summary: string | null = null;
  if (input.config) {
    summary = await summarizeChunks(input.config, text);
  }
  const promptText = buildPromptContext(keyClauses, summary ?? "");
  const cache: ScreeningContextCache | null = summary
    ? {
        version: SCREENING_CONTEXT_VERSION,
        textHash,
        sourceLength: text.length,
        mode: "COMPRESSED",
        keyClauses,
        summary,
        paymentClause,
        model: input.config ? `deepseek:${input.config.model}` : null,
        generatedAt: new Date().toISOString(),
      }
    : null;
  return {
    promptText,
    keyClauses,
    summary,
    paymentClause,
    cache,
    fromCache: false,
  };
}

function buildPromptContext(keyClauses: string, summary: string): string {
  const parts: string[] = [];
  if (keyClauses.trim()) {
    parts.push(`【关键条款原文摘录】\n${keyClauses.trim()}`);
  }
  if (summary.trim()) {
    parts.push(`【全文分块事实摘要】\n${summary.trim()}`);
  }
  return parts.join("\n\n").slice(0, MAX_PROMPT_CONTEXT_CHARS);
}
