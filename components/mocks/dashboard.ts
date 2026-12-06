// DEMO_MOCK: 主看板聚合数据。后续替换为 listNotices + listLogs 的服务端聚合结果。

import { daysUntil } from "@/components/format";
import { getAllNoticesMock } from "./notices";
import type { OpportunityStage } from "./types";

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

const ACTIVE_STAGES: OpportunityStage[] = [
  "SHORTLISTED",
  "SOURCING",
  "QUOTED",
  "SUPPLIER_SELECTED",
  "VERIFIED",
  "PRICED",
  "DOC_READY",
];

const CLOSED_STAGES: OpportunityStage[] = ["WON", "LOST", "ABANDONED", "FAILED"];

export function getDashboardMock(): {
  stats: DashboardStat[];
  todos: DashboardTodo[];
  deadlines: DashboardDeadline[];
} {
  const notices = getAllNoticesMock();

  const pending = notices.filter((notice) => {
    if (notice.stage !== "NEW" || notice.noticeStatus === "IGNORED") return false;
    const days = daysUntil(notice.bidDeadline);
    return days === null || days >= 0;
  });
  const active = notices.filter((notice) => ACTIVE_STAGES.includes(notice.stage));
  const dueSoon = notices.filter((notice) => {
    if (CLOSED_STAGES.includes(notice.stage)) return false;
    const days = daysUntil(notice.bidDeadline);
    return days !== null && days >= 0 && days <= 7;
  });
  const highMatch = pending.filter(
    (notice) => notice.parsedJson.classification === "SIMPLE",
  ).length;

  const stats: DashboardStat[] = [
    {
      key: "pending",
      label: "待处理标讯",
      value: pending.length,
      hint: `其中 ${highMatch} 条 AI 分类为简单，可直接立项`,
    },
    {
      key: "active",
      label: "进行中商机",
      value: active.length,
      hint: "覆盖询价、核实、定价与文件准备",
    },
    {
      key: "due",
      label: "临近截止",
      value: dueSoon.length,
      hint: "7 个自然日内投标截止",
    },
  ];

  const allTodos: DashboardTodo[] = [
    {
      id: "todo-1",
      title: "选定劳保用品供应商",
      meta: "DEMO-001 · 3 家报价已归一，待比价定商",
      href: "/opportunities/1/quotes",
      dueLabel: "今天 18:00",
      dueTone: "danger",
      tagKind: "quote",
      tagValue: "NORMALIZED",
    },
    {
      id: "todo-2",
      title: "补充非标件缺失字段",
      meta: "DEMO-002 · 缺失材质要求、表面处理等 3 项",
      href: "/notices/2",
      dueLabel: "明天 12:00",
      dueTone: "warn",
      tagKind: "stage",
      tagValue: "NEW",
    },
    {
      id: "todo-3",
      title: "确认办公设备标讯是否参与",
      meta: "DEMO-003 · AI 分类未知，需人工判断",
      href: "/notices/3",
      dueLabel: "后天 10:00",
      dueTone: "normal",
      tagKind: "stage",
      tagValue: "NEW",
    },
  ];

  const todos = allTodos.filter((todo) => {
    const match = todo.href.match(/\/(?:notices|opportunities)\/(\d+)/);
    if (!match) return true;
    const notice = notices.find((item) => item.id === match[1]);
    if (!notice) return true;
    const days = daysUntil(notice.bidDeadline);
    return days === null || days >= 0;
  });

  const deadlines: DashboardDeadline[] = notices
    .filter((notice) => !CLOSED_STAGES.includes(notice.stage))
    .map((notice) => ({
      id: notice.id,
      externalId: notice.externalId,
      title: notice.title,
      purchaser: notice.purchaser,
      bidDeadline: notice.bidDeadline,
      daysLeft: daysUntil(notice.bidDeadline) ?? 999,
    }))
    .filter((item) => item.daysLeft >= 0)
    .sort((a, b) => a.daysLeft - b.daysLeft)
    .slice(0, 4);

  return { stats, todos, deadlines };
}
