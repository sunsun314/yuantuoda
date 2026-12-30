/**
 * AI 异步解析 worker。
 *
 * 用法：
 *   npm run ai:worker        # 常驻轮询
 *   npm run ai:once          # 处理一个任务后退出
 *
 * 任务来源：爬虫入库后写入 ai_parse_job（PENDING）。
 * 处理流程：取 PDF/DOCX/XLSX → 本地提取文本 → DeepSeek 抽取 JSON → 回写 opportunity。
 * 未配置 DEEPSEEK_API_KEY 时不会消费任务，任务保持 PENDING。
 */
import { createHash } from "node:crypto";

import { prisma } from "../../lib/db";
import { stringifyJson } from "../../lib/json";
import { readFiles, readParsed } from "../../lib/mappers";
import type { ParsedFields, ParsedNotice } from "../../lib/types";
import { chatJson, getDeepSeekConfig, type DeepSeekConfig } from "../../lib/ai/deepseek";
import { systemPromptWithSkillRules } from "../../lib/skill-rules";
import { screenNotice } from "../../lib/actions/notice-screening";
import { classifyNotice } from "../../lib/actions/notice-classify";
import {
  extractScreeningSignals,
  mergeScreeningSignals,
} from "../../lib/screening-signals";
import { parseExtraction } from "./extract-document";
import {
  buildUserPrompt,
  PROMPT_VERSION,
  SYSTEM_PROMPT,
} from "../../lib/ai/prompts/document-extract";
import { extractDocumentText, isSupportedDocument } from "./document-text";
import { parseResponseDeadlineFromText } from "../../lib/crawl-publish-time";

const MAX_DOCUMENT_CHARS = 50_000;
const MAX_ATTEMPTS = 3;
const POLL_INTERVAL_MS = 5_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const FIELD_BY_LABEL: Record<string, keyof ParsedFields> = {
  投标截止时间: "bidDeadline",
  项目名称: "projectName",
  项目地点: "projectLocation",
  项目联系人: "contactName",
  项目联系电话: "contactPhone",
  供货周期: "shippingCycle",
  付款方式: "payment",
  付款周期: "paymentCycle",
  宽限期: "gracePeriod",
  是否提及竣工验收: "completionAcceptanceMentioned",
};

function parseDeadline(value: string | null | undefined): Date | null {
  if (!value?.trim()) return null;
  let normalized = value
    .trim()
    .replace(/年|月/g, "-")
    .replace(/日/g, " ")
    .replace(/时|点/g, ":")
    .replace(/分/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    normalized += "T23:59:59+08:00";
  } else {
    normalized = normalized.replace(" ", "T");
    if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized)) {
      normalized += "+08:00";
    }
  }
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? date : null;
}

function toShanghaiIso(date: Date): string {
  return new Date(date.getTime() + 8 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, "+08:00");
}

/** 平台/附件截止时间冲突时，优先采用合理的时间；不合理的旧模板日期不覆盖合理日期。 */
function resolveBidDeadline(input: {
  existing: Date | null;
  extracted: Date | null;
  reference: Date | null;
}): {
  deadline: Date | null;
  ignoredExtracted: boolean;
  usedExtracted: boolean;
} {
  const isReasonable = (date: Date | null): date is Date => {
    if (!date || !Number.isFinite(date.getTime())) return false;
    if (input.reference && date.getTime() < input.reference.getTime()) return false;
    return true;
  };
  const existing = isReasonable(input.existing) ? input.existing : null;
  const extracted = isReasonable(input.extracted) ? input.extracted : null;
  if (existing) {
    return {
      deadline: existing,
      ignoredExtracted:
        extracted !== null && extracted.getTime() !== existing.getTime(),
      usedExtracted: false,
    };
  }
  if (extracted) {
    return { deadline: extracted, ignoredExtracted: false, usedExtracted: true };
  }
  return { deadline: null, ignoredExtracted: Boolean(input.extracted), usedExtracted: false };
}

function reconcileMissing(
  labels: string[],
  fields: ParsedFields,
): string[] {
  return labels.filter((label) => {
    const key = FIELD_BY_LABEL[label];
    if (!key) return true;
    const value = fields[key];
    return value === null || value === undefined || value === "";
  });
}

