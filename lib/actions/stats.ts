"use server";

import { requireManager } from "../authz";
import { daysLeft, shanghaiYmd } from "../convert";
import { prisma } from "../db";
import { CRAWLER_SOURCE_OPTIONS, regionName } from "../dictionaries";
import { isEffectiveQuote, stageLabel } from "../flow";
import { parseJson } from "../json";
import type {
  ActionResult,
  BigScreenStats,
  CaseDimensionStats,
  CaseStageAverage,
  CaseStageDuration,
  CaseStageRow,
  IdInput,
  OrgDailyStatPoint,
  OrgDailyStats,
  PersonalDailyPoint,
  PersonalDailyStats,
  PersonalUserStat,
  Stage,
} from "../types";

const DEFAULT_DAYS = 14;
const MIN_DAYS = 7;
const MAX_DAYS = 90;

function formatKey(key: string): string {
  return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
}

/**
 * 组织维度每日统计：
 * - 完成投标：opportunity.bid_at
 * - 回收报价：supplier_quote 中 status 为 RECEIVED / NORMALIZED 的 updated_at
 * - 新增跟进：approval 中 PROJECT_CREATE 且 APPROVED 的 decided_at
 */
export async function getOrgDailyStats(
  input: { days?: number; actorId?: IdInput } = {},
): Promise<ActionResult<OrgDailyStats>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const rawDays = Number(input.days ?? DEFAULT_DAYS);
  const days = Number.isFinite(rawDays)
    ? Math.min(MAX_DAYS, Math.max(MIN_DAYS, Math.trunc(rawDays)))
    : DEFAULT_DAYS;
  const now = new Date();
  const since = new Date(now.getTime() - days * 86_400_000);

  try {
    const [bids, quotes, approvals, crawlRuns] = await Promise.all([
      prisma.opportunity.findMany({
        where: { bidAt: { gte: since } },
        select: { bidAt: true },
      }),
      prisma.supplierQuote.findMany({
        where: {
          status: { in: ["RECEIVED", "NORMALIZED"] },
          updatedAt: { gte: since },
        },
        select: { updatedAt: true },
      }),
      prisma.approval.findMany({
        where: {
          type: "PROJECT_CREATE",
          status: "APPROVED",
          decidedAt: { gte: since },
        },
        select: { decidedAt: true },
      }),
      prisma.crawlRun.findMany({
        where: {
          source: { in: CRAWLER_SOURCE_OPTIONS.map((item) => item.code) },
          startedAt: { gte: since },
        },
        select: { source: true, startedAt: true, newCount: true },
      }),
    ]);

    const keys: string[] = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      keys.push(shanghaiYmd(new Date(now.getTime() - i * 86_400_000)));
    }

    const map = new Map<string, OrgDailyStatPoint>();
    keys.forEach((key) => {
      map.set(key, { date: formatKey(key), bids: 0, quotes: 0, followed: 0 });
    });

    const add = (
      date: Date | null,
      field: "bids" | "quotes" | "followed",
    ) => {
      if (!date) return;
      const point = map.get(shanghaiYmd(date));
      if (point) point[field] += 1;
    };

    bids.forEach((row) => add(row.bidAt, "bids"));
    quotes.forEach((row) => add(row.updatedAt, "quotes"));
    approvals.forEach((row) => add(row.decidedAt, "followed"));

    const points = keys.map((key) => map.get(key)!);
    const totals = points.reduce(
      (acc, point) => ({
        bids: acc.bids + point.bids,
        quotes: acc.quotes + point.quotes,
        followed: acc.followed + point.followed,
      }),
      { bids: 0, quotes: 0, followed: 0 },
    );

    const crawlByDay = new Map<string, Map<string, number>>();
    crawlRuns.forEach((run) => {
      const key = shanghaiYmd(run.startedAt);
      if (!map.has(key)) return;
      const bySource = crawlByDay.get(key) ?? new Map<string, number>();
      bySource.set(run.source, (bySource.get(run.source) ?? 0) + run.newCount);
      crawlByDay.set(key, bySource);
    });
    const crawlSources = CRAWLER_SOURCE_OPTIONS.map((meta) => ({
      source: meta.code,
      label: meta.name,
      counts: keys.map((key) => crawlByDay.get(key)?.get(meta.code) ?? 0),
    }));

    return {
      ok: true,
      data: {
        days,
        points,
        totals,
        today: points[points.length - 1],
        crawlSources,
      },
    };
  } catch (error) {
    console.error("[getOrgDailyStats] 统计失败", error);
    return { ok: false, error: "统计数据加载失败，请稍后重试" };
  }
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * 个人维度每日统计：
 * - 新增跟进：approval 中 PROJECT_CREATE 且 APPROVED，按 requested_by 归属业务员
 * - 完成投标：opportunity.bid_at，按 owner_id 归属负责人
 * - 回收报价：supplier_quote 有效报价，按 entered_by 归属录入人
 */
