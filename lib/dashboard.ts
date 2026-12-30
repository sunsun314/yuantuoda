/** 主看板：三个采集平台各自入库的标讯，以及合计。 */
import { CRAWLER_SOURCE_OPTIONS } from "./dictionaries";
import { prisma } from "./db";

export interface DashboardPlatformStat {
  source: string;
  name: string;
  /** 该来源历史累计入库标讯数 */
  total: number;
  /** 上海时区当天新爬取入库的标讯数 */
  todayNew: number;
}

export interface DashboardData {
  total: number;
  platforms: DashboardPlatformStat[];
  /** 今天完成投标的项目数，按投标时间。 */
  completedToday: number;
  /** 供应商匹配到投递、尚未完成的项目数。 */
  inProgress: number;
  /** 还能报名或投标、但没有负责人的标讯数。 */
  openUnassigned: number;
}

const IN_PROGRESS_STAGES = [
  "SHORTLISTED",
  "SOURCING",
  "QUOTED",
  "SUPPLIER_SELECTED",
  "VERIFIED",
  "PRICED",
  "DOC_READY",
] as const;

/** 上海时区当天 0 点。 */
function startOfShanghaiDay(now: Date): Date {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return new Date(`${day}T00:00:00+08:00`);
}

export async function getDashboardData(now = new Date()): Promise<DashboardData> {
  const sources = CRAWLER_SOURCE_OPTIONS.map((item) => item.code);
  const todayStart = startOfShanghaiDay(now);
  const todayEnd = new Date(todayStart.getTime() + 86_400_000);
  const [totals, todayTotals, completedToday, inProgress, openUnassigned] =
    await Promise.all([
      prisma.opportunity.groupBy({
        by: ["source"],
        where: { source: { in: sources } },
        _count: { _all: true },
      }),
      prisma.opportunity.groupBy({
        by: ["source"],
        where: {
          source: { in: sources },
          createdAt: { gte: todayStart, lt: todayEnd },
        },
        _count: { _all: true },
      }),
      prisma.opportunity.count({
        where: { bidAt: { gte: todayStart, lt: todayEnd } },
      }),
      prisma.opportunity.count({
        where: {
          stage: { in: [...IN_PROGRESS_STAGES] },
          OR: [
            { bidDeadline: { gt: now } },
            { bidDeadline: null },
            { stage: { in: ["PRICED", "DOC_READY"] } },
          ],
        },
      }),
      prisma.opportunity.count({
        where: {
          source: { in: sources },
          stage: "NEW",
          ownerId: null,
          OR: [
            { signupDeadline: { gt: now } },
            { signupDeadline: null, bidDeadline: { gt: now } },
          ],
        },
      }),
    ]);
  const totalBySource = new Map(totals.map((row) => [row.source, row._count._all]));
  const todayBySource = new Map(
    todayTotals.map((row) => [row.source, row._count._all]),
  );
  const platforms = CRAWLER_SOURCE_OPTIONS.map((item) => ({
    source: item.code,
    name: item.name,
    total: totalBySource.get(item.code) ?? 0,
    todayNew: todayBySource.get(item.code) ?? 0,
  }));

  return {
    total: platforms.reduce((sum, item) => sum + item.total, 0),
    platforms,
    completedToday,
    inProgress,
    openUnassigned,
  };
}
