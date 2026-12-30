/**
 * DeepSeek OpenAI 兼容接口封装。
 * 只处理 JSON 输出，不把 API Key 写入日志。
 */

export interface DeepSeekConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export function getDeepSeekConfig(): DeepSeekConfig | null {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(
      /\/$/,
      "",
    ),
    model: process.env.DEEPSEEK_MODEL || "deepseek-chat",
  };
}

function stripCodeFence(content: string): string {
  const trimmed = content.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  return trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

export interface DeepSeekJsonResult {
  json: unknown;
  raw: string;
  latencyMs: number;
  usage: unknown;
}

export async function chatJson(params: {
  config: DeepSeekConfig;
  system: string;
  user: string;
  timeoutMs?: number;
  /** 单次回复最大输出 token，默认 4096 */
  maxTokens?: number;
}): Promise<DeepSeekJsonResult> {
  const startedAt = Date.now();
  const response = await fetch(`${params.config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.config.apiKey}`,
    },
    body: JSON.stringify({
      model: params.config.model,
      temperature: 0.1,
      max_tokens: params.maxTokens ?? 4096,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: params.system },
        { role: "user", content: params.user },
      ],
    }),
    signal: AbortSignal.timeout(params.timeoutMs ?? 180_000),
  });

  const rawText = await response.text();
  if (!response.ok) {
    throw new Error(
      `DeepSeek 请求失败（HTTP ${response.status}）：${rawText.slice(0, 300)}`,
    );
  }

  let payload: {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: unknown;
  };
  try {
    payload = JSON.parse(rawText);
  } catch {
    throw new Error("DeepSeek 返回的不是合法 JSON");
  }

  const content = payload.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("DeepSeek 返回内容为空");
  }

  const cleaned = stripCodeFence(content);
  let json: unknown;
  try {
    json = JSON.parse(cleaned);
  } catch {
    throw new Error("DeepSeek 输出无法解析为 JSON");
  }

  return {
    json,
    raw: cleaned,
    latencyMs: Date.now() - startedAt,
    usage: payload.usage ?? null,
  };
}