export async function getPersonalDailyStats(
  input: { days?: number; actorId?: IdInput } = {},
): Promise<ActionResult<PersonalDailyStats>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const rawDays = Number(input.days ?? DEFAULT_DAYS);
  const days = Number.isFinite(rawDays)
    ? Math.min(MAX_DAYS, Math.max(MIN_DAYS, Math.trunc(rawDays)))
    : DEFAULT_DAYS;
  const now = new Date();
  const since = new Date(now.getTime() - days * 86_400_000);

  try {
    const [users, approvals, bids, quotes] = await Promise.all([
      prisma.user.findMany({
        where: { role: { in: ["BIDDER", "SOURCING"] }, status: 1 },
        select: { id: true, displayName: true, role: true },
        orderBy: { id: "asc" },
      }),
      prisma.approval.findMany({
        where: {
          type: "PROJECT_CREATE",
          status: "APPROVED",
          decidedAt: { gte: since },
        },
        select: { requestedBy: true, decidedAt: true },
      }),
      prisma.opportunity.findMany({
        where: { bidAt: { gte: since } },
        select: { ownerId: true, bidAt: true },
      }),
      prisma.supplierQuote.findMany({
        where: {
          status: { in: ["RECEIVED", "NORMALIZED"] },
          updatedAt: { gte: since },
        },
        select: { enteredBy: true, updatedAt: true },
      }),
    ]);

    const keys: string[] = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      keys.push(shanghaiYmd(new Date(now.getTime() - i * 86_400_000)));
    }

    const byUser = new Map<
      number,
      {
        followed: Map<string, number>;
        bids: Map<string, number>;
        quotes: Map<string, number>;
      }
    >();
    users.forEach((user) => {
      byUser.set(user.id, {
        followed: new Map(),
        bids: new Map(),
        quotes: new Map(),
      });
    });

    const bump = (map: Map<string, number> | undefined, date: Date | null) => {
      if (!map || !date) return;
      const key = shanghaiYmd(date);
      map.set(key, (map.get(key) ?? 0) + 1);
    };

    approvals.forEach((row) => {
      if (row.requestedBy == null) return;
      bump(byUser.get(row.requestedBy)?.followed, row.decidedAt);
    });
    bids.forEach((row) => {
      if (row.ownerId == null) return;
      bump(byUser.get(row.ownerId)?.bids, row.bidAt);
    });
    quotes.forEach((row) => {
      if (row.enteredBy == null) return;
      bump(byUser.get(row.enteredBy)?.quotes, row.updatedAt);
    });

    const userStats: PersonalUserStat[] = users.map((user) => {
      const maps = byUser.get(user.id)!;
      const points: PersonalDailyPoint[] = keys.map((key) => ({
        date: formatKey(key),
        followed: maps.followed.get(key) ?? 0,
        bids: maps.bids.get(key) ?? 0,
        quotes: maps.quotes.get(key) ?? 0,
      }));
      const totals = points.reduce(
        (acc, point) => ({
          followed: acc.followed + point.followed,
          bids: acc.bids + point.bids,
          quotes: acc.quotes + point.quotes,
        }),
        { followed: 0, bids: 0, quotes: 0 },
      );
      return {
        userId: String(user.id),
        name: user.displayName,
        role: user.role,
        points,
        totals,
      };
    });

    const totals = userStats.reduce(
      (acc, user) => ({
        followed: acc.followed + user.totals.followed,
        bids: acc.bids + user.totals.bids,
        quotes: acc.quotes + user.totals.quotes,
      }),
      { followed: 0, bids: 0, quotes: 0 },
    );
    const userCount = userStats.length;
    const perCapita =
      userCount > 0
        ? {
            followed: round1(totals.followed / userCount),
            bids: round1(totals.bids / userCount),
            quotes: round1(totals.quotes / userCount),
          }
        : { followed: 0, bids: 0, quotes: 0 };

    return {
      ok: true,
      data: { days, userCount, totals, perCapita, users: userStats },
    };
  } catch (error) {
    console.error("[getPersonalDailyStats] 统计失败", error);
    return { ok: false, error: "个人统计数据加载失败，请稍后重试" };
  }
}

