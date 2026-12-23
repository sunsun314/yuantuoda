"use server";

/**
 * 手动触发标讯附件重新解析：
 * - 创建新的 AI 解析任务（PENDING），由 ai worker 重新抽取 fields / requirements；
 * - 清空产品明细缓存，便于下次打开时基于新解析重新生成物料表；
 * - 支持查询本次任务状态，前端轮询完成后自动刷新页面。
 */
import { prisma } from "../db";
import { pickId } from "../convert";
import { readFiles } from "../mappers";
import { isSupportedDocument } from "../../scripts/ai/document-text";
import type { ActionResult, IdInput } from "../types";
import { resolveActor, writeLog } from "./log";

const MANUAL_REPARSE_MARKER = "manual-reparse";

export async function requestNoticeReparse(input: {
  noticeId: IdInput;
  actorId?: IdInput;
}): Promise<ActionResult<{ jobId: string; status: string; reused: boolean }>> {
  const noticeId = pickId(input, "noticeId");
  if (noticeId === null) {
    return { ok: false, code: "INVALID_ID", error: "标讯 ID 不合法" };
  }
  try {
    const row = await prisma.opportunity.findUnique({
      where: { id: noticeId },
      select: { id: true, title: true, files: true },
    });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "标讯不存在或已被删除" };
    }
    const supported = readFiles(row.files).filter((file) =>
      isSupportedDocument(file.path),
    );
    if (supported.length === 0) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        error: "该标讯没有可解析的 PDF / Word / Excel 附件",
      };
    }

    const active = await prisma.aiParseJob.findFirst({
      where: {
        opportunityId: row.id,
        status: { in: ["PENDING", "RUNNING"] },
      },
      orderBy: { id: "desc" },
      select: { id: true, status: true },
    });
    if (active) {
      return {
        ok: true,
        data: {
          jobId: active.id.toString(),
          status: active.status,
          reused: true,
        },
      };
    }

    const job = await prisma.$transaction(async (tx) => {
      const created = await tx.aiParseJob.create({
        data: {
          opportunityId: row.id,
          status: "PENDING",
          model: MANUAL_REPARSE_MARKER,
        },
        select: { id: true },
      });
      await tx.opportunity.update({
        where: { id: row.id },
        data: {
          materialTableJson: null,
          materialExtractionJson: null,
          materialTableAt: null,
          updatedAt: new Date(),
        },
      });
      return created;
    });

    try {
      const actor = await resolveActor(input.actorId);
      await writeLog({
        userId: actor.id,
        userName: actor.name,
        action: "notice.reparse",
        bizType: "OPPORTUNITY",
        bizId: row.id,
        summary: `提交重新解析任务 #${job.id}：${row.title.slice(0, 60)}`,
        after: { jobId: job.id },
      });
    } catch (error) {
      console.warn("[requestNoticeReparse] 写操作日志失败", error);
    }

    return {
      ok: true,
      data: { jobId: job.id.toString(), status: "PENDING", reused: false },
    };
  } catch (error) {
    console.error("[requestNoticeReparse] 提交失败", error);
    return { ok: false, error: "提交重新解析任务失败，请稍后重试" };
  }
}

export async function getNoticeReparseStatus(input: {
  noticeId: IdInput;
  jobId: IdInput;
}): Promise<
  ActionResult<{
    status: string;
    error: string | null;
    finishedAt: string | null;
  }>
> {
  const noticeId = pickId(input, "noticeId");
  const jobId = pickId(input, "jobId");
  if (noticeId === null || jobId === null) {
    return { ok: false, code: "INVALID_ID", error: "任务 ID 不合法" };
  }
  try {
    const job = await prisma.aiParseJob.findFirst({
      where: { id: jobId, opportunityId: noticeId },
      select: { status: true, error: true, finishedAt: true },
    });
    if (!job) {
      return { ok: false, code: "NOT_FOUND", error: "解析任务不存在" };
    }
    return {
      ok: true,
      data: {
        status: job.status,
        error: job.error,
        finishedAt: job.finishedAt ? job.finishedAt.toISOString() : null,
      },
    };
  } catch (error) {
    console.error("[getNoticeReparseStatus] 查询失败", error);
    return { ok: false, error: "查询解析任务状态失败" };
  }
}
