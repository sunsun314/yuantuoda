"use client";

import { useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/button";
import { readDemoUser, type DemoUser } from "@/components/demo-user";
import { formatDateTime } from "@/components/format";
import { useToast } from "@/components/toast";
import { getCrawlerConfig, saveCrawlerConfig } from "@/lib/actions/crawler-config";
import type { CrawlerConfig, CrawlerLoginMode } from "@/lib/types";

const LOGIN_MODE_OPTIONS: Array<{
  value: CrawlerLoginMode;
  label: string;
  hint: string;
}> = [
  {
    value: "PUBLIC",
    label: "公开接口",
    hint: "无需登录，直接读取公开公告接口。",
  },
  {
    value: "PASSWORD",
    label: "账号密码",
    hint: "使用平台账号密码登录，适合有登录表单的来源。",
  },
  {
    value: "SESSION",
    label: "人工登录会话",
    hint: "先人工登录并保存会话，采集时复用该会话。",
  },
];

function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={className}>
      <span className="mb-1.5 block text-[12px] text-ink-muted">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] leading-4 text-ink-faint">{hint}</span> : null}
    </label>
  );
}

interface FormState {
  loginMode: CrawlerLoginMode;
  account: string;
  password: string;
  baseUrl: string;
  enabled: boolean;
  scheduleEnabled: boolean;
  intervalMinutes: string;
  dailyStart: string;
  dailyEnd: string;
  maxItemsPerRun: string;
  retryLimit: string;
  note: string;
}

function toFormState(config: CrawlerConfig): FormState {
  return {
    loginMode: config.loginMode,
    account: config.account ?? "",
    password: config.password ?? "",
    baseUrl: config.baseUrl,
    enabled: config.enabled,
    scheduleEnabled: config.scheduleEnabled,
    intervalMinutes: String(config.intervalMinutes),
    dailyStart: config.dailyStart ?? "",
    dailyEnd: config.dailyEnd ?? "",
    maxItemsPerRun: String(config.maxItemsPerRun),
    retryLimit: String(config.retryLimit),
    note: config.note ?? "",
  };
}

