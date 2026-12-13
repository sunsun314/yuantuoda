"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, buttonClass } from "@/components/button";
import { cn } from "@/components/cn";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { readDemoUser, type DemoUser } from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { formatDateTime } from "@/components/format";
import { PageHeader } from "@/components/page-header";
import { useToast } from "@/components/toast";
import {
  activateSkillPackage,
  listSkillPackages,
  resetDefaultSkill,
} from "@/lib/actions/skill";
import {
  SKILL_TYPES,
  skillTypeBySlug,
  type SkillPackageList,
  type SkillPackageSummary,
} from "@/lib/skills";

const MAX_ZIP_SIZE = 10 * 1024 * 1024;

function formatSize(bytes: number | null): string {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function SkillDetailPage() {
  const params = useParams<{ slug: string }>();
  const slug = Array.isArray(params?.slug) ? params.slug[0] : (params?.slug ?? "");
  const meta = skillTypeBySlug(slug);
  const { show } = useToast();

  const [user, setUser] = useState<DemoUser | null | undefined>(undefined);
  const [data, setData] = useState<SkillPackageList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setUser(readDemoUser());
  }, []);

  const allowed = Boolean(
    user && ["MANAGER", "ADMIN"].includes(user.role),
  );

  useEffect(() => {
    if (!allowed || !meta) return;
    let alive = true;
    setLoading(true);
    setError(null);

    listSkillPackages({ type: meta.type, actorId: user?.id })
      .then((result) => {
        if (!alive) return;
        if (result.ok) setData(result.data);
        else setError(result.error);
      })
      .catch(() => {
        if (alive) setError("Skill 列表加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [allowed, meta, reloadToken, user?.id]);

  useEffect(() => {
    setFile(null);
    setData(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [meta?.type]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const handleUpload = useCallback(async () => {
    if (!meta || !file || !user) return;
    if (file.size > MAX_ZIP_SIZE) {
      show("Skill ZIP 不能超过 10MB", "error");
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("type", meta.type);
      formData.append("sourcePage", meta.slug);
      formData.append("actorId", user.id);

      const response = await fetch("/api/skills/upload", {
        method: "POST",
        body: formData,
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        data?: SkillPackageSummary;
      } | null;

      if (!response.ok || !payload?.ok || !payload.data) {
        throw new Error(payload?.error ?? "Skill 上传失败");
      }

      show(
        payload.data.rulesText
          ? `已解析：${payload.data.name} v${payload.data.version}，业务规则 ${payload.data.rulesText.length} 字，可在历史记录中设为当前`
          : `已上传：${payload.data.name} v${payload.data.version}，但未解析出业务规则${
              payload.data.rulesError ? `（${payload.data.rulesError}）` : ""
            }`,
      );
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      reload();
    } catch (uploadError) {
      show(
        uploadError instanceof Error ? uploadError.message : "Skill 上传失败",
        "error",
      );
    } finally {
      setUploading(false);
    }
  }, [file, meta, reload, show, user]);

  const handleActivate = useCallback(
    async (item: SkillPackageSummary) => {
      if (!user) return;
      try {
        const result = await activateSkillPackage({
          packageId: item.id,
          actorId: user.id,
        });
        if (result.ok) {
          show(`已启用 ${item.name} v${item.version}`);
          reload();
        } else {
          show(result.error, "error");
        }
      } catch {
        show("启用 Skill 失败，请稍后重试", "error");
      }
    },
    [reload, show, user],
  );

  const handleReset = useCallback(async () => {
    if (!meta || !user) return;
    const confirmed = window.confirm(
      `确认恢复「${meta.shortLabel}」的默认设置？\n当前上传记录会保留，只切换回系统内置版本。`,
    );
    if (!confirmed) return;

    try {
      const result = await resetDefaultSkill({
        type: meta.type,
        actorId: user.id,
      });
      if (result.ok) {
        show("已恢复系统内置默认 Skill");
        reload();
      } else {
        show(result.error, "error");
      }
    } catch {
      show("恢复默认失败，请稍后重试", "error");
    }
  }, [meta, reload, show, user]);

  if (!meta) {
    return (
      <>
        <PageHeader title="技能规则管理" subtitle="未知的 Skill 类型" />
        <div className="card">
          <EmptyState
            title="没有找到这个 Skill"
            description="链接可能已失效，请从技能规则管理首页重新进入。"
            action={
              <Link href="/skills" className={buttonClass()}>
                返回技能规则管理
              </Link>
            }
          />
        </div>
      </>
    );
  }

  if (user === undefined) {
    return (
      <>
        <PageHeader title={meta.label} subtitle="正在加载…" />
        <div className="card h-48 animate-pulse bg-white" />
      </>
    );
  }

  if (!allowed) {
    return (
      <>
        <PageHeader title={meta.label} subtitle="仅负责人/管理员可访问" />
        <div className="card">
          <EmptyState
            title="没有访问权限"
            description="Skill 包管理会影响后续任务，仅负责人或管理员可以维护。请使用 manager 账号登录。"
            action={
              <Link href="/login" className={buttonClass()}>
                去登录
              </Link>
            }
          />
        </div>
      </>
    );
  }

  const active = data?.active ?? null;
  const columns: DataTableColumn<SkillPackageSummary>[] = [
    {
      key: "version",
      header: "版本 / 名称",
      width: "min-w-[240px]",
      render: (item) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-ink-muted">
              v{item.version}
            </span>
            <span className="truncate text-[13px] font-medium text-ink">
              {item.name}
            </span>
          </div>
          <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-ink-muted">
            {item.description ?? "—"}
          </p>
        </div>
      ),
    },
    {
      key: "feature",
      header: "所属功能",
      width: "min-w-[150px]",
      render: (item) => (
        <span className="text-[12px] text-ink-muted">{item.typeLabel}</span>
      ),
    },
    {
      key: "source",
      header: "来源",
      width: "min-w-[120px]",
      render: (item) => (
        <div className="text-[12px] leading-5">
          <div className={item.isBuiltin ? "text-ink" : "text-brand"}>
            {item.isBuiltin ? "系统内置" : "本地上传"}
          </div>
          <div className="text-ink-faint">{item.uploadedByName ?? "系统"}</div>
        </div>
      ),
    },
    {
      key: "parsed",
      header: "解析记录",
      width: "min-w-[150px]",
      render: (item) => (
        <div className="text-[12px] leading-5 text-ink-muted">
          <div>
            {item.isBuiltin ? "内置配置" : `${item.entryCount} 个文件`}
            <span className="mx-1 text-ink-faint">·</span>
            {formatSize(item.fileSize)}
          </div>
          <div className="max-w-[180px] truncate text-[11px] text-ink-faint" title={item.fileName}>
            {item.fileName}
          </div>
        </div>
      ),
    },
    {
      key: "rules",
      header: "业务规则",
      width: "min-w-[140px]",
      render: (item) =>
        item.rulesText ? (
          <div className="text-[12px] leading-5">
            <div className="text-status-ok">
              已解析 <span className="tabular-nums">{item.rulesText.length}</span> 字
            </div>
            <div
              className="max-w-[160px] truncate text-[11px] text-ink-faint"
              title={item.rulesError ?? item.rulesModel ?? ""}
            >
              {item.rulesModel ?? "—"}
            </div>
          </div>
        ) : (
          <div className="text-[12px] leading-5">
            <div className="text-ink-muted">未解析</div>
            {item.rulesError ? (
              <div
                className="max-w-[160px] truncate text-[11px] text-status-warn"
                title={item.rulesError}
              >
                {item.rulesError}
              </div>
            ) : null}
          </div>
        ),
    },
    {
      key: "time",
      header: "上传 / 启用时间",
      width: "min-w-[150px]",
      render: (item) => (
        <div className="text-[12px] leading-5 text-ink-muted">
          <div>{formatDateTime(item.createdAt)}</div>
          {item.activatedAt ? (
            <div className="text-[11px] text-ink-faint">
              启用 {formatDateTime(item.activatedAt)}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: "status",
      header: "状态",
      width: "min-w-[90px]",
      render: (item) =>
        item.isActive ? (
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded bg-status-ok/10 px-2 py-0.5 text-[11px] font-medium text-status-ok">
            <span className="h-1.5 w-1.5 rounded-full bg-status-ok" />
            当前使用
          </span>
        ) : (
          <span className="text-[12px] text-ink-faint">可用</span>
        ),
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      width: "min-w-[140px]",
      render: (item) => (
        <div className="flex items-center justify-end gap-2">
          {item.fileUrl ? (
            <a
              href={item.fileUrl}
              className="text-[12px] text-brand hover:text-brand-dark"
              target="_blank"
              rel="noreferrer"
            >
              下载文件
            </a>
          ) : null}
          {item.isActive ? (
            <span className="text-[12px] font-medium text-ink-faint">当前使用</span>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => handleActivate(item)}>
              设为当前
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader title={meta.label} subtitle={meta.description} />

      <div className="mb-4 border-b border-line">
        <nav className="-mb-px flex flex-wrap gap-1" aria-label="技能分类">
          {SKILL_TYPES.map((item) => (
            <Link
              key={item.type}
              href={`/skills/${item.slug}`}
              aria-current={item.type === meta.type ? "page" : undefined}
              className={cn(
                "inline-flex h-10 items-center border-b-2 px-3 text-[13px] transition-colors",
                item.type === meta.type
                  ? "border-brand font-medium text-brand"
                  : "border-transparent text-ink-muted hover:border-line hover:text-ink",
              )}
            >
              {item.shortLabel}
            </Link>
          ))}
        </nav>
      </div>

      {error ? (
        <div className="card mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <span className="text-[13px] text-status-danger">{error}</span>
          <Button size="sm" variant="secondary" onClick={reload}>
            重试
          </Button>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <section className="card px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[14px] font-semibold text-ink">当前使用</h2>
                {active ? (
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[11px] font-medium leading-4",
                      active.isBuiltin
                        ? "bg-surface text-ink-muted"
                        : "bg-brand-soft text-brand",
                    )}
                  >
                    {active.isBuiltin ? "系统内置" : "本地上传"}
                  </span>
                ) : null}
              </div>
              {active ? (
                <>
                  <div className="mt-2 flex flex-wrap items-baseline gap-2">
                    <span className="text-[15px] font-semibold text-ink">
                      {active.name}
                    </span>
                    <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] tabular-nums text-ink-muted">
                      v{active.version}
                    </span>
                  </div>
                  <p className="mt-1.5 max-w-2xl text-[12px] leading-5 text-ink-muted">
                    {active.description ?? "暂无描述"}
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[12px] leading-5 text-ink-muted">
                    <div>
                      来源：
                      <span className="text-ink">
                        {active.isBuiltin ? "系统默认" : active.uploadedByName ?? "本地上传"}
                      </span>
                    </div>
                    <div>
                      解析文件：
                      <span className="text-ink">
                        {active.isBuiltin ? "内置配置" : `${active.entryCount} 个`}
                      </span>
                    </div>
                    <div>
                      文件大小：
                      <span className="text-ink">{formatSize(active.fileSize)}</span>
                    </div>
                    <div>
                      启用时间：
                      <span className="text-ink">
                        {active.activatedAt ? formatDateTime(active.activatedAt) : "—"}
                      </span>
                    </div>
                  </div>

                  {!active.isBuiltin ? (
                    active.rulesText ? (
                      <details className="mt-3 rounded-md border border-line bg-surface/40 px-3 py-2">
                        <summary className="cursor-pointer text-[12px] font-medium text-ink">
                          业务规则（{active.rulesText.length} 字 · {active.rulesModel ?? "—"}）
                        </summary>
                        <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap text-[12px] leading-5 text-ink-muted">
{active.rulesText}
                        </pre>
                        {active.rulesError ? (
                          <p className="mt-1 text-[11px] text-status-warn">
                            解析提示：{active.rulesError}
                          </p>
                        ) : null}
                      </details>
                    ) : (
                      <p className="mt-3 rounded-md border border-status-warn/30 bg-status-warn/5 px-3 py-2 text-[12px] text-status-warn">
                        该 Skill 还没有解析出业务规则，启用后不会追加到提示词。
                        {active.rulesError ? `（${active.rulesError}）` : ""}
                      </p>
                    )
                  ) : (
                    <p className="mt-3 rounded-md bg-surface px-3 py-2 text-[12px] text-ink-muted">
                      系统内置版本没有额外业务规则，启用时使用默认提示词。
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-2 text-[12px] text-ink-muted">
                  当前还没有启用的 Skill。
                </p>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {active?.fileUrl ? (
                <a
                  href={active.fileUrl}
                  className={buttonClass({ variant: "secondary", size: "sm" })}
                  target="_blank"
                  rel="noreferrer"
                >
                  下载当前 ZIP
                </a>
              ) : null}
              <Button
                size="sm"
                variant="secondary"
                onClick={handleReset}
                disabled={active?.isBuiltin ?? false}
              >
                {active?.isBuiltin ? "当前已是默认" : "恢复默认设置"}
              </Button>
            </div>
          </div>
        </section>

        <section className="card px-5 py-4">
          <h2 className="text-[14px] font-semibold text-ink">上传 Skill 文档</h2>
          <p className="mt-1 text-[12px] leading-5 text-ink-muted">
            支持直接上传 Skill.md，或包含 SKILL.md 的 ZIP 包。
            上传后会自动调用 AI 提取其中的业务规则，保存到数据库；启用后追加到对应 AI 提示词。
          </p>

          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.zip,text/markdown,application/zip"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            className="mt-3 block w-full cursor-pointer rounded-md border border-dashed border-line bg-surface/40 px-3 py-3 text-[12px] text-ink-muted file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-brand-soft file:px-3 file:py-1.5 file:text-[12px] file:font-medium file:text-brand"
          />

          {file ? (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface px-3 py-2 text-[12px]">
              <span className="min-w-0 truncate text-ink" title={file.name}>
                {file.name}
              </span>
              <span className="shrink-0 text-ink-muted">{formatSize(file.size)}</span>
            </div>
          ) : (
            <p className="mt-2 text-[11px] leading-5 text-ink-faint">
              支持 .md / .zip，最大 10MB；上传后自动解析业务规则，但不会自动启用。
            </p>
          )}

          <div className="mt-3 flex justify-end">
            <Button onClick={handleUpload} disabled={!file || uploading}>
              {uploading ? "上传并解析规则中…" : "上传并解析规则"}
            </Button>
          </div>
        </section>
      </div>

      <section className="card mt-4 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-ink">版本与解析记录</h2>
            <p className="mt-0.5 text-[12px] text-ink-muted">
              共 {data?.items.length ?? 0} 个版本；设为当前后，该类任务会使用对应 Skill。
            </p>
          </div>
          <span className="text-[12px] text-ink-faint">
            本地存储：skill_package + storage/skills
          </span>
        </div>

        <div className="mt-3">
          <DataTable
            columns={columns}
            rows={data?.items ?? []}
            rowKey={(item) => item.id}
            loading={loading}
            loadingRows={3}
            rowClassName={(item) => (item.isActive ? "bg-brand-soft/40" : undefined)}
            empty={
              <EmptyState
                title="还没有 Skill 记录"
                description="上传一个 ZIP 包，或恢复系统内置默认设置。"
              />
            }
          />
        </div>
      </section>
    </>
  );
}
