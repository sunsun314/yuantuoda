"use server";

import type { Prisma } from "@prisma/client";

import { prisma } from "../db";
import { pickId, shanghaiYmd } from "../convert";
import { stringifyJson } from "../json";
import { nextDueFor } from "../flow";
import { mapNoticeDetail, mapNoticeListItem, normalizeRequirements, readParsed } from "../mappers";
import type {
  ActionResult,
  Classification,
  CreateCaseResult,
  IdInput,
  ListNoticesParams,
  ListResult,
  NoticeDetail,
  NoticeListItem,
  ParsedNotice,
  UpdateNoticeInput,
} from "../types";
import { resolveActor, writeLog } from "./log";
import { recommendSuppliersWithAi } from "./supplier";
import { generateInquiryChecklist } from "./inquiry";

const PROVINCE_SUFFIX = "0000";

/**
 * 标讯列表（标讯 = opportunity 表里尚未立项的记录，同一张表）。
 * filters: { keyword?, region?, stage?, page?, pageSize? }
 */
export async function listNotices(
  filters: ListNoticesParams = {},
): Promise<ActionResult<ListResult<NoticeListItem>>> {
  try {
    const page = Math.max(1, Math.trunc(Number(filters.page ?? 1)) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Math.trunc(Number(filters.pageSize ?? 20)) || 20),
    );

    const where: Prisma.OpportunityWhereInput = {};
    const and: Prisma.OpportunityWhereInput[] = [];
    const now = new Date();

    const deadline = filters.deadline ?? "ACTIVE";
    if (!["ACTIVE", "EXPIRED", "ALL"].includes(deadline)) {
      return { ok: false, code: "INVALID_INPUT", error: "截止状态取值不合法" };
    }
    if (deadline === "ACTIVE") {
      and.push({ OR: [{ bidDeadline: null }, { bidDeadline: { gt: now } }] });
    } else if (deadline === "EXPIRED") {
      where.bidDeadline = { lte: now };
    }

    const keyword = filters.keyword?.trim();
    if (keyword) {
      where.OR = [
        { title: { contains: keyword } },
        { externalId: { contains: keyword } },
        { projectCode: { contains: keyword } },
        { purchaser: { contains: keyword } },
      ];
    }

    const region = filters.region?.trim();
    if (region) {
      // 6 位城市码精确匹配；2 位省码 / 6 位省级码按省前缀匹配
      where.regionCode =
        region.length >= 6 && !region.endsWith(PROVINCE_SUFFIX)
          ? region
          : { startsWith: region.slice(0, 2) };
    }

    if (filters.source && filters.source !== "ALL") {
      where.source = filters.source;
    }

    if (filters.stage && filters.stage !== "ALL") {
      where.stage = filters.stage;
    }

    if (filters.classification && filters.classification !== "ALL") {
      const classification = filters.classification;
      if (!["SIMPLE", "COMPLEX", "UNKNOWN"].includes(classification)) {
        return { ok: false, code: "INVALID_INPUT", error: "AI 分类取值不合法" };
      }
      // parsed_json 由服务端 JSON.stringify 写入，键顺序稳定；这里按固定片段过滤，
      // 避免对 JSON 字符串做额外解析。
      and.push({
        parsedJson: { contains: `"classification":"${classification}"` },
      });
    }

    const screening = filters.screening ?? "ALL";
    if (screening !== "ALL") {
      if (!["PASSED", "FAILED"].includes(screening)) {
        return { ok: false, code: "INVALID_INPUT", error: "AI 筛选结果取值不合法" };
      }
      and.push({
        parsedJson: { contains: `"aiScreening":"${screening}"` },
      });
    }

    // AI 标讯只展示尚未立项的标讯；已立项记录继续在 AI执行 / AI成交反馈查看。
    // 注意：MySQL 中 NULL NOT LIKE 结果仍为 NULL，不能直接用 NOT (projectCode LIKE ...)，
    // 否则 projectCode 为空的标讯会被误排除。这里显式保留 NULL。
    and.push({
      OR: [
        { projectCode: null },
        { projectCode: { not: { startsWith: "BID-" } } },
      ],
    });
    and.push({
      OR: [
        { parsedJson: null },
        { NOT: { parsedJson: { contains: '"status":"PROJECT_CREATED"' } } },
      ],
    });

    if (and.length > 0) where.AND = and;

    const [total, rows] = await prisma.$transaction([
      prisma.opportunity.count({ where }),
      prisma.opportunity.findMany({
        where,
        orderBy: [{ isCore: "desc" }, { bidDeadline: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      ok: true,
      data: { items: rows.map(mapNoticeListItem), total },
    };
  } catch (error) {
    console.error("[listNotices] 查询标讯失败", error);
    return { ok: false, error: "标讯列表查询失败，请稍后重试" };
  }
}

/** 标讯详情：getNotice({ id }) */
export async function getNotice(
  input: { id: IdInput } | IdInput,
): Promise<ActionResult<NoticeDetail>> {
  try {
    const id = pickId(input, "id");
    if (id === null) {
      return { ok: false, code: "INVALID_ID", error: "标讯 ID 不合法" };
    }

    const row = await prisma.opportunity.findUnique({
      where: { id },
      include: { owner: true, _count: { select: { quotes: true } } },
    });
    if (!row) {
      return { ok: false, code: "NOT_FOUND", error: "标讯不存在或已被删除" };
    }

    return {
      ok: true,
      data: mapNoticeDetail(row, { quoteCount: row._count.quotes }),
    };
  } catch (error) {
    console.error("[getNotice] 查询标讯详情失败", error);
    return { ok: false, error: "标讯详情加载失败，请稍后重试" };
  }
}

/** 忽略标讯：ignoreNotice({ id }) */
export async function ignoreNotice(
  input: { id: IdInput } | IdInput,
): Promise<ActionResult<{ id: string }>> {
  const id = pickId(input, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "标讯 ID 不合法" };
  }

  try {
    const actor = await resolveActor(
      typeof input === "object" && input !== null
        ? (input as { actorId?: IdInput }).actorId
        : undefined,
    );

    return await prisma.$transaction(async (tx) => {
      const row = await tx.opportunity.findUnique({ where: { id } });
      if (!row) {
        return { ok: false, code: "NOT_FOUND", error: "标讯不存在或已被删除" };
      }

      const parsed = readParsed(row.parsedJson);
      if (parsed?.notice?.status === "PROJECT_CREATED") {
        return {
          ok: false,
          code: "ALREADY_PROJECTED",
          error: "该标讯已立项，不能忽略",
        };
      }
      if (parsed?.notice?.status === "IGNORED") {
        return { ok: true, data: { id: row.id.toString() } };
      }

      const now = new Date();
      const nextParsed: ParsedNotice = {
        ...(parsed ?? { classification: "UNKNOWN", fields: {}, missing: [] }),
        notice: {
          ...(parsed?.notice ?? {}),
          status: "IGNORED",
        },
      };
      await tx.opportunity.update({
        where: { id },
        data: { parsedJson: stringifyJson(nextParsed), updatedAt: now },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "notice.ignore",
          bizType: "OPPORTUNITY",
          bizId: row.id,
          summary: `忽略标讯 ${row.externalId ?? row.id}：${row.title}`,
          before: { noticeStatus: parsed?.notice?.status ?? "NEW" },
          after: { noticeStatus: "IGNORED" },
        },
        tx,
      );

      return { ok: true, data: { id: row.id.toString() } };
    });
  } catch (error) {
    console.error("[ignoreNotice] 忽略标讯失败", error);
    return { ok: false, error: "忽略标讯失败，请稍后重试" };
  }
}

const AI_CLASSIFICATION_LABEL: Record<Classification, string> = {
  SIMPLE: "简单",
  COMPLEX: "复杂",
  UNKNOWN: "未知",
};

/** 人工修改 AI 筛选结论与分类，并写入操作日志。 */
export async function updateNoticeAiStatus(input: {
  noticeId: IdInput;
  aiScreening: "PASSED" | "FAILED";
  classification: Classification;
  actorId?: IdInput;
}): Promise<ActionResult<{ noticeId: string }>> {
  const noticeId = pickId(input.noticeId, "noticeId");
  if (noticeId === null) {
    return { ok: false, code: "INVALID_ID", error: "标讯 ID 不合法" };
  }
  if (!["PASSED", "FAILED"].includes(input.aiScreening)) {
    return { ok: false, code: "INVALID_INPUT", error: "AI 筛选状态不合法" };
  }
  if (!["SIMPLE", "COMPLEX", "UNKNOWN"].includes(input.classification)) {
    return { ok: false, code: "INVALID_INPUT", error: "AI 分类不合法" };
  }

  try {
    const actor = await resolveActor(input.actorId);

    return await prisma.$transaction(async (tx) => {
      const row = await tx.opportunity.findUnique({ where: { id: noticeId } });
      if (!row) {
        return {
          ok: false,
          code: "NOT_FOUND",
          error: "标讯不存在或已被删除",
        };
      }

      const parsed = readParsed(row.parsedJson);
      const beforeClassification = parsed?.classification ?? "UNKNOWN";
      const beforeScreening =
        parsed?.aiScreening ??
        (beforeClassification !== "UNKNOWN" && (parsed?.confidence ?? 0) >= 0.7
          ? "PASSED"
          : "FAILED");
      const classificationChanged =
        beforeClassification !== input.classification;

      const nextParsed: ParsedNotice = {
        ...(parsed ?? { classification: "UNKNOWN", fields: {}, missing: [] }),
        classification: input.classification,
        aiScreening: input.aiScreening,
        // 人工调整后清除旧筛选理由，等待重新 AI 筛选
        screeningReason: undefined,
        screeningModel: undefined,
        screenedAt: undefined,
        screeningSource: undefined,
        ...(classificationChanged
          ? {
              classificationReason: `人工调整分类：${
                AI_CLASSIFICATION_LABEL[input.classification]
              }`,
            }
          : {}),
      };

      await tx.opportunity.update({
        where: { id: noticeId },
        data: {
          parsedJson: stringifyJson(nextParsed),
          updatedAt: new Date(),
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "notice.update_ai_status",
          bizType: "OPPORTUNITY",
          bizId: row.id,
          summary: `修改 AI 状态：${row.title}`,
          before: {
            aiScreening: beforeScreening,
            classification: beforeClassification,
          },
          after: {
            aiScreening: input.aiScreening,
            classification: input.classification,
          },
        },
        tx,
      );

      return {
        ok: true,
        data: { noticeId: String(row.id) },
      };
    });
  } catch (error) {
    console.error("[updateNoticeAiStatus] 修改 AI 状态失败", error);
    return { ok: false, error: "修改 AI 状态失败，请稍后重试" };
  }
}

/** BID-YYYYMMDD-0001；按当天已有商机编号顺延，事务内保证唯一。 */
async function nextCaseNo(tx: Prisma.TransactionClient): Promise<string> {
  const prefix = `BID-${shanghaiYmd()}-`;
  const existing = await tx.opportunity.findMany({
    where: { projectCode: { startsWith: prefix } },
    select: { projectCode: true },
  });
  const used = new Set(
    existing.map((row) => row.projectCode).filter((code): code is string => Boolean(code)),
  );
  let seq = existing.length + 1;
  let candidate = `${prefix}${String(seq).padStart(4, "0")}`;
  while (used.has(candidate)) {
    seq += 1;
    candidate = `${prefix}${String(seq).padStart(4, "0")}`;
  }
  return candidate;
}

/**
 * 标讯立项：createCaseFromNotice({ noticeId })
 * 立项不走审批流，直接创建商机：
 * - 生成商机编号写入 project_code；
 * - parsed_json.notice.status → PROJECT_CREATED；
 * - 阶段落 SHORTLISTED，负责人设为当前操作人。
 */
export async function createCaseFromNotice(
  input: { noticeId: IdInput; actorId?: IdInput } | IdInput,
): Promise<ActionResult<CreateCaseResult>> {
  const noticeId = pickId(input, "noticeId");
  if (noticeId === null) {
    return { ok: false, code: "INVALID_ID", error: "标讯 ID 不合法" };
  }

  try {
    const actor = await resolveActor(
      typeof input === "object" && input !== null
        ? (input as { actorId?: IdInput }).actorId
        : undefined,
    );

    const result = (await prisma.$transaction(async (tx) => {
      const row = await tx.opportunity.findUnique({ where: { id: noticeId } });
      if (!row) {
        return { ok: false, code: "NOT_FOUND", error: "标讯不存在或已被删除" };
      }

      const parsed = readParsed(row.parsedJson);
      if (
        parsed?.notice?.status === "PROJECT_CREATED" ||
        (row.projectCode && row.projectCode.startsWith("BID-"))
      ) {
        const caseNo =
          parsed?.notice?.caseNo ??
          (row.projectCode && row.projectCode.startsWith("BID-")
            ? row.projectCode
            : "");
        return {
          ok: true,
          data: {
            status: "APPROVED" as const,
            opportunityId: row.id.toString(),
            caseNo,
            created: false,
          },
        };
      }
      if (parsed?.notice?.status === "IGNORED") {
        return {
          ok: false,
          code: "NOTICE_IGNORED",
          error: "已忽略的标讯不能立项",
        };
      }

      const now = new Date();
      const caseNo = row.projectCode?.startsWith("BID-")
        ? row.projectCode
        : await nextCaseNo(tx);
      const baseParsed: ParsedNotice = parsed ?? {
        classification: "UNKNOWN",
        fields: {},
        missing: [],
      };
      const nextParsed: ParsedNotice = {
        ...baseParsed,
        notice: {
          ...(baseParsed.notice ?? {}),
          status: "PROJECT_CREATED",
          caseNo,
          convertedAt: now.toISOString(),
          convertedBy: actor.name,
        },
      };

      await tx.opportunity.update({
        where: { id: noticeId },
        data: {
          projectCode: caseNo,
          stage: "SHORTLISTED",
          ownerId: actor.id ?? row.ownerId,
          nextDueAt: nextDueFor("SHORTLISTED", now),
          parsedJson: stringifyJson(nextParsed),
          updatedAt: now,
        },
      });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "notice.create_case",
          bizType: "OPPORTUNITY",
          bizId: row.id,
          summary: `直接立项：${row.title}`,
          before: {
            stage: row.stage,
            projectCode: row.projectCode,
            noticeStatus: parsed?.notice?.status ?? "NEW",
          },
          after: {
            stage: "SHORTLISTED",
            projectCode: caseNo,
            noticeStatus: "PROJECT_CREATED",
          },
        },
        tx,
      );

      return {
        ok: true,
        data: {
          status: "APPROVED" as const,
          opportunityId: row.id.toString(),
          caseNo,
          created: true,
        },
      };
    })) as ActionResult<CreateCaseResult>;

    if (result.ok && result.data.created && result.data.opportunityId) {
      const opportunityId = result.data.opportunityId;
      const [recommendation, checklist] = await Promise.allSettled([
        recommendSuppliersWithAi({
          opportunityId,
          actorId: actor.id ?? undefined,
        }),
        generateInquiryChecklist({
          opportunityId,
          actorId: actor.id ?? undefined,
        }),
      ]);

      if (recommendation.status === "rejected") {
        console.warn("[createCaseFromNotice] 自动推荐供应商异常：", recommendation.reason);
      } else if (!recommendation.value.ok) {
        console.warn(
          "[createCaseFromNotice] 自动推荐供应商失败：",
          recommendation.value.error,
        );
      }

      if (checklist.status === "rejected") {
        console.warn("[createCaseFromNotice] 自动生成询价清单异常：", checklist.reason);
      } else if (!checklist.value.ok) {
        console.warn(
          "[createCaseFromNotice] 自动生成询价清单失败：",
          checklist.value.error,
        );
      }
    }

    return result;
  } catch (error) {
    console.error("[createCaseFromNotice] 立项失败", error);
    return { ok: false, error: "立项失败，请稍后重试" };
  }
}

// ------------------------------------------------------------
// 标讯详情人工编辑
// ------------------------------------------------------------

const CLASSIFICATION_VALUES: Classification[] = ["SIMPLE", "COMPLEX", "UNKNOWN"];

/**
 * updateNotice({ id, ... })
 * 用于 AI 识别失败或缺失时，人工补充/修正标讯基础字段、解析字段、需求行。
 * 只更新传入的字段；需求行传入空数组表示清空。
 */
export async function updateNotice(
  input: UpdateNoticeInput,
): Promise<ActionResult<{ id: string }>> {
  const id = pickId(input, "id");
  if (id === null) {
    return { ok: false, code: "INVALID_ID", error: "标讯 ID 不合法" };
  }
  if (input.title !== undefined && !input.title.trim()) {
    return { ok: false, code: "INVALID_INPUT", error: "标讯标题不能为空" };
  }
  if (
    input.budgetAmount !== undefined &&
    input.budgetAmount !== null &&
    (!Number.isFinite(input.budgetAmount) || input.budgetAmount < 0)
  ) {
    return { ok: false, code: "INVALID_INPUT", error: "预算金额必须是非负数字" };
  }
  if (
    input.classification !== undefined &&
    !CLASSIFICATION_VALUES.includes(input.classification)
  ) {
    return { ok: false, code: "INVALID_INPUT", error: "分类取值不合法" };
  }

  const dateFields: Array<{
    key: keyof Pick<
      UpdateNoticeInput,
      "publishAt" | "signupDeadline" | "bidDeadline" | "openAt"
    >;
    label: string;
  }> = [
    { key: "publishAt", label: "发布时间" },
    { key: "signupDeadline", label: "报名截止" },
    { key: "bidDeadline", label: "投标截止" },
    { key: "openAt", label: "开标时间" },
  ];

  const parsedDates: Record<string, Date | null | undefined> = {};
  for (const field of dateFields) {
    const raw = input[field.key];
    if (raw === undefined) continue;
    if (raw === null || !raw.trim()) {
      parsedDates[field.key] = null;
      continue;
    }
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        error: `${field.label}格式不正确`,
      };
    }
    parsedDates[field.key] = date;
  }

  try {
    const actor = await resolveActor(input.actorId);

    return await prisma.$transaction(async (tx) => {
      const row = await tx.opportunity.findUnique({ where: { id } });
      if (!row) {
        return { ok: false, code: "NOT_FOUND", error: "标讯不存在或已被删除" };
      }

      const beforeParsed = readParsed(row.parsedJson);
      const baseParsed: ParsedNotice = beforeParsed ?? {
        classification: "UNKNOWN",
        fields: {},
        missing: [],
      };

      const nextFields = {
        ...baseParsed.fields,
      } as Record<string, string | number | boolean | null | undefined>;
      if (input.fields) {
        for (const [key, value] of Object.entries(input.fields)) {
          if (value === null || value === undefined) {
            delete nextFields[key];
          } else {
            nextFields[key] = value;
          }
        }
      }

      let nextRequirements = baseParsed.requirements;
      if (input.requirements !== undefined) {
        const normalized = normalizeRequirements(input.requirements);
        if (input.requirements.length > 0 && normalized.length === 0) {
          return {
            ok: false,
            code: "INVALID_INPUT",
            error: "需求行缺少名称或规格，请补全后再保存",
          };
        }
        nextRequirements = normalized.map((line) => ({
          ...line,
          amount:
            line.unitPrice !== null && line.unitPrice !== undefined
              ? Math.round(line.unitPrice * line.qty * 100) / 100
              : (line.amount ?? null),
        }));
      }

      const nextParsed: ParsedNotice = {
        ...baseParsed,
        classification: input.classification ?? baseParsed.classification,
        classificationReason:
          input.classificationReason !== undefined
            ? input.classificationReason?.trim() || undefined
            : baseParsed.classificationReason,
        fields: nextFields as ParsedNotice["fields"],
        missing: input.missing ?? baseParsed.missing,
        requirements: nextRequirements,
      };

      const now = new Date();
      const data: Prisma.OpportunityUpdateInput = {
        parsedJson: stringifyJson(nextParsed),
        aiMissing: stringifyJson(nextParsed.missing),
        updatedAt: now,
      };

      if (input.title !== undefined) data.title = input.title.trim();
      if (input.projectCode !== undefined) {
        data.projectCode = input.projectCode?.trim() || null;
      }
      if (input.purchaser !== undefined) {
        data.purchaser = input.purchaser?.trim() || null;
      }
      if (input.agency !== undefined) {
        data.agency = input.agency?.trim() || null;
      }
      if (input.regionCode !== undefined) {
        data.regionCode = input.regionCode?.trim() || null;
      }
      if (input.categoryCode !== undefined) {
        data.categoryCode = input.categoryCode?.trim() || null;
      }
      if (input.budgetAmount !== undefined) {
        data.budgetAmount = input.budgetAmount;
      }
      if (input.depositRequired !== undefined) {
        data.depositRequired = input.depositRequired;
      }
      if (input.caRequired !== undefined) {
        data.caRequired = input.caRequired;
      }
      if (parsedDates.publishAt !== undefined) data.publishAt = parsedDates.publishAt;
      if (parsedDates.signupDeadline !== undefined) {
        data.signupDeadline = parsedDates.signupDeadline;
      }
      if (parsedDates.bidDeadline !== undefined) {
        data.bidDeadline = parsedDates.bidDeadline;
      }
      if (parsedDates.openAt !== undefined) data.openAt = parsedDates.openAt;

      await tx.opportunity.update({ where: { id }, data });

      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "notice.update",
          bizType: "OPPORTUNITY",
          bizId: row.id,
          summary: "人工修正标讯信息",
          before: {
            title: row.title,
            budgetAmount: row.budgetAmount,
            bidDeadline: row.bidDeadline?.toISOString() ?? null,
            parsed: beforeParsed?.fields ?? null,
            requirements: beforeParsed?.requirements ?? null,
          },
          after: {
            title: data.title ?? row.title,
            budgetAmount:
              input.budgetAmount !== undefined
                ? input.budgetAmount
                : row.budgetAmount,
            bidDeadline:
              parsedDates.bidDeadline !== undefined
                ? parsedDates.bidDeadline?.toISOString() ?? null
                : row.bidDeadline?.toISOString() ?? null,
            parsed: nextParsed.fields,
            requirements: nextParsed.requirements ?? null,
          },
        },
        tx,
      );

      return { ok: true, data: { id: row.id.toString() } };
    });
  } catch (error) {
    console.error("[updateNotice] 标讯人工编辑失败", error);
    return { ok: false, error: "标讯保存失败，请稍后重试" };
  }
}
