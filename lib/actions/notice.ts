"use server";

import type { Prisma } from "@prisma/client";

import { prisma } from "../db";
import { decimalToNumber, parseShanghaiDayRange, pickId, shanghaiYmd } from "../convert";
import { stringifyJson } from "../json";
import { CRAWLER_SOURCE_OPTIONS } from "../dictionaries";
import { loadCategoryNameMap } from "../category-dict";
import {
  CLASSIFICATION_LABELS,
  PARSE_FIELD_LABELS,
  missingFromParsedFields,
  screeningStatusLabel,
  serializeParsedFields,
} from "../notice-display";
import { STAGES, isTerminal, nextDueFor, stageLabel } from "../flow";
import { splitTenderTitle } from "../tender-title";
import {
  mapNoticeDetail,
  mapNoticeListItem,
  normalizeRequirements,
  readNoticeStatus,
  readParsed,
} from "../mappers";
import { storageFileExists, storageUrl, toStorageKey } from "../storage";
import { requireNoticeRestore } from "../authz";
import type {
  ActionResult,
  Classification,
  CreateCaseResult,
  CreateManualNoticeInput,
  DemoFile,
  IdInput,
  ListNoticesParams,
  ListResult,
  NoticeDetail,
  NoticeListItem,
  ParsedNotice,
  RestoreVoidedNoticeInput,
  RestoreVoidedNoticeResult,
  Stage,
  UpdateNoticeInput,
} from "../types";
import { resolveActor, writeLog } from "./log";
import { recommendSuppliersWithAi } from "./supplier";
import { generateInquiryChecklist } from "./inquiry";

const PROVINCE_SUFFIX = "0000";

interface VoidInfo {
  voidedAt: string | null;
  voidReason: string | null;
}

