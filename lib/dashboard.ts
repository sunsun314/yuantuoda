/** 主看板聚合：直接读取真实数据库，不再使用 mock 数据。 */
import { daysUntil, remainingLabel } from "@/components/format";
import { prisma } from "./db";
import { noticeSourceName } from "./dictionaries";
import type { Stage } from "./types";

const ACTIVE_STAGES: Stage[] = [
  "SHORTLISTED",
  "SOURCING",
  "QUOTED",
  "SUPPLIER_SELECTED",
  "VERIFIED",
  "PRICED",
  "DOC_READY",
];

const CLOSED_STAGES: Stage[] = ["WON", "LOST", "ABANDONED", "FAILED"];

export interface DashboardStat {
  key: string;
  label: string;
  value: number;
  hint: string;
}

export interface DashboardTodo {
  id: string;
  title: string;
  meta: string;
  href: string;
  dueLabel: string;
  dueTone: "danger" | "warn" | "normal";
  tagKind: "stage" | "quote";
  tagValue: string;
}

export interface DashboardDeadline {
  id: string;
  externalId: string;
  title: string;
  purchaser: string;
  bidDeadline: string;
  daysLeft: number;
}

export interface DashboardData {
  stats: DashboardStat[];
  todos: DashboardTodo[];
  deadlines: DashboardDeadline[];
}

function toneOf(days: number | null): "danger" | "warn" | "normal" {
  if (days !== null && days <= 1) return "danger";
  if (days !== null && days <= 3) return "warn";
  return "normal";
}

export async function getDashboardData(): Promise<DashboardData> {
  const now = new Date();
  const weekLater = new Date(now.getTime() + 7 * 86_400_000);

  const [pendingCount, activeCount, dueCount, simpleCount, todoRows, deadlineRows] =
    await Promise.all([
      prisma.opportunity.count({ where: { stage: "NEW" } }),
      prisma.opportunity.count({ where: { stage: { in: ACTIVE_STAGES } } }),
      prisma.opportunity.count({
        where: {
          stage: { notIn: CLOSED_STAGES },
          bidDeadline: { gte: now, lte: weekLater },
        },
      }),
      prisma.opportunity.count({
        where: {
          stage: "NEW",
          parsedJson: { contains: '"classification":"SIMPLE"' },
        },
      }),
      prisma.opportunity.findMany({
        where: { stage: "NEW", bidDeadline: { gte: now } },
        orderBy: { bidDeadline: "asc" },
        take: 5,
        select: {
          id: true,
          title: true,
          purchaser: true,
          source: true,
          bidDeadline: true,
          stage: true,
        },
      }),
      prisma.opportunity.findMany({
        where: {
          stage: { notIn: CLOSED_STAGES },
          bidDeadline: { gte: now },
        },
        orderBy: { bidDeadline: "asc" },
        take: 4,
        select: {
          id: true,
          externalId: true,
          title: true,
          purchaser: true,
          bidDeadline: true,
        },
      }),
    ]);

  const stats: DashboardStat[] = [
    {
      key: "pending",
      label: "待处理标讯",
      value: pendingCount,
      hint:
        simpleCount > 0
          ? `其中 ${simpleCount} 条 AI 分类为简单，可直接立项`
          : "等待业务员判断是否参与",
    },
    {
      key: "active",
      label: "进行中商机",
      value: activeCount,
      hint: "覆盖入围、询价、定价与文件准备",
    },
    {
      key: "due",
      label: "临近截止",
      value: dueCount,
      hint: "7 个自然日内投标截止",
    },
  ];

  const todos: DashboardTodo[] = todoRows.map((row) => {
    const deadline = row.bidDeadline ? row.bidDeadline.toISOString() : null;
    const days = deadline ? daysUntil(deadline) : null;
    return {
      id: row.id.toString(),
      title: row.title,
      meta: `${noticeSourceName(row.source)} · ${row.purchaser ?? "采购人待补充"}`,
      href: `/notices/${row.id}`,
      dueLabel: deadline ? remainingLabel(deadline) : "未设置截止",
      dueTone: toneOf(days),
      tagKind: "stage",
      tagValue: row.stage,
    };
  });

  const deadlines: DashboardDeadline[] = deadlineRows.map((row) => {
    const iso = row.bidDeadline ? row.bidDeadline.toISOString() : new Date().toISOString();
    return {
      id: row.id.toString(),
      externalId: row.externalId ?? row.id.toString(),
      title: row.title,
      purchaser: row.purchaser ?? "采购人待补充",
      bidDeadline: iso,
      daysLeft: daysUntil(iso) ?? 999,
    };
  });

  return { stats, todos, deadlines };
}
