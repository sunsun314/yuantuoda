"use server";

import type { CrawlerConfig as CrawlerConfigRow } from "@prisma/client";

import { requireManager } from "../authz";
import { prisma } from "../db";
import {
  CRAWLER_DEFAULT_BASE_URLS,
  CRAWLER_SOURCE_OPTIONS,
} from "../dictionaries";
import type {
  ActionResult,
  CrawlerConfig,
  CrawlerLoginMode,
  IdInput,
  SaveCrawlerConfigInput,
} from "../types";
import { writeLog } from "./log";

const LOGIN_MODES: CrawlerLoginMode[] = ["PUBLIC", "PASSWORD", "SESSION"];

function invalid(error: string) {
  return { ok: false as const, code: "INVALID_INPUT", error };
}

function sourceMeta(source: string) {
  return CRAWLER_SOURCE_OPTIONS.find((item) => item.code === source);
}

function normalizeLoginMode(value: unknown): CrawlerLoginMode | null {
  return typeof value === "string" && LOGIN_MODES.includes(value as CrawlerLoginMode)
    ? (value as CrawlerLoginMode)
    : null;
}

function parseTime(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) return undefined;
  return trimmed;
}

function computeNextRun(
  now: Date,
  intervalMinutes: number,
  start: string | null,
  end: string | null,
  enabled: boolean,
): Date | null {
  if (!enabled) return null;
  const candidate = new Date(now.getTime() + intervalMinutes * 60_000);
  if (!start || !end) return candidate;

  const [startHour, startMinute] = start.split(":").map(Number);
  const [endHour, endMinute] = end.split(":").map(Number);
  const startAt = startHour * 60 + startMinute;
  const endAt = endHour * 60 + endMinute;
  const candidateAt = candidate.getHours() * 60 + candidate.getMinutes();

  if (candidateAt >= startAt && candidateAt <= endAt) return candidate;

  const next = new Date(candidate);
  if (candidateAt < startAt) {
    next.setHours(startHour, startMinute, 0, 0);
    return next;
  }
  next.setDate(next.getDate() + 1);
  next.setHours(startHour, startMinute, 0, 0);
  return next;
}

function defaultsFor(source: string) {
  const loginMode: CrawlerLoginMode = "PASSWORD";
  return {
    source,
    baseUrl: CRAWLER_DEFAULT_BASE_URLS[source] ?? "",
    loginMode,
    enabled: true,
    scheduleEnabled: true,
    intervalMinutes: 30,
    dailyStart: "08:30",
    dailyEnd: "18:00",
    maxItemsPerRun: 3,
    retryLimit: 1,
    nextRunAt: computeNextRun(new Date(), 30, "08:30", "18:00", true),
  };
}

