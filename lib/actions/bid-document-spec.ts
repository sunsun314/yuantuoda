"use server";

/**
 * 招标文件格式解析：
 * - 从商机的招标文件中提取章节、报价表列、必交附件和提交要求；
 * - 只做格式识别，不生成正文、不计算报价；
 * - 结果保存到 opportunity.bidDocumentSpecJson。
 */
import { prisma } from "../db";
import { pickId } from "../convert";
import { readFiles } from "../mappers";
import { stringifyJson } from "../json";
import { chatJson, getDeepSeekConfig } from "../ai/deepseek";
import { systemPromptWithSkillRules } from "../skill-rules";
import { extractDocumentText, isSupportedDocument } from "../../scripts/ai/document-text";
import {
  PROMPT_VERSION,
  BID_DOCUMENT_SPEC_SYSTEM_PROMPT,
  buildBidDocumentSpecPrompt,
} from "../ai/prompts/bid-document-spec";
import {
  normalizeBidDocumentSpec,
  readBidDocumentSpec,
  type BidDocumentSpec,
} from "../bid-document-spec";
import type { ActionResult, IdInput } from "../types";
import { resolveActor, writeLog } from "./log";

const MAX_DOCUMENT_CHARS = 60_000;
const AI_TIMEOUT_MS = 120_000;

export async function extractBidDocumentSpec(input: {
  opportunityId: IdInput;
  actorId?: IdInput;
}): Promise<ActionResult<BidDocumentSpec>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  const config = getDeepSeekConfig();
  if (!config) {
    return {
      ok: false,
      code: "AI_NOT_CONFIGURED",
      error: "未配置 AI 模型密钥，无法解析招标文件格式",
    };
  }

  try {
    const opportunity = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: {
        id: true,
        title: true,
        projectCode: true,
        purchaser: true,
        files: true,
      },
    });
    if (!opportunity) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }

    const files = readFiles(opportunity.files).filter((file) =>
      isSupportedDocument(file.path),
    );
    const file =
      files.find((item) => item.type === "TENDER") ?? files[0] ?? null;
    if (!file) {
      return {
        ok: false,
        code: "NO_DOCUMENT",
        error: "当前商机没有可解析的招标文件（PDF / DOC / DOCX）",
      };
    }

    const extracted = await extractDocumentText(file.path);
    const documentText = extracted.text.trim();
    if (documentText.length < 80) {
      return {
        ok: false,
        code: "EMPTY_DOCUMENT",
        error: "招标文件没有提取到足够文本，可能是扫描件或加密文件",
      };
    }

    const systemPrompt = await systemPromptWithSkillRules(
      BID_DOCUMENT_SPEC_SYSTEM_PROMPT,
      "DOCUMENT_GENERATE",
    );
    const result = await chatJson({
      config,
      system: systemPrompt,
      user: buildBidDocumentSpecPrompt(
        {
          title: opportunity.title,
          projectCode: opportunity.projectCode,
          purchaser: opportunity.purchaser,
          fileName: file.name,
        },
        documentText.slice(0, MAX_DOCUMENT_CHARS),
      ),
      timeoutMs: AI_TIMEOUT_MS,
    });

    const generatedAt = new Date();
    const spec = normalizeBidDocumentSpec(result.json, opportunity.id.toString(), {
      sourceFile: file.name,
      model: `deepseek:${config.model}`,
      promptVersion: PROMPT_VERSION,
      generatedAt: generatedAt.toISOString(),
    });
    if (!spec) {
      return {
        ok: false,
        code: "INVALID_AI_OUTPUT",
        error: "AI 没有返回有效的章节或报价表结构，请重试",
      };
    }

    await prisma.opportunity.update({
      where: { id: opportunity.id },
      data: {
        bidDocumentSpecJson: stringifyJson(spec),
        bidDocumentSpecAt: generatedAt,
        bidDocumentSpecModel: `deepseek:${config.model}`,
        updatedAt: generatedAt,
      },
    });

    try {
      const actor = await resolveActor(input.actorId);
      await writeLog({
        userId: actor.id,
        userName: actor.name,
        action: "document.spec_extract",
        bizType: "OPPORTUNITY",
        bizId: opportunity.id,
        summary: `解析招标文件格式：${spec.chapters.length} 个章节`,
        after: {
          chapters: spec.chapters.length,
          quoteColumns: spec.quoteTable?.columns.length ?? 0,
          attachments: spec.requiredAttachments.length,
          model: spec.model,
        },
      });
    } catch (error) {
      console.warn("[extractBidDocumentSpec] 写日志失败", error);
    }

    return { ok: true, data: spec };
  } catch (error) {
    console.error("[extractBidDocumentSpec] 解析失败", error);
    return {
      ok: false,
      error: "招标文件格式解析失败，请稍后重试",
    };
  }
}

export async function getBidDocumentSpec(input: {
  opportunityId: IdInput;
}): Promise<ActionResult<BidDocumentSpec | null>> {
  const opportunityId = pickId(input, "opportunityId");
  if (opportunityId === null) {
    return { ok: false, code: "INVALID_ID", error: "商机 ID 不合法" };
  }

  try {
    const row = await prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: {
        id: true,
        bidDocumentSpecJson: true,
      },
    });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "商机不存在或已被删除" };
    }
    return {
      ok: true,
      data: readBidDocumentSpec(
        row.bidDocumentSpecJson,
        row.id.toString(),
      ),
    };
  } catch (error) {
    console.error("[getBidDocumentSpec] 读取失败", error);
    return { ok: false, error: "招标文件格式读取失败，请稍后重试" };
  }
}