export function CrawlerConfigPanel({
  source,
  sourceLabel,
}: {
  source: string;
  sourceLabel: string;
}) {
  const { show } = useToast();
  const [user, setUser] = useState<DemoUser | null | undefined>(undefined);
  const [config, setConfig] = useState<CrawlerConfig | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setUser(readDemoUser());
  }, []);

  const allowed = Boolean(user && ["MANAGER", "ADMIN"].includes(user.role));

  useEffect(() => {
    if (!user || !allowed) return;
    let alive = true;
    setLoading(true);
    setError(null);
    getCrawlerConfig({ source, actorId: user.id })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          setConfig(result.data);
          setForm(toFormState(result.data));
        } else {
          setError(result.error);
        }
      })
      .catch(() => {
        if (alive) setError("爬虫配置加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [allowed, source, user]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => (current ? { ...current, [key]: value } : current));
    setError(null);
  };

  const loginModeOptions =
    source === "crccep"
      ? LOGIN_MODE_OPTIONS.filter((item) => item.value === "PASSWORD")
      : LOGIN_MODE_OPTIONS;

  const handleSave = async () => {
    if (!user || !form) return;
    const intervalMinutes = Number(form.intervalMinutes);
    const maxItemsPerRun = Number(form.maxItemsPerRun);
    const retryLimit = Number(form.retryLimit);
    if (!Number.isFinite(intervalMinutes) || intervalMinutes < 5 || intervalMinutes > 1440) {
      setError("调度间隔需在 5–1440 分钟之间");
      return;
    }
    if (!Number.isFinite(maxItemsPerRun) || maxItemsPerRun < 1 || maxItemsPerRun > 50) {
      setError("每轮最多入库条数需在 1–50 之间");
      return;
    }
    if (!Number.isFinite(retryLimit) || retryLimit < 0 || retryLimit > 5) {
      setError("失败重试次数需在 0–5 之间");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const result = await saveCrawlerConfig({
        source,
        actorId: user.id,
        loginMode: form.loginMode,
        account: form.account,
        password: form.password,
        baseUrl: form.baseUrl,
        enabled: form.enabled,
        scheduleEnabled: form.scheduleEnabled,
        intervalMinutes,
        dailyStart: form.dailyStart || null,
        dailyEnd: form.dailyEnd || null,
        maxItemsPerRun,
        retryLimit,
        note: form.note,
      });
      if (result.ok) {
        setConfig(result.data);
        setForm(toFormState(result.data));
        show("爬虫配置已保存");
      } else {
        setError(result.error);
      }
    } catch {
      setError("爬虫配置保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  if (user === undefined) {
    return <div className="card h-64 animate-pulse bg-white" />;
  }

  if (!allowed) {
    return null;
  }

  if (loading && !form) {
    return <div className="card h-64 animate-pulse bg-white" />;
  }

  if (!form) {
    return error ? (
      <div className="card px-4 py-3 text-[13px] text-status-danger">{error}</div>
    ) : null;
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-semibold text-ink">基础信息</h2>
              <p className="mt-1 text-[12px] leading-5 text-ink-muted">
                {sourceLabel} 的登录方式与账号信息，仅用于采集任务。
              </p>
            </div>
            <span className="rounded bg-surface px-2 py-1 text-[11px] text-ink-faint">
              {source}
            </span>
          </div>

          <div className="mt-4 grid gap-4">
            <Field
              label="登录方式"
              hint={
                LOGIN_MODE_OPTIONS.find((item) => item.value === form.loginMode)?.hint
              }
            >
              <select
                className="select w-full"
                value={form.loginMode}
                onChange={(event) =>
                  update("loginMode", event.target.value as CrawlerLoginMode)
                }
              >
                {loginModeOptions.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>

            {source === "crccep" ? (
              <div className="rounded-md border border-brand/20 bg-brand-soft/40 px-3 py-2 text-[12px] leading-5 text-ink-muted">
                登录身份固定为「客户及供应商」，脚本会自动选择并校验，不会使用中国铁建、分供商等身份。
              </div>
            ) : null}

            {source === "crecgec" ? (
              <div className="rounded-md border border-brand/20 bg-brand-soft/40 px-3 py-2 text-[12px] leading-5 text-ink-muted">
                账号密码用于自动登录，图片验证码会自动识别。识别失败时执行一次
                <code className="mx-1 rounded bg-white px-1 py-0.5 text-[11px]">npm run crawler:login</code>
                人工登录，之后自动复用会话。
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-4">
              <Field
                label="账号"
                hint={form.loginMode === "PUBLIC" ? "公开接口无需账号" : "用于登录平台"}
              >
                <input
                  className="input"
                  value={form.account}
                  disabled={form.loginMode === "PUBLIC"}
                  onChange={(event) => update("account", event.target.value)}
                  placeholder="例如：crawler01"
                  autoComplete="off"
                />
              </Field>
              <Field
                label="密码"
                hint={
                  form.loginMode === "PUBLIC"
                    ? "公开接口无需密码"
                    : "演示环境明文保存，正式版应加密"
                }
              >
                <input
                  className="input"
                  type="password"
                  value={form.password}
                  disabled={form.loginMode === "PUBLIC"}
                  onChange={(event) => update("password", event.target.value)}
                  placeholder="请输入平台密码"
                  autoComplete="new-password"
                />
              </Field>
            </div>

            <Field label="平台地址">
              <input
                className="input"
                value={form.baseUrl}
                onChange={(event) => update("baseUrl", event.target.value)}
                placeholder="https://"
              />
            </Field>

            <Field label="备注" hint="采集范围、注意事项等，自由填写。">
              <textarea
                className="input h-[64px] resize-none py-2 leading-5"
                value={form.note}
                onChange={(event) => update("note", event.target.value)}
                placeholder="例如：只采集广东省招标公告"
              />
            </Field>

            <label className="flex items-center gap-2 text-[13px] text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 accent-blue-600"
                checked={form.enabled}
                onChange={(event) => update("enabled", event.target.checked)}
              />
              启用该爬虫
            </label>
          </div>
        </section>

        <section className="card px-5 py-4">
          <div>
            <h2 className="text-[14px] font-semibold text-ink">调度配置</h2>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              控制采集频率、每日运行时段和单轮处理量；调度器按此配置运行。
            </p>
          </div>

          <div className="mt-4 grid gap-4">
            <label className="flex items-center gap-2 text-[13px] text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 accent-blue-600"
                checked={form.scheduleEnabled}
                onChange={(event) => update("scheduleEnabled", event.target.checked)}
              />
              启用定时调度
            </label>

            <div className="grid grid-cols-2 gap-4">
              <Field
                label="调度间隔（分钟）"
                hint={
                  source === "crecgec"
                    ? "中铁鲁班最少 30 分钟，最大 1440 分钟。"
                    : "最小 5 分钟，最大 1440 分钟。"
                }
              >
                <input
                  className="input"
                  inputMode="numeric"
                  value={form.intervalMinutes}
                  onChange={(event) => update("intervalMinutes", event.target.value)}
                  placeholder="30"
                />
              </Field>
              {source === "daqihui" ? (
                <Field
                  label="每轮入库节奏"
                  hint="大企汇不限制每轮总条数，按固定间隔逐条处理。"
                >
                  <div className="rounded-md border border-line bg-surface px-3 py-2 text-[12px] leading-5 text-ink-muted">
                    不带附件：10 秒/条
                    <br />
                    带附件：10~30 秒随机/条
                  </div>
                </Field>
              ) : (
                <Field label="每轮最多入库" hint="建议 1–10 条，避免一次抓取过多。">
                  <input
                    className="input"
                    inputMode="numeric"
                    value={form.maxItemsPerRun}
                    onChange={(event) => update("maxItemsPerRun", event.target.value)}
                    placeholder="3"
                  />
                </Field>
              )}
              <Field label="每日开始时间" hint="留空表示全天可运行。">
                <input
                  type="time"
                  className="input"
                  value={form.dailyStart}
                  onChange={(event) => update("dailyStart", event.target.value)}
                />
              </Field>
              <Field label="每日结束时间">
                <input
                  type="time"
                  className="input"
                  value={form.dailyEnd}
                  onChange={(event) => update("dailyEnd", event.target.value)}
                />
              </Field>
              <Field label="失败重试次数" hint="单轮失败后的重试次数，0–5。" className="col-span-2">
                <input
                  className="input"
                  inputMode="numeric"
                  value={form.retryLimit}
                  onChange={(event) => update("retryLimit", event.target.value)}
                  placeholder="1"
                />
              </Field>
            </div>

            <div className="rounded-md bg-surface px-3 py-2 text-[12px] leading-5 text-ink-muted">
              <div>上次运行：{formatDateTime(config?.lastRunAt)}</div>
              <div>下次运行：{formatDateTime(config?.nextRunAt)}</div>
            </div>
          </div>
        </section>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="text-[12px] text-status-danger">{error}</div>
        <Button onClick={handleSave} disabled={saving}>
          {saving ? "保存中…" : "保存配置"}
        </Button>
      </div>
    </div>
  );
}