const HOUR_MS = 3_600_000;
const COMPLETED_STAGES = new Set([
  "SUBMITTED",
  "WON",
  "LOST",
  "ABANDONED",
  "FAILED",
]);

function diffHours(
  from: Date | null | undefined,
  to: Date | null | undefined,
): number | null {
  if (!from || !to) return null;
  const value = (to.getTime() - from.getTime()) / HOUR_MS;
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100) / 100;
}

function averageHours(values: Array<number | null>): {
  hours: number | null;
  sampleCount: number;
} {
  const valid = values.filter((value): value is number => value != null);
  if (valid.length === 0) return { hours: null, sampleCount: 0 };
  const sum = valid.reduce((acc, value) => acc + value, 0);
  return {
    hours: Math.round((sum / valid.length) * 100) / 100,
    sampleCount: valid.length,
  };
}

/**
 * 案件维度统计：
 * - 以 PROJECT_CREATE 审批通过的商机作为案件；
 * - 阶段进入时间取自 operation_log.opportunity.stage_change；
 * - 立项审核 = PROJECT_CREATE 审批等待，核价审核 = FINAL_PRICE 审批等待；
 * - 进行中案件额外计算当前阶段已停留时长，用于识别当前卡点。
 */
export async function getCaseStageStats(
  input: { actorId?: IdInput } = {},
): Promise<ActionResult<CaseDimensionStats>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  try {
    const projectApprovals = await prisma.approval.findMany({
      where: { type: "PROJECT_CREATE", status: "APPROVED" },
      select: { opportunityId: true, createdAt: true, decidedAt: true },
      orderBy: { decidedAt: "asc" },
    });

    const caseIds = Array.from(
      new Set(projectApprovals.map((row) => row.opportunityId)),
    );

    if (caseIds.length === 0) {
      return {
        ok: true,
        data: {
          caseCount: 0,
          completedCount: 0,
          averages: {
            inquiry: null,
            quote: null,
            review: null,
            bid: null,
            total: null,
          },
          stageAverages: [],
          stuckCases: [],
          cases: [],
        },
      };
    }

    const [opportunities, logs, approvals] = await Promise.all([
      prisma.opportunity.findMany({
        where: { id: { in: caseIds } },
        select: {
          id: true,
          title: true,
          stage: true,
          bidAt: true,
          createdAt: true,
          updatedAt: true,
          owner: { select: { displayName: true } },
        },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.operationLog.findMany({
        where: {
          bizType: "OPPORTUNITY",
          bizId: { in: caseIds },
          action: {
            in: [
              "opportunity.stage_change",
              "quote.create_inquiry",
              "inquiry.checklist",
            ],
          },
        },
        select: { bizId: true, action: true, createdAt: true, afterJson: true },
        orderBy: { createdAt: "asc" },
      }),
      prisma.approval.findMany({
        where: { opportunityId: { in: caseIds }, status: "APPROVED" },
        select: {
          opportunityId: true,
          type: true,
          createdAt: true,
          decidedAt: true,
        },
      }),
    ]);

    const projectMap = new Map<
      number,
      { createdAt: Date; decidedAt: Date | null }
    >();
    projectApprovals.forEach((row) => {
      if (!projectMap.has(row.opportunityId)) {
        projectMap.set(row.opportunityId, {
          createdAt: row.createdAt,
          decidedAt: row.decidedAt,
        });
      }
    });

    const stageEntries = new Map<number, Map<string, Date>>();
    const sourcingHints = new Map<number, Date>();
    logs.forEach((log) => {
      if (log.bizId == null) return;
      if (log.action === "opportunity.stage_change") {
        const after = parseJson<{ stage?: string }>(log.afterJson, {});
        if (!after.stage) return;
        const entries = stageEntries.get(log.bizId) ?? new Map<string, Date>();
        if (!entries.has(after.stage)) entries.set(after.stage, log.createdAt);
        stageEntries.set(log.bizId, entries);
        return;
      }
      // 部分历史案件的询价阶段没有写 stage_change，用询价动作时间兜底
      if (!sourcingHints.has(log.bizId)) {
        sourcingHints.set(log.bizId, log.createdAt);
      }
    });

    const approvalsByCase = new Map<number, typeof approvals>();
    approvals.forEach((row) => {
      const list = approvalsByCase.get(row.opportunityId) ?? [];
      list.push(row);
      approvalsByCase.set(row.opportunityId, list);
    });

    const now = new Date();
    const cases: CaseStageRow[] = opportunities.map((row) => {
      const entries = stageEntries.get(row.id) ?? new Map<string, Date>();
      const project = projectMap.get(row.id);
      const shortlistedAt =
        project?.decidedAt ?? project?.createdAt ?? row.createdAt;

      if (!entries.has("SHORTLISTED")) {
        entries.set("SHORTLISTED", shortlistedAt);
      }
      if (!entries.has("SOURCING") && row.stage === "SOURCING") {
        entries.set("SOURCING", sourcingHints.get(row.id) ?? shortlistedAt);
      }

      const at = (stage: string) => entries.get(stage) ?? null;
      const caseApprovals = approvalsByCase.get(row.id) ?? [];
      const priceApproval = caseApprovals.find(
        (item) => item.type === "FINAL_PRICE",
      );

      const projectReview = diffHours(project?.createdAt, project?.decidedAt);
      const priceReview = diffHours(
        priceApproval?.createdAt,
        priceApproval?.decidedAt,
      );
      const review =
        projectReview == null && priceReview == null
          ? null
          : (projectReview ?? 0) + (priceReview ?? 0);

      const submittedAt = at("SUBMITTED") ?? row.bidAt ?? null;
      const quotedAt = at("QUOTED");
      const selectedAt = at("SUPPLIER_SELECTED");
      const durations: CaseStageDuration = {
        projectReview,
        priceReview,
        review,
        waiting: diffHours(at("SHORTLISTED"), at("SOURCING")),
        // 新流程完成询价直接进入定商；历史 QUOTED 数据仍按旧节点拆分
        inquiry: quotedAt
          ? diffHours(at("SOURCING"), quotedAt)
          : diffHours(at("SOURCING"), selectedAt),
        quote: quotedAt ? diffHours(quotedAt, selectedAt) : null,
        verifyPrice: diffHours(selectedAt, at("PRICED")),
        docPrep: diffHours(at("PRICED"), at("DOC_READY")),
        bid: diffHours(at("DOC_READY"), submittedAt),
        total: diffHours(project?.createdAt ?? shortlistedAt, submittedAt),
      };

      const completed =
        COMPLETED_STAGES.has(row.stage) || submittedAt != null;
      const currentStageSince = entries.get(row.stage) ?? null;
      const currentStageHours =
        !completed && currentStageSince
          ? diffHours(currentStageSince, now)
          : null;

      return {
        opportunityId: String(row.id),
        title: row.title,
        ownerName: row.owner?.displayName ?? null,
        stage: row.stage,
        stageLabel: stageLabel(row.stage),
        completed,
        currentStageHours,
        currentStageSince: currentStageSince?.toISOString() ?? null,
        projectSubmittedAt: project?.createdAt.toISOString() ?? null,
        submittedAt: submittedAt?.toISOString() ?? null,
        durations,
      };
    });

    const inquiry = averageHours(
      cases.map((row) => row.durations.inquiry),
    );
    const quote = averageHours(cases.map((row) => row.durations.quote));
    const review = averageHours(cases.map((row) => row.durations.review));
    const bid = averageHours(cases.map((row) => row.durations.bid));
    const total = averageHours(cases.map((row) => row.durations.total));

    const stageMeta: Array<{
      key: keyof CaseStageDuration;
      label: string;
    }> = [
      { key: "projectReview", label: "立项审核" },
      { key: "waiting", label: "待询价" },
      { key: "inquiry", label: "询价" },
      { key: "quote", label: "报价定商" },
      { key: "verifyPrice", label: "核实定价" },
      { key: "docPrep", label: "文件准备" },
      { key: "bid", label: "投标递交" },
    ];
    const stageAverages: CaseStageAverage[] = stageMeta.map((meta) => {
      const result = averageHours(
        cases.map((row) => row.durations[meta.key]),
      );
      return {
        key: meta.key,
        label: meta.label,
        hours: result.hours,
        sampleCount: result.sampleCount,
      };
    });

    const stuckCases = cases
      .filter(
        (row): row is CaseStageRow & { currentStageHours: number } =>
          row.currentStageHours != null,
      )
      .map((row) => ({
        opportunityId: row.opportunityId,
        title: row.title,
        stageLabel: row.stageLabel,
        hours: row.currentStageHours,
      }))
      .sort((a, b) => b.hours - a.hours)
      .slice(0, 5);

    return {
      ok: true,
      data: {
        caseCount: cases.length,
        completedCount: cases.filter((row) => row.completed).length,
        averages: {
          inquiry: inquiry.hours,
          quote: quote.hours,
          review: review.hours,
          bid: bid.hours,
          total: total.hours,
        },
        stageAverages,
        stuckCases,
        cases,
      },
    };
  } catch (error) {
    console.error("[getCaseStageStats] 统计失败", error);
    return { ok: false, error: "案件统计数据加载失败，请稍后重试" };
  }
}

const PIPELINE_STAGES: Stage[] = [
  "SHORTLISTED",
  "SOURCING",
  "SUPPLIER_SELECTED",
  "VERIFIED",
  "PRICED",
  "DOC_READY",
  "SUBMITTED",
];

/** 查询时兼容历史 QUOTED 数据，统计展示统一并入定商 */
const PIPELINE_QUERY_STAGES: Stage[] = [...PIPELINE_STAGES, "QUOTED"];

/**
 * 大屏展示：
 * - 在途项目：待询价 → 已投标（不含已结束阶段）；
 * - 阶段分布：按当前阶段统计数量；
 * - 当前招投标：按逾期优先、截止时间升序排列；
 * - 用于管理大屏实时查看招投标推进情况与截止风险。
 */
export async function getBigScreenStats(
  input: { actorId?: IdInput } = {},
): Promise<ActionResult<BigScreenStats>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  try {
    const now = new Date();
    const rows = await prisma.opportunity.findMany({
      where: { stage: { in: PIPELINE_QUERY_STAGES } },
      select: {
        id: true,
        title: true,
        projectCode: true,
        purchaser: true,
        regionCode: true,
        stage: true,
        bidDeadline: true,
        owner: { select: { displayName: true } },
        quotes: { select: { status: true } },
      },
      orderBy: [{ bidDeadline: "asc" }, { id: "asc" }],
    });

    const normalizeStage = (stage: string): Stage =>
      stage === "QUOTED" ? "SUPPLIER_SELECTED" : (stage as Stage);
    const total = rows.length;
    const stages = PIPELINE_STAGES.map((stage) => {
      const count = rows.filter((row) => normalizeStage(row.stage) === stage).length;
      return {
        stage,
        label: stageLabel(stage),
        count,
        percent:
          total > 0 ? Math.round((count / total) * 1000) / 10 : 0,
      };
    });

    const bids = rows.map((row) => {
      const validQuoteCount = row.quotes.filter((quote) =>
        isEffectiveQuote(quote.status),
      ).length;
      const left = daysLeft(row.bidDeadline, now);
      return {
        id: String(row.id),
        title: row.title,
        projectCode: row.projectCode,
        purchaser: row.purchaser,
        regionName: regionName(row.regionCode),
        stage: normalizeStage(row.stage),
        stageLabel: stageLabel(normalizeStage(row.stage)),
        bidDeadline: row.bidDeadline ? row.bidDeadline.toISOString() : "",
        daysLeft: left,
        overdue:
          row.stage !== "SUBMITTED" &&
          row.bidDeadline != null &&
          row.bidDeadline.getTime() < now.getTime(),
        ownerName: row.owner?.displayName ?? null,
        quoteCount: row.quotes.length,
        validQuoteCount,
      };
    });

    bids.sort((a, b) => {
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      const aTime = a.bidDeadline
        ? new Date(a.bidDeadline).getTime()
        : Number.MAX_SAFE_INTEGER;
      const bTime = b.bidDeadline
        ? new Date(b.bidDeadline).getTime()
        : Number.MAX_SAFE_INTEGER;
      return aTime - bTime;
    });

    const activeBids = bids.filter((row) => row.stage !== "SUBMITTED");
    const submittedCount = bids.filter(
      (row) => row.stage === "SUBMITTED",
    ).length;
    const overdueCount = activeBids.filter((row) => row.overdue).length;
    const dueSoonCount = activeBids.filter(
      (row) =>
        !row.overdue &&
        row.daysLeft !== null &&
        row.daysLeft <= 3,
    ).length;
    const validQuoteTotal = bids.reduce(
      (sum, row) => sum + row.validQuoteCount,
      0,
    );

    return {
      ok: true,
      data: {
        total,
        activeCount: activeBids.length,
        submittedCount,
        overdueCount,
        dueSoonCount,
        validQuoteTotal,
        stages,
        bids: bids.slice(0, 50),
        generatedAt: now.toISOString(),
      },
    };
  } catch (error) {
    console.error("[getBigScreenStats] 大屏统计失败", error);
    return { ok: false, error: "大屏数据加载失败，请稍后重试" };
  }
}
