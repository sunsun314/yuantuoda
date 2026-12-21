"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";

import { Button, buttonClass } from "@/components/button";
import { readDemoUser, type DemoUser } from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { formatDateTime } from "@/components/format";
import { ManagementHubTabs } from "@/components/management-hub-tabs";
import { PageHeader } from "@/components/page-header";
import { useToast } from "@/components/toast";
import {
  deleteQuoteTemplate,
  listQuoteTemplates,
} from "@/lib/actions/quote-template";
import type { QuoteTemplateItem } from "@/lib/types";

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function previewHref(fileUrl: string): string {
  return fileUrl.startsWith("/files/")
    ? `/preview/${fileUrl.slice("/files/".length)}`
    : fileUrl;
}

export default function QuoteTemplatesPage() {
  const { show } = useToast();
  const [user, setUser] = useState<DemoUser | null | undefined>(undefined);
  const [items, setItems] = useState<QuoteTemplateItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);

  useEffect(() => {
    setUser(readDemoUser());
  }, []);

  const allowed = Boolean(
    user && ["MANAGER", "ADMIN"].includes(user.role),
  );

  useEffect(() => {
    if (!user || !allowed) return;
    let alive = true;
    setLoading(true);
    setError(null);
    listQuoteTemplates({ actorId: user.id })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          setItems(result.data);
        } else {
          setItems([]);
          setError(result.error);
        }
      })
      .catch(() => {
        if (alive) {
          setItems([]);
          setError("报价模板加载失败，请稍后重试");
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [allowed, reloadToken, user]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const handleUpload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user) return;
    if (!file) {
      setUploadError("请选择 .docx 或 .doc 模板文件");
      return;
    }
    setUploading(true);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("name", name.trim());
      formData.append("description", description.trim());
      formData.append("actorId", user.id);
      const response = await fetch("/api/quote-templates/upload", {
        method: "POST",
        body: formData,
      });
      const payload = (await response.json().catch(() => null)) as
        | { ok?: boolean; error?: string }
        | null;
      if (!response.ok || !payload?.ok) {
        setUploadError(payload?.error ?? "模板上传失败，请稍后重试");
        return;
      }
      show("报价模板已上传");
      setName("");
      setDescription("");
      setFile(null);
      setFileInputKey((key) => key + 1);
      reload();
    } catch {
      setUploadError("模板上传失败，请稍后重试");
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (item: QuoteTemplateItem) => {
    if (!user) return;
    if (!window.confirm(`确认删除报价模板「${item.name}」？删除后不可恢复。`)) {
      return;
    }
    try {
      const result = await deleteQuoteTemplate({
        id: item.id,
        actorId: user.id,
      });
      if (result.ok) {
        show("报价模板已删除");
        reload();
      } else {
        show(result.error, "error");
      }
    } catch {
      show("删除模板失败，请稍后重试", "error");
    }
  };

  if (user === undefined) {
    return (
      <>
        <PageHeader title="管理智能仓" subtitle="正在加载…" />
        <div className="card h-48 animate-pulse bg-white" />
      </>
    );
  }

  if (!allowed) {
    return (
      <>
        <PageHeader title="管理智能仓" subtitle="仅负责人或管理员可访问" />
        <div className="card">
          <EmptyState
            title="没有访问权限"
            description="报价文件模板仅负责人或管理员可以维护，请使用 manager 账号登录。"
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

  return (
    <>
      <PageHeader
        title="管理智能仓"
        subtitle={`报价文件模板 · ${items?.length ?? 0} 个模板 · 仅负责人/管理员可维护`}
      />

      <ManagementHubTabs />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)]">
        <div className="space-y-4">
          {error ? (
            <div className="card px-4 py-3 text-[14px] text-status-danger">
              {error}
            </div>
          ) : null}
          {loading ? (
            <div className="card h-48 animate-pulse bg-white" />
          ) : (items?.length ?? 0) === 0 ? (
            <div className="card">
              <EmptyState
                title="还没有报价文件模板"
                description="在右侧上传固定格式的 Word 报价模板；生成报价文件时可选择使用。"
              />
            </div>
          ) : (
            <div className="space-y-3">
              {(items ?? []).map((item) => (
                <section key={item.id} className="card px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-[14px] font-semibold text-ink">
                          {item.name}
                        </h2>
                        <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] text-ink-muted">
                          {formatSize(item.fileSize)}
                        </span>
                      </div>
                      <p className="mt-1 text-[13px] leading-5 text-ink-muted">
                        {item.description || "暂无模板说明"}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-faint">
                        <span>文件：{item.fileName}</span>
                        <span>上传人：{item.uploadedByName ?? "系统"}</span>
                        <span>上传时间：{formatDateTime(item.createdAt)}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <a
                        href={item.fileUrl}
                        download={item.fileName}
                        className={buttonClass({ variant: "secondary", size: "sm" })}
                      >
                        下载
                      </a>
                      <a
                        href={previewHref(item.fileUrl)}
                        target="_blank"
                        rel="noreferrer"
                        className={buttonClass({ variant: "secondary", size: "sm" })}
                      >
                        预览
                      </a>
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => void handleDelete(item)}
                      >
                        删除
                      </Button>
                    </div>
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>

        <aside className="space-y-4">
          <form className="card px-5 py-4" onSubmit={handleUpload}>
            <h2 className="text-[14px] font-semibold text-ink">上传报价模板</h2>
            <p className="mt-1 text-[13px] leading-5 text-ink-muted">
              支持 .docx / .doc。模板内可使用下方占位符，并保留一张带表头的报价表。
            </p>
            <div className="mt-4 space-y-3">
              <label className="block">
                <span className="mb-1 block text-[13px] text-ink-muted">模板名称</span>
                <input
                  className="input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="例如：标准报价文件模板"
                  maxLength={100}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[13px] text-ink-muted">模板说明</span>
                <textarea
                  className="input h-[72px] resize-none py-2 leading-5"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="适用场景、注意事项等（可选）"
                  maxLength={500}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[13px] text-ink-muted">模板文件</span>
                <input
                  key={fileInputKey}
                  type="file"
                  accept=".docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword"
                  onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  className="block w-full text-[13px] text-ink-muted file:mr-3 file:rounded-md file:border-0 file:bg-brand-soft file:px-3 file:py-1.5 file:text-[13px] file:font-medium file:text-brand"
                />
              </label>
              {uploadError ? (
                <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[13px] text-status-danger">
                  {uploadError}
                </p>
              ) : null}
              <Button type="submit" disabled={uploading} className="w-full">
                {uploading ? "上传中…" : "上传模板"}
              </Button>
            </div>
          </form>

          <section className="card px-5 py-4">
            <h2 className="text-[14px] font-semibold text-ink">模板占位符说明</h2>
            <p className="mt-1 text-[13px] leading-5 text-ink-muted">
              模板正文或表格中可使用 <code className="rounded bg-surface px-1">{"{{占位符}}"}</code> 自动替换：
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5 text-[12px] text-ink-muted">
              {[
                "项目名称",
                "项目编号",
                "招标编号",
                "采购人",
                "公司名称",
                "投标人名称",
                "统一社会信用代码",
                "法定代表人",
                "地址",
                "联系人",
                "联系电话",
                "日期",
                "投标总价",
                "投标总价大写",
              ].map((key) => (
                <span key={key} className="rounded bg-surface px-1.5 py-0.5">
                  {`{{${key}}}`}
                </span>
              ))}
            </div>
            <p className="mt-3 text-[12px] leading-5 text-ink-faint">
              同时继续支持原招标 Word 常用的落款标签（如“报价单位名称：”“承诺单位：”“法定代表人”等）。报价表会按表头自动匹配名称、规格、单位、数量、价格、品牌等列。
            </p>
          </section>
        </aside>
      </div>
    </>
  );
}