function mergeFields(
  base: ParsedFields | undefined,
  incoming: ParsedFields,
): ParsedFields {
  const merged: ParsedFields = { ...(base ?? {}) };
  for (const [key, value] of Object.entries(incoming)) {
    if (key === "batch" || key === "specialNotes") continue;
    if (value === null || value === undefined || value === "") continue;
    // 保留爬虫从平台详情页解析出的正保证金，不被附件抽取的空值/0 覆盖
    if (
      key === "depositAmount" &&
      typeof value === "number" &&
      value <= 0 &&
      typeof merged.depositAmount === "number" &&
      merged.depositAmount > 0
    ) {
      continue;
    }
    if (
      key === "depositRequired" &&
      value === false &&
      typeof merged.depositAmount === "number" &&
      merged.depositAmount > 0
    ) {
      continue;
    }
    merged[key as keyof ParsedFields] = value as never;
  }
  return merged;
}

async function markJob(
  jobId: number,
  data: {
    status: string;
    error?: string | null;
    model?: string | null;
    promptVersion?: string | null;
    finishedAt?: Date | null;
  },
): Promise<void> {
  await prisma.aiParseJob.update({
    where: { id: jobId },
    data: {
      status: data.status,
      error: data.error ?? null,
      model: data.model ?? null,
      promptVersion: data.promptVersion ?? null,
      finishedAt: data.finishedAt ?? null,
    },
  });
}

/** 异步执行分类与筛选；无附件时使用标讯正文。 */
async function classifyAndScreenNotice(
  jobId: number,
  noticeId: number,
  documentText?: string,
): Promise<void> {
  try {
    const classified = await classifyNotice({
      noticeId,
      ...(documentText ? { documentText } : {}),
    });
    if (classified.ok) {
      console.log(
        `[ai:worker] #${jobId} AI 分类：${classified.data.classification}（${classified.data.source}）`,
      );
    } else {
      console.warn(`[ai:worker] #${jobId} AI 分类失败：${classified.error}`);
    }
  } catch (error) {
    console.warn("[ai:worker] AI 分类异常：", error);
  }

  try {
    const screened = await screenNotice({
      noticeId,
      ...(documentText ? { documentText } : {}),
    });
    if (screened.ok) {
      console.log(
        `[ai:worker] #${jobId} AI 筛选：${screened.data.status}（${screened.data.source}）`,
      );
    } else {
      console.warn(`[ai:worker] #${jobId} AI 筛选失败：${screened.error}`);
    }
  } catch (error) {
    console.warn("[ai:worker] AI 筛选异常：", error);
  }
}