function mapConfig(row: CrawlerConfigRow): CrawlerConfig {
  return {
    source: row.source,
    baseUrl: row.baseUrl ?? "",
    loginMode: normalizeLoginMode(row.loginMode) ?? "PASSWORD",
    account: row.account,
    password: row.password,
    enabled: row.enabled,
    scheduleEnabled: row.scheduleEnabled,
    intervalMinutes: row.intervalMinutes,
    dailyStart: row.dailyStart,
    dailyEnd: row.dailyEnd,
    maxItemsPerRun: row.maxItemsPerRun,
    retryLimit: row.retryLimit,
    note: row.note,
    lastRunAt: row.lastRunAt ? row.lastRunAt.toISOString() : null,
    nextRunAt: row.nextRunAt ? row.nextRunAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 读取（不存在则按默认值创建）某个来源的爬虫配置。 */
export async function getCrawlerConfig(
  input: { source: string; actorId?: IdInput },
): Promise<ActionResult<CrawlerConfig>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const source = typeof input.source === "string" ? input.source.trim() : "";
  const meta = sourceMeta(source);
  if (!meta) return invalid("不支持的爬虫来源");

  try {
    let row = await prisma.crawlerConfig.findUnique({ where: { source } });
    if (!row) {
      row = await prisma.crawlerConfig.create({ data: defaultsFor(source) });
    }

    // 中建云采已从公开接口改为账号密码登录，旧配置自动升级。
    if (
      source === "crccep" &&
      (row.loginMode === "PUBLIC" || row.baseUrl?.includes("www.crccep.cn"))
    ) {
      row = await prisma.crawlerConfig.update({
        where: { id: row.id },
        data: {
          loginMode: "PASSWORD",
          baseUrl: CRAWLER_DEFAULT_BASE_URLS[source] ?? "https://bid.crccep.cn/",
          updatedAt: new Date(),
        },
      });
    }

    const latest = await prisma.crawlRun.findFirst({
      where: { source },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: { startedAt: true },
    });
    if (latest && (!row.lastRunAt || latest.startedAt > row.lastRunAt)) {
      row = await prisma.crawlerConfig.update({
        where: { id: row.id },
        data: { lastRunAt: latest.startedAt },
      });
    }

    return { ok: true, data: mapConfig(row) };
  } catch (error) {
    console.error("[getCrawlerConfig] 读取爬虫配置失败", error);
    return { ok: false, error: "爬虫配置加载失败，请稍后重试" };
  }
}

/** 保存基础信息与调度配置。 */
export async function saveCrawlerConfig(
  input: SaveCrawlerConfigInput,
): Promise<ActionResult<CrawlerConfig>> {
  const guard = await requireManager(input.actorId);
  if (!guard.ok) return guard;

  const source = typeof input.source === "string" ? input.source.trim() : "";
  const meta = sourceMeta(source);
  if (!meta) return invalid("不支持的爬虫来源");

  const loginMode = normalizeLoginMode(input.loginMode);
  if (!loginMode) return invalid("登录方式不合法");
  if (source === "crccep" && loginMode !== "PASSWORD") {
    return invalid("中建云采已改为账号密码登录，请选择「账号密码」");
  }

  const intervalMinutes = Math.trunc(Number(input.intervalMinutes));
  if (!Number.isFinite(intervalMinutes) || intervalMinutes < 5 || intervalMinutes > 1440) {
    return invalid("调度间隔需在 5–1440 分钟之间");
  }
  if (source === "crecgec" && intervalMinutes < 30) {
    return invalid("中铁鲁班建议调度间隔不少于 30 分钟，避免超出正常人工操作频率");
  }

  const maxItemsPerRun = Math.trunc(Number(input.maxItemsPerRun));
  if (!Number.isFinite(maxItemsPerRun) || maxItemsPerRun < 1 || maxItemsPerRun > 50) {
    return invalid("每轮最多入库条数需在 1–50 之间");
  }

  const retryLimit = Math.trunc(Number(input.retryLimit));
  if (!Number.isFinite(retryLimit) || retryLimit < 0 || retryLimit > 5) {
    return invalid("失败重试次数需在 0–5 之间");
  }

  const dailyStart = parseTime(input.dailyStart);
  const dailyEnd = parseTime(input.dailyEnd);
  if (dailyStart === undefined || dailyEnd === undefined) {
    return invalid("每日运行时段格式应为 HH:mm");
  }
  if (dailyStart && dailyEnd && dailyStart >= dailyEnd) {
    return invalid("结束时间应晚于开始时间");
  }

  const baseUrl =
    typeof input.baseUrl === "string" && input.baseUrl.trim()
      ? input.baseUrl.trim()
      : CRAWLER_DEFAULT_BASE_URLS[source] ?? "";
  const account =
    typeof input.account === "string" && input.account.trim()
      ? input.account.trim()
      : null;
  const password =
    typeof input.password === "string" && input.password ? input.password : null;
  const note =
    typeof input.note === "string" && input.note.trim() ? input.note.trim() : null;

  const enabled = Boolean(input.enabled);
  const scheduleEnabled = Boolean(input.scheduleEnabled);
  const now = new Date();
  const nextRunAt = computeNextRun(
    now,
    intervalMinutes,
    dailyStart,
    dailyEnd,
    enabled && scheduleEnabled,
  );

  try {
    const existing = await prisma.crawlerConfig.findUnique({ where: { source } });
    const data = {
      source,
      baseUrl,
      loginMode,
      account,
      password,
      enabled,
      scheduleEnabled,
      intervalMinutes,
      dailyStart,
      dailyEnd,
      maxItemsPerRun,
      retryLimit,
      note,
      nextRunAt,
      updatedAt: now,
    };

    const row = existing
      ? await prisma.crawlerConfig.update({ where: { id: existing.id }, data })
      : await prisma.crawlerConfig.create({ data });

    await writeLog({
      userId: guard.actor.id,
      userName: guard.actor.displayName,
      action: "crawler.config.update",
      bizType: "SYSTEM",
      bizId: row.id,
      summary: `更新爬虫配置：${meta.name}`,
      before: existing ? mapConfig(existing) : null,
      after: mapConfig(row),
    });

    return { ok: true, data: mapConfig(row) };
  } catch (error) {
    console.error("[saveCrawlerConfig] 保存爬虫配置失败", error);
    return { ok: false, error: "爬虫配置保存失败，请稍后重试" };
  }
}