/** 从操作日志读取 ABANDONED 标讯的最近作废时间与原因。 */
async function loadVoidInfo(ids: number[]): Promise<Map<number, VoidInfo>> {
  const result = new Map<number, VoidInfo>();
  if (ids.length === 0) return result;
  const logs = await prisma.operationLog.findMany({
    where: {
      bizType: "OPPORTUNITY",
      bizId: { in: ids },
      action: "opportunity.stage_change",
      afterJson: { contains: '"stage":"ABANDONED"' },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { bizId: true, createdAt: true, afterJson: true },
  });
  for (const log of logs) {
    if (log.bizId === null || result.has(log.bizId)) continue;
    let voidReason: string | null = null;
    try {
      const parsed = JSON.parse(log.afterJson ?? "null") as { reason?: unknown };
      if (typeof parsed?.reason === "string" && parsed.reason.trim()) {
        voidReason = parsed.reason.trim();
      }
    } catch {
      // 忽略脏日志
    }
    result.set(log.bizId, {
      voidedAt: log.createdAt.toISOString(),
      voidReason,
    });
  }
  return result;
}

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
    const scope = filters.scope ?? "ACTIVE";
    if (!["ACTIVE", "VOIDED", "ALL"].includes(scope)) {
      return { ok: false, code: "INVALID_INPUT", error: "标讯状态取值不合法" };
    }

    const expiredOnly = Boolean(filters.expiredOnly);
    // 正常标讯沿用截止筛选；已作废 / 全部标讯不受截止状态和日期窗口限制
    if (scope === "ACTIVE") {
      const deadline = expiredOnly ? "EXPIRED" : filters.deadline ?? "ACTIVE";
      if (!["ACTIVE", "EXPIRED", "ALL"].includes(deadline)) {
        return { ok: false, code: "INVALID_INPUT", error: "截止状态取值不合法" };
      }
      if (deadline === "ACTIVE") {
        and.push({ OR: [{ bidDeadline: null }, { bidDeadline: { gt: now } }] });
      }

      const dayRange = parseShanghaiDayRange(filters.deadlineFrom, filters.deadlineTo);
      if (!dayRange.ok) {
        return { ok: false, code: "INVALID_INPUT", error: dayRange.error };
      }

      const deadlineFilter: Prisma.DateTimeFilter = { ...dayRange.filter };
      if (deadline === "EXPIRED") deadlineFilter.lte = now;
      if (Object.keys(deadlineFilter).length > 0) {
        where.bidDeadline = deadlineFilter;
      }
    }
    if (expiredOnly && !where.bidDeadline) {
      where.bidDeadline = { lte: now };
    }

    const publishRange = parseShanghaiDayRange(
      filters.publishFrom,
      filters.publishTo,
    );
    if (!publishRange.ok) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        error: publishRange.error.replace(/^截止/g, "发布"),
      };
    }
    if (Object.keys(publishRange.filter).length > 0) {
      where.publishAt = publishRange.filter;
    }

    const keyword = filters.keyword?.trim();
    if (keyword) {
      where.OR = [
        { title: { contains: keyword } },
        { externalId: { contains: keyword } },
        { projectCode: { contains: keyword } },
        { tenderCode: { contains: keyword } },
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

    if (filters.unassignedOnly && scope === "ACTIVE") {
      // 与主看板「可报名未跟进」口径保持一致
      and.push({
        source: { in: [...CRAWLER_SOURCE_OPTIONS.map((item) => item.code), "manual"] },
      });
      and.push({ stage: "NEW" });
      and.push({ ownerId: null });
      and.push({
        OR: [
          { signupDeadline: { gt: now } },
          { signupDeadline: null, bidDeadline: { gt: now } },
        ],
      });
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
      if (!["PASSED", "FAILED", "UNKNOWN"].includes(screening)) {
        return { ok: false, code: "INVALID_INPUT", error: "AI 筛选结果取值不合法" };
      }
      if (screening === "UNKNOWN") {
        and.push({
          OR: [
            { parsedJson: { contains: `"aiScreening":"UNKNOWN"` } },
            { parsedJson: null },
            { NOT: { parsedJson: { contains: `"aiScreening":"` } } },
          ],
        });
      } else {
        and.push({
          parsedJson: { contains: `"aiScreening":"${screening}"` },
        });
      }
    }

    // 标讯状态范围：正常标讯排除作废/流标；已作废只查 ABANDONED；全部不过滤阶段。
    if (scope === "VOIDED") {
      and.push({ stage: "ABANDONED" });
    } else if (scope === "ACTIVE") {
      and.push({ stage: { notIn: ["ABANDONED", "FAILED"] } });
    }

    // 标讯列表不再展示「已超过投标截止时间且尚未立项」的标讯。
    // 未填写截止时间、尚未到期，或已立项的数据不受此条件影响。
    // 过期数据查询模式只查过期数据，因此跳过该排除条件。
    if (!expiredOnly) {
      and.push({
        OR: [
          { bidDeadline: null },
          { bidDeadline: { gt: now } },
          { projectCode: { startsWith: "BID-" } },
          { parsedJson: { contains: '"status":"PROJECT_CREATED"' } },
        ],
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

    const orderBy: Prisma.OpportunityOrderByWithRelationInput[] =
      filters.sort === "deadline_asc" || filters.sort === "deadline_desc"
        ? [
            {
              bidDeadline: {
                sort: filters.sort === "deadline_asc" ? "asc" : "desc",
                nulls: "last",
              },
            },
            { createdAt: "desc" },
            { id: "desc" },
          ]
        : [{ createdAt: "desc" }, { id: "desc" }];
    const [total, rows] = await prisma.$transaction([
      prisma.opportunity.count({ where }),
      prisma.opportunity.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const categoryNameMap = await loadCategoryNameMap();
    const items = rows.map((row) => mapNoticeListItem(row, categoryNameMap));
    const abandonedIds = rows
      .filter((row) => row.stage === "ABANDONED")
      .map((row) => row.id);
    if (abandonedIds.length > 0) {
      const voidInfo = await loadVoidInfo(abandonedIds);
      for (const item of items) {
        if (item.stage !== "ABANDONED") continue;
        const info = voidInfo.get(Number(item.id));
        if (info) {
          item.voidedAt = info.voidedAt;
          item.voidReason = info.voidReason;
        }
      }
    }

    return {
      ok: true,
      data: { items, total },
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

    const categoryNameMap = await loadCategoryNameMap();
    const detail = mapNoticeDetail(
      row,
      { quoteCount: row._count.quotes },
      categoryNameMap,
    );
    if (row.stage === "ABANDONED") {
      const info = (await loadVoidInfo([row.id])).get(row.id);
      detail.voidedAt = info?.voidedAt ?? null;
      detail.voidReason = info?.voidReason ?? null;
    }
    return { ok: true, data: detail };
  } catch (error) {
    console.error("[getNotice] 查询标讯详情失败", error);
    return { ok: false, error: "标讯详情加载失败，请稍后重试" };
  }
}

/**
 * 恢复已作废标讯：ABANDONED → 作废前阶段（缺失或异常时回落 NEW）。
 * 仅投标负责人（管理员）可操作；写阶段流转日志，保留作废记录可追溯。
 */
export async function restoreVoidedNotice(
  input: RestoreVoidedNoticeInput | IdInput,
): Promise<ActionResult<RestoreVoidedNoticeResult>> {
  const noticeId = pickId(input, "noticeId");
  if (noticeId === null) {
    return { ok: false, code: "INVALID_ID", error: "标讯 ID 不合法" };
  }

  const guard = await requireNoticeRestore(
    typeof input === "object" && input !== null
      ? (input as { actorId?: IdInput }).actorId
      : undefined,
  );
  if (!guard.ok) {
    return {
      ok: false,
      code: guard.code,
      error: guard.error,
    };
  }
  const actor = guard.actor;

  try {
    return await prisma.$transaction(
      async (tx): Promise<ActionResult<RestoreVoidedNoticeResult>> => {
        const row = await tx.opportunity.findUnique({ where: { id: noticeId } });
        if (!row) {
          return { ok: false, code: "NOT_FOUND", error: "标讯不存在或已被删除" };
        }
        if (row.stage !== "ABANDONED") {
          return {
            ok: false,
            code: "INVALID_STAGE",
            error: "该标讯当前不是已作废状态，无需恢复",
          };
        }
        const noticeStatus = readNoticeStatus(row.parsedJson);
        if (
          noticeStatus === "PROJECT_CREATED" ||
          (row.projectCode && row.projectCode.startsWith("BID-"))
        ) {
          return {
            ok: false,
            code: "INVALID_STAGE",
            error: "已立项项目不能在标讯中恢复",
          };
        }

        const voidLog = await tx.operationLog.findFirst({
          where: {
            bizType: "OPPORTUNITY",
            bizId: row.id,
            action: "opportunity.stage_change",
            afterJson: { contains: '"stage":"ABANDONED"' },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { beforeJson: true, createdAt: true },
        });

        let restoredStage: Stage = "NEW";
        let restoredNextDueAt: Date | null = null;
        if (voidLog?.beforeJson) {
          try {
            const before = JSON.parse(voidLog.beforeJson) as {
              stage?: unknown;
              nextDueAt?: unknown;
            };
            const candidate =
              typeof before.stage === "string" ? (before.stage as Stage) : null;
            if (candidate && STAGES.includes(candidate) && !isTerminal(candidate)) {
              restoredStage = candidate;
            }
            if (typeof before.nextDueAt === "string" && before.nextDueAt) {
              const parsedDue = new Date(before.nextDueAt);
              if (!Number.isNaN(parsedDue.getTime())) restoredNextDueAt = parsedDue;
            }
          } catch {
            // 作废日志缺失/脏数据时回落到 NEW
          }
        }

        const now = new Date();
        const nextDueAt = restoredNextDueAt ?? nextDueFor(restoredStage, now);
        await tx.opportunity.update({
          where: { id: row.id },
          data: {
            stage: restoredStage,
            nextDueAt,
            updatedAt: now,
          },
        });

        await writeLog(
          {
            userId: actor.id,
            userName: actor.displayName,
            action: "opportunity.stage_change",
            bizType: "OPPORTUNITY",
            bizId: row.id,
            summary: `恢复已作废标讯：已作废 → ${stageLabel(restoredStage)}`,
            before: {
              stage: "ABANDONED",
              nextDueAt: row.nextDueAt?.toISOString() ?? null,
              voidedAt: voidLog?.createdAt.toISOString() ?? null,
            },
            after: {
              stage: restoredStage,
              reason: "投标负责人恢复作废",
              restoredFromVoid: true,
              nextDueAt: nextDueAt?.toISOString() ?? null,
            },
          },
          tx,
        );

        return { ok: true, data: { stage: restoredStage } };
      },
    );
  } catch (error) {
    console.error("[restoreVoidedNotice] 恢复已作废标讯失败", error);
    return { ok: false, error: "恢复失败，请稍后重试" };
  }
}

/** 手工录入标讯：爬虫不可用时由业务员从 0 创建标讯、正文与附件。 */
export async function createManualNotice(
  input: CreateManualNoticeInput,
): Promise<ActionResult<{ id: string }>> {
  const title = input?.title?.trim() ?? "";
  if (!title) {
    return { ok: false, code: "INVALID_INPUT", error: "标讯名称不能为空" };
  }
  if (
    input.budgetAmount !== undefined &&
    input.budgetAmount !== null &&
    (!Number.isFinite(Number(input.budgetAmount)) || Number(input.budgetAmount) < 0)
  ) {
    return { ok: false, code: "INVALID_INPUT", error: "预算金额必须是非负数字" };
  }
  if (
    input.classification !== undefined &&
    !["SIMPLE", "COMPLEX", "UNKNOWN"].includes(input.classification)
  ) {
    return { ok: false, code: "INVALID_INPUT", error: "分类取值不合法" };
  }
  const sourceUrl = input.sourceUrl?.trim() || null;
  if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) {
    return { ok: false, code: "INVALID_INPUT", error: "原文链接必须以 http:// 或 https:// 开头" };
  }

  const dateValues: Record<string, Date | null> = {};
  const dateInputs: Array<[keyof Pick<CreateManualNoticeInput, "publishAt" | "signupDeadline" | "bidDeadline" | "openAt">, string]> = [
    ["publishAt", "发布时间"],
    ["signupDeadline", "报名截止"],
    ["bidDeadline", "投标截止"],
    ["openAt", "开标时间"],
  ];
  for (const [key, label] of dateInputs) {
    const raw = input[key];
    if (!raw) {
      dateValues[key] = null;
      continue;
    }
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, code: "INVALID_INPUT", error: `${label}格式不正确` };
    }
    dateValues[key] = parsed;
  }

  try {
    const actor = await resolveActor(input.actorId);
    const rawFields = input.fields && typeof input.fields === "object" ? input.fields : {};
    const fieldsRecord: Record<string, string> = {};
    for (const field of PARSE_FIELD_LABELS) {
      const value = rawFields[field.key];
      fieldsRecord[field.key] = typeof value === "string" ? value : "";
    }
    const fields = serializeParsedFields(fieldsRecord);
    const missing = missingFromParsedFields(fieldsRecord);
    const requirements = normalizeRequirements(input.requirements ?? []);

    const files: DemoFile[] = [];
    for (const file of (input.files ?? []).slice(0, 30)) {
      const name = file?.name?.trim();
      if (!name || !file.path) continue;
      const storageKey = toStorageKey(file.path);
      if (!storageKey || !(await storageFileExists(storageKey))) {
        return { ok: false, code: "INVALID_INPUT", error: `附件文件不存在：${name}` };
      }
      files.push({
        name: name.slice(0, 255),
        type: file.type === "OTHER" ? "OTHER" : "TENDER",
        path: storageUrl(storageKey),
        size: Number.isFinite(Number(file.size)) ? Math.max(0, Math.trunc(Number(file.size))) : 0,
      });
    }

    const now = new Date();
    const classification = (input.classification ?? "SIMPLE") as Classification;
    const rawText = input.rawText?.trim().slice(0, 50_000) || null;
    const parsed: ParsedNotice = {
      classification,
      classificationReason: input.classificationReason?.trim() || "手工录入标讯",
      confidence: 1,
      model: "manual-entry",
      parsedAt: now.toISOString(),
      fields,
      missing,
      requirements,
      notice: { status: "NEW" },
    };

    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.opportunity.create({
        data: {
          title,
          projectCode: null,
          tenderCode: input.tenderCode?.trim() || null,
          source: "manual",
          sourceUrl,
          externalId: null,
          purchaser: input.purchaser?.trim() || null,
          agency: input.agency?.trim() || null,
          regionCode: input.regionCode?.trim() || null,
          budgetAmount: input.budgetAmount ?? null,
          publishAt: dateValues.publishAt ?? null,
          signupDeadline: dateValues.signupDeadline ?? null,
          bidDeadline: dateValues.bidDeadline ?? null,
          openAt: dateValues.openAt ?? null,
          depositRequired: input.depositRequired ?? null,
          caRequired: input.caRequired ?? null,
          categoryCode: input.categoryCode?.trim() || null,
          isCore: false,
          stage: "NEW",
          files: stringifyJson(files),
          rawText,
          parsedJson: stringifyJson(parsed),
          parsedAt: now,
          parseModel: "manual-entry",
          parseConfidence: 1,
          aiMissing: stringifyJson(missing),
          bidFiles: "[]",
        },
      });
      await writeLog(
        {
          userId: actor.id,
          userName: actor.name,
          action: "notice.manual_create",
          bizType: "OPPORTUNITY",
          bizId: row.id,
          summary: `手工录入标讯：${row.title}`,
          before: null,
          after: {
            title: row.title,
            tenderCode: row.tenderCode,
            source: row.source,
            bidDeadline: row.bidDeadline?.toISOString() ?? null,
            files: files.map((file) => file.name),
            rawTextLength: rawText?.length ?? 0,
          },
        },
        tx,
      );
      return row;
    });

    return { ok: true, data: { id: created.id.toString() } };
  } catch (error) {
    console.error("[createManualNotice] 手工录入标讯失败", error);
    return { ok: false, error: "手工录入标讯失败，请稍后重试" };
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
          summary: `忽略标讯：${row.title}`,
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
  aiScreening: "PASSED" | "FAILED" | "UNKNOWN";
  classification: Classification;
  actorId?: IdInput;
}): Promise<ActionResult<{ noticeId: string }>> {
  const noticeId = pickId(input.noticeId, "noticeId");
  if (noticeId === null) {
    return { ok: false, code: "INVALID_ID", error: "标讯 ID 不合法" };
  }
  if (!["PASSED", "FAILED", "UNKNOWN"].includes(input.aiScreening)) {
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
      const beforeScreening = parsed?.aiScreening ?? "UNKNOWN";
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
        (row.stage === "ABANDONED" || row.stage === "FAILED") &&
        parsed?.notice?.status !== "PROJECT_CREATED" &&
        !(row.projectCode && row.projectCode.startsWith("BID-"))
      ) {
        return {
          ok: false,
          code: "ALREADY_VOIDED",
          error: "已作废的标讯不能立项",
        };
      }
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

const BASIC_FIELD_LABELS: Array<{ key: string; label: string }> = [
  { key: "title", label: "标讯名称" },
  { key: "tenderCode", label: "招标编号" },
  { key: "projectCode", label: "项目编号" },
  { key: "purchaser", label: "采购人" },
  { key: "sourceUrl", label: "原文链接" },
  { key: "agency", label: "代理机构" },
  { key: "regionCode", label: "项目地区" },
  { key: "categoryCode", label: "品目" },
  { key: "publishAt", label: "发布时间" },
  { key: "signupDeadline", label: "报名截止" },
  { key: "bidDeadline", label: "投标截止" },
  { key: "openAt", label: "开标时间" },
  { key: "depositRequired", label: "需要保证金" },
  { key: "caRequired", label: "需要 CA" },
];

function canonicalLogValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value).trim();
}

function displayLogValue(key: string, value: unknown): string {
  if (value === null || value === undefined || canonicalLogValue(value) === "") {
    return "（空）";
  }
  if (key === "classification") {
    const label = CLASSIFICATION_LABELS[value as Classification];
    return label ?? String(value);
  }
  if (key === "aiScreening") {
    return screeningStatusLabel(value);
  }
  if (
    key === "completionAcceptanceMentioned" ||
    key === "depositRequired" ||
    key === "caRequired" ||
    typeof value === "boolean"
  ) {
    const text = canonicalLogValue(value);
    if (text === "true") return "是";
    if (text === "false") return "否";
  }
  if (key === "budgetAmount" || key === "depositAmount") {
    const amount = Number(value);
    if (Number.isFinite(amount)) return `${amount.toLocaleString("zh-CN")} 元`;
  }
  if (Array.isArray(value)) return value.map((item) => String(item)).join("、") || "（空）";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function pushChange(
  changes: Array<{ label: string; before: string; after: string }>,
  label: string,
  key: string,
  before: unknown,
  after: unknown,
) {
  if (canonicalLogValue(before) === canonicalLogValue(after)) return;
  changes.push({
    label,
    before: displayLogValue(key, before),
    after: displayLogValue(key, after),
  });
}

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
    return { ok: false, code: "INVALID_INPUT", error: "标讯名称不能为空" };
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
  if (
    input.aiScreening !== undefined &&
    !["PASSED", "FAILED", "UNKNOWN"].includes(input.aiScreening)
  ) {
    return { ok: false, code: "INVALID_INPUT", error: "AI 筛选结果取值不合法" };
  }
  if (
    input.sourceUrl !== undefined &&
    input.sourceUrl !== null &&
    input.sourceUrl.trim() &&
    !/^https?:\/\//i.test(input.sourceUrl.trim())
  ) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "原文链接必须以 http:// 或 https:// 开头",
    };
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

      const beforeAiScreening = baseParsed.aiScreening ?? "UNKNOWN";
      const screeningChanged =
        input.aiScreening !== undefined &&
        input.aiScreening !== beforeAiScreening;
      const nextParsed: ParsedNotice = {
        ...baseParsed,
        classification: input.classification ?? baseParsed.classification,
        classificationReason:
          input.classificationReason !== undefined
            ? input.classificationReason?.trim() || undefined
            : baseParsed.classificationReason,
        ...(input.aiScreening !== undefined
          ? { aiScreening: input.aiScreening }
          : {}),
        ...(screeningChanged
          ? {
              // 人工调整后清空旧筛选说明，等待重新 AI 筛选
              screeningReason: undefined,
              screeningModel: undefined,
              screenedAt: undefined,
              screeningSource: undefined,
            }
          : {}),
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

      const nextTenderCode =
        input.tenderCode !== undefined
          ? input.tenderCode?.trim() || null
          : row.tenderCode;
      let nextTitle = input.title !== undefined ? input.title.trim() : row.title;
      let resolvedTenderCode = nextTenderCode;
      if (input.title !== undefined) {
        const parts = splitTenderTitle(nextTitle, nextTenderCode);
        nextTitle = parts.title;
        resolvedTenderCode = parts.tenderCode;
      }

      if (input.title !== undefined) data.title = nextTitle;
      if (input.tenderCode !== undefined || resolvedTenderCode !== row.tenderCode) {
        data.tenderCode = resolvedTenderCode;
      }
      if (input.projectCode !== undefined) {
        data.projectCode = input.projectCode?.trim() || null;
      }
      if (input.purchaser !== undefined) {
        data.purchaser = input.purchaser?.trim() || null;
      }
      if (input.sourceUrl !== undefined) {
        data.sourceUrl = input.sourceUrl?.trim() || null;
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

      const beforeBasic: Record<string, unknown> = {
        title: row.title,
        tenderCode: row.tenderCode,
        projectCode: row.projectCode,
        purchaser: row.purchaser,
        sourceUrl: row.sourceUrl,
        agency: row.agency,
        regionCode: row.regionCode,
        categoryCode: row.categoryCode,
        budgetAmount: decimalToNumber(row.budgetAmount),
        publishAt: row.publishAt?.toISOString() ?? null,
        signupDeadline: row.signupDeadline?.toISOString() ?? null,
        bidDeadline: row.bidDeadline?.toISOString() ?? null,
        openAt: row.openAt?.toISOString() ?? null,
        depositRequired: row.depositRequired,
        caRequired: row.caRequired,
      };
      const afterBasic: Record<string, unknown> = {
        ...beforeBasic,
        title: nextTitle,
        tenderCode: resolvedTenderCode,
        projectCode:
          input.projectCode !== undefined
            ? input.projectCode?.trim() || null
            : row.projectCode,
        purchaser:
          input.purchaser !== undefined
            ? input.purchaser?.trim() || null
            : row.purchaser,
        sourceUrl:
          input.sourceUrl !== undefined
            ? input.sourceUrl?.trim() || null
            : row.sourceUrl,
        agency:
          input.agency !== undefined ? input.agency?.trim() || null : row.agency,
        regionCode:
          input.regionCode !== undefined
            ? input.regionCode?.trim() || null
            : row.regionCode,
        categoryCode:
          input.categoryCode !== undefined
            ? input.categoryCode?.trim() || null
            : row.categoryCode,
        budgetAmount:
          input.budgetAmount !== undefined
            ? input.budgetAmount
            : decimalToNumber(row.budgetAmount),
        publishAt:
          parsedDates.publishAt !== undefined
            ? parsedDates.publishAt?.toISOString() ?? null
            : row.publishAt?.toISOString() ?? null,
        signupDeadline:
          parsedDates.signupDeadline !== undefined
            ? parsedDates.signupDeadline?.toISOString() ?? null
            : row.signupDeadline?.toISOString() ?? null,
        bidDeadline:
          parsedDates.bidDeadline !== undefined
            ? parsedDates.bidDeadline?.toISOString() ?? null
            : row.bidDeadline?.toISOString() ?? null,
        openAt:
          parsedDates.openAt !== undefined
            ? parsedDates.openAt?.toISOString() ?? null
            : row.openAt?.toISOString() ?? null,
        depositRequired:
          input.depositRequired !== undefined
            ? input.depositRequired
            : row.depositRequired,
        caRequired:
          input.caRequired !== undefined ? input.caRequired : row.caRequired,
      };

      const changes: Array<{ label: string; before: string; after: string }> = [];
      for (const field of BASIC_FIELD_LABELS) {
        pushChange(
          changes,
          field.label,
          field.key,
          beforeBasic[field.key],
          afterBasic[field.key],
        );
      }
      pushChange(
        changes,
        "分类判定",
        "classification",
        baseParsed.classification,
        nextParsed.classification,
      );
      pushChange(
        changes,
        "分类理由",
        "classificationReason",
        baseParsed.classificationReason ?? "",
        nextParsed.classificationReason ?? "",
      );
      pushChange(
        changes,
        "AI 筛选",
        "aiScreening",
        beforeAiScreening,
        nextParsed.aiScreening ?? "UNKNOWN",
      );
      for (const field of PARSE_FIELD_LABELS) {
        const beforeFields = (baseParsed.fields ?? {}) as Record<string, unknown>;
        const afterFields = nextFields;
        pushChange(
          changes,
          field.label,
          field.key,
          beforeFields[field.key],
          afterFields[field.key],
        );
      }
      pushChange(
        changes,
        "缺失项",
        "missing",
        [...(baseParsed.missing ?? [])].sort(),
        [...(nextParsed.missing ?? [])].sort(),
      );
      pushChange(
        changes,
        "需求行",
        "requirements",
        baseParsed.requirements ?? [],
        nextParsed.requirements ?? [],
      );

      if (changes.length > 0) {
        const labels = changes.map((item) => item.label);
        const summary =
          labels.length <= 4
            ? `人工修正标讯：${labels.join("、")}`
            : `人工修正标讯 ${labels.length} 项：${labels.slice(0, 3).join("、")}等`;
        await writeLog(
          {
            userId: actor.id,
            userName: actor.name,
            action: "notice.update",
            bizType: "OPPORTUNITY",
            bizId: row.id,
            summary,
            before: Object.fromEntries(changes.map((item) => [item.label, item.before])),
            after: Object.fromEntries(changes.map((item) => [item.label, item.after])),
          },
          tx,
        );
      }

      return { ok: true, data: { id: row.id.toString() } };
    });
  } catch (error) {
    console.error("[updateNotice] 标讯人工编辑失败", error);
    return { ok: false, error: "标讯保存失败，请稍后重试" };
  }
}