async function processJob(
  job: {
    id: number;
    opportunityId: number;
    attempts: number;
    manualReparse?: boolean;
  },
  config: DeepSeekConfig,
): Promise<void> {
  const opportunity = await prisma.opportunity.findUnique({
    where: { id: job.opportunityId },
  });
  if (!opportunity) {
    await markJob(job.id, {
      status: "SKIPPED",
      error: "商机不存在",
      finishedAt: new Date(),
    });
    return;
  }

  const files = readFiles(opportunity.files);
  const supported = files.filter((file) => isSupportedDocument(file.path));
  const tenderFiles = supported.filter((file) => file.type === "TENDER");
  const documents = tenderFiles.length > 0 ? tenderFiles : supported;

  if (documents.length === 0) {
    // 无附件也进入异步处理：按正文完成分类和筛选后再结束任务。
    await classifyAndScreenNotice(job.id, opportunity.id);
    const now = new Date();
    await markJob(job.id, {
      status: "SUCCESS",
      error: null,
      model: config.model,
      promptVersion: PROMPT_VERSION,
      finishedAt: now,
    });
    console.log(
      `[ai:worker] #${job.id} 成功：${opportunity.title}（无附件，已按正文完成分类/筛选）`,
    );
    return;
  }

  const extractedDocuments: Array<{
    name: string;
    path: string;
    text: string;
    pages: number;
  }> = [];
  let pages = 0;

  for (const document of documents) {
    try {
      const extracted = await extractDocumentText(document.path);
      if (extracted.text.trim().length < 20) {
        console.warn(
          `[ai:worker] #${job.id} 附件文本过短，跳过：${document.name}`,
        );
        continue;
      }
      extractedDocuments.push({
        name: document.name,
        path: document.path,
        text: extracted.text,
        pages: extracted.pages,
      });
      pages += extracted.pages;
    } catch (error) {
      console.warn(
        `[ai:worker] #${job.id} 附件提取失败：${document.name}`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  if (extractedDocuments.length === 0) {
    // 附件无法提取文本时仍不能卡住分类/筛选，使用正文异步完成。
    await classifyAndScreenNotice(job.id, opportunity.id);
    await markJob(job.id, {
      status: "SKIPPED",
      error: "附件无法提取文本（可能是扫描件、旧版 .doc 或不支持的格式）",
      finishedAt: new Date(),
    });
    return;
  }

  const fullDocumentText = extractedDocuments
    .map((document) => `## 文件：${document.name}\n${document.text}`)
    .join("\n\n");
  const documentText = fullDocumentText.slice(0, MAX_DOCUMENT_CHARS);
  const systemPrompt = await systemPromptWithSkillRules(
    SYSTEM_PROMPT,
    "NOTICE_CLASSIFY",
  );
  const result = await chatJson({
    config,
    system: systemPrompt,
    user: buildUserPrompt(documentText),
  });

  const extracted = parseExtraction(result.json);
  const before = readParsed(opportunity.parsedJson);
  // 手动重新解析时使用本次抽取结果覆盖旧字段，避免旧的错误字段/需求残留
  const baseFields = job.manualReparse
    ? {
        ...mergeFields(undefined, extracted.fields),
        ...(before?.fields?.specialNotes
          ? { specialNotes: before.fields.specialNotes }
          : {}),
      }
    : mergeFields(before?.fields, extracted.fields);
  const mergedFields = mergeScreeningSignals(
    baseFields,
    extractScreeningSignals(documentText, baseFields),
  );
  const extractedDeadline = parseDeadline(mergedFields.bidDeadline);
  // 铁建云链详情页/文件下载页存在「响应截止时间」字段，作为平台侧截止时间兜底
  const platformDeadline =
    opportunity.bidDeadline ??
    parseResponseDeadlineFromText(opportunity.rawText);
  const resolvedDeadline = resolveBidDeadline({
    existing: platformDeadline,
    extracted: extractedDeadline,
    reference: opportunity.publishAt ?? opportunity.createdAt,
  });
  if (resolvedDeadline.ignoredExtracted && resolvedDeadline.deadline) {
    console.warn(
      `[ai:worker] #${job.id} 忽略与合理截止时间不一致的附件日期：${toShanghaiIso(resolvedDeadline.deadline)}`,
    );
  }
  mergedFields.bidDeadline = resolvedDeadline.deadline
    ? toShanghaiIso(resolvedDeadline.deadline)
    : null;
  const missingSource = job.manualReparse
    ? extracted.missing ?? []
    : extracted.missing && extracted.missing.length > 0
      ? extracted.missing
      : (before?.missing ?? []);
  const merged: ParsedNotice = {
    ...(job.manualReparse ? {} : before ?? {}),
    ...extracted,
    fields: mergedFields,
    requirements: job.manualReparse
      ? extracted.requirements ?? []
      : extracted.requirements && extracted.requirements.length > 0
        ? extracted.requirements
        : (before?.requirements ?? []),
    missing: reconcileMissing(missingSource, mergedFields),
    notice: before?.notice,
    model: `deepseek:${config.model}`,
    parsedAt: new Date().toISOString(),
  };

  const now = new Date();
  const inputHash = createHash("sha256").update(documentText).digest("hex");
  const bidDeadline = resolvedDeadline.deadline;

  await prisma.$transaction(async (tx) => {
    await tx.opportunity.update({
      where: { id: opportunity.id },
      data: {
        bidDeadline,
        depositRequired:
          mergedFields.depositAmount !== null && mergedFields.depositAmount !== undefined
            ? mergedFields.depositAmount > 0
            : mergedFields.depositRequired ?? opportunity.depositRequired,
        caRequired: mergedFields.caRequired ?? opportunity.caRequired,
        parsedJson: stringifyJson(merged),
        aiMissing: stringifyJson(merged.missing ?? []),
        parseConfidence: merged.confidence ?? null,
        parseModel: `deepseek:${config.model}`,
        parsedAt: now,
        updatedAt: now,
      },
    });

    await tx.aiParseJob.update({
      where: { id: job.id },
      data: {
        status: "SUCCESS",
        error: null,
        model: config.model,
        promptVersion: PROMPT_VERSION,
        finishedAt: now,
      },
    });

    await tx.aiRun.create({
      data: {
        taskType: "EXTRACT",
        model: config.model,
        promptVersion: PROMPT_VERSION,
        inputHash,
        inputRef: `opportunity:${opportunity.id};files:${extractedDocuments
          .map((document) => document.path)
          .join(",")};pages:${pages}`,
        outputJson: stringifyJson(extracted),
        confidence: merged.confidence ?? null,
        latencyMs: result.latencyMs,
        status: "SUCCESS",
        objectType: "OPPORTUNITY",
        objectId: opportunity.id.toString(),
        createdAt: now,
      },
    });

    await tx.operationLog.create({
      data: {
        userName: "AI解析任务",
        action: "ai.parse_document",
        bizType: "OPPORTUNITY",
        bizId: opportunity.id,
        summary: `DeepSeek 解析文档：${extractedDocuments
          .map((document) => document.name)
          .join("、")}`,
        afterJson: stringifyJson({
          model: config.model,
          confidence: merged.confidence,
          requirements: merged.requirements?.length ?? 0,
          missing: merged.missing,
        }),
        createdAt: now,
      },
    });
  });

  // 解析后先做独立的 AI 分类（复杂/简单），再执行 AI 筛选，
  // 避免只依赖文档抽取提示词里的 classification 字段。
  await classifyAndScreenNotice(
    job.id,
    opportunity.id,
    fullDocumentText.slice(0, 200_000),
  );

  console.log(
    `[ai:worker] #${job.id} 成功：${opportunity.title}（${pages} 页，置信度 ${merged.confidence ?? "-"}）`,
  );
}

async function claimJob(): Promise<{
  id: number;
  opportunityId: number;
  attempts: number;
  manualReparse: boolean;
} | null> {
  const candidate = await prisma.aiParseJob.findFirst({
    where: { status: "PENDING" },
    orderBy: { id: "asc" },
    select: { id: true, opportunityId: true, attempts: true, model: true },
  });
  if (!candidate) return null;

  const claimed = await prisma.aiParseJob.updateMany({
    where: { id: candidate.id, status: "PENDING" },
    data: { status: "RUNNING", startedAt: new Date(), attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return null;
  return {
    id: candidate.id,
    opportunityId: candidate.opportunityId,
    attempts: candidate.attempts + 1,
    manualReparse: candidate.model === "manual-reparse",
  };
}

async function main(): Promise<void> {
  const config = getDeepSeekConfig();
  if (!config) {
    console.log(
      "[ai:worker] 未配置 DEEPSEEK_API_KEY；任务保持 PENDING，配置后重新启动即可。",
    );
    return;
  }

  const once = process.argv.includes("--once");
  let stopping = false;
  process.on("SIGINT", () => {
    stopping = true;
    console.log("[ai:worker] 收到退出信号，当前任务完成后停止…");
  });

  while (!stopping) {
    const job = await claimJob();
    if (!job) {
      if (once) {
        console.log("[ai:worker] 没有待处理任务");
        break;
      }
      await sleep(POLL_INTERVAL_MS);
      continue;
    }

    try {
      await processJob(job, config);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[ai:worker] #${job.id} 失败：`, message);
      if (job.attempts < MAX_ATTEMPTS) {
        await markJob(job.id, {
          status: "PENDING",
          error: message.slice(0, 500),
        });
      } else {
        await markJob(job.id, {
          status: "FAILED",
          error: message.slice(0, 500),
          finishedAt: new Date(),
        });
      }
      await prisma.aiRun.create({
        data: {
          taskType: "EXTRACT",
          model: config.model,
          promptVersion: PROMPT_VERSION,
          inputRef: `opportunity:${job.opportunityId}`,
          status: "FAILED",
          error: message.slice(0, 1000),
          objectType: "OPPORTUNITY",
          objectId: job.opportunityId.toString(),
        },
      });
    }

    if (once) break;
  }

  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
