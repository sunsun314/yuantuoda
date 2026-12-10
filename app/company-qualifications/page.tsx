"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, buttonClass } from "@/components/button";
import { CompanyDialog, type CompanyFormInput } from "@/components/company-dialog";
import { readDemoUser, type DemoUser } from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { ManagementHubTabs } from "@/components/management-hub-tabs";
import { PageHeader } from "@/components/page-header";
import { useToast } from "@/components/toast";
import {
  createCompany,
  deleteCompany,
  listCompanies,
  updateCompany,
} from "@/lib/actions/company";
import type { CompanyItem } from "@/lib/types";

const PAGE_SIZE = 12;

function isManagerRole(role: string): boolean {
  return role === "MANAGER" || role === "ADMIN";
}

function CompanyImageThumb({
  label,
  url,
}: {
  label: string;
  url: string | null;
}) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] leading-4 text-ink-faint">{label}</div>
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" title={`查看${label}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={label}
            className="mt-1 h-12 w-full rounded border border-line bg-white object-contain"
          />
        </a>
      ) : (
        <div className="mt-1 flex h-12 items-center justify-center rounded border border-dashed border-line text-[10px] text-ink-faint">
          未上传
        </div>
      )}
    </div>
  );
}

export default function CompanyQualificationsPage() {
  const { show } = useToast();
  const [currentUser, setCurrentUser] = useState<DemoUser | null | undefined>(undefined);
  const [items, setItems] = useState<CompanyItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState("ALL");
  const [page, setPage] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
  const [dialog, setDialog] = useState<{
    mode: "create" | "edit";
    item: CompanyItem | null;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setCurrentUser(readDemoUser());
  }, []);

  const allowed = currentUser ? isManagerRole(currentUser.role) : false;

  useEffect(() => {
    if (!currentUser || !allowed) return;
    let alive = true;
    setLoading(true);
    setError(null);

    listCompanies({
      actorId: currentUser.id,
      keyword: keyword || undefined,
      status: status === "ALL" ? "ALL" : (status as "ACTIVE" | "INACTIVE"),
      page,
      pageSize: PAGE_SIZE,
    })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          setItems(result.data.items);
          setTotal(result.data.total);
        } else {
          setError(result.error);
          setItems([]);
          setTotal(0);
        }
      })
      .catch(() => {
        if (alive) setError("公司列表加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [allowed, currentUser, keyword, page, reloadToken, status]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const handleSubmit = useCallback(
    async (input: CompanyFormInput) => {
      if (!currentUser || !dialog) return;
      setSaving(true);
      setFormError(null);
      try {
        const result =
          dialog.mode === "create"
            ? await createCompany({ actorId: currentUser.id, ...input })
            : await updateCompany({
                actorId: currentUser.id,
                id: dialog.item?.id ?? "",
                ...input,
              });
        if (result.ok) {
          show(dialog.mode === "create" ? "公司已新增" : "公司已更新");
          setDialog(null);
          reload();
        } else {
          setFormError(result.error);
        }
      } catch {
        setFormError("保存失败，请稍后重试");
      } finally {
        setSaving(false);
      }
    },
    [currentUser, dialog, reload, show],
  );

  const handleDelete = useCallback(
    async (company: CompanyItem) => {
      if (!currentUser) return;
      if (!window.confirm(`确认删除公司「${company.name}」？`)) return;
      const result = await deleteCompany({ actorId: currentUser.id, id: company.id });
      if (result.ok) {
        show("公司已删除");
        reload();
      } else {
        show(result.error, "error");
      }
    },
    [currentUser, reload, show],
  );

  if (currentUser === undefined) {
    return (
      <div className="card p-6">
        <div className="h-4 w-40 animate-pulse rounded bg-line" />
      </div>
    );
  }

  if (!currentUser || !allowed) {
    return (
      <>
        <PageHeader title="管理智能仓" subtitle="仅负责人或管理员可访问" />
        <div className="card">
          <EmptyState
            title="没有访问权限"
            description="当前账号不是负责人/管理员，请使用 manager 账号登录。"
            action={
              <a href="/login" className={buttonClass()}>
                去登录
              </a>
            }
          />
        </div>
      </>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <PageHeader
        title="管理智能仓"
        subtitle={`公司资质信息管理 · 共 ${total} 家公司 · 仅负责人/管理员可维护`}
        actions={
          <Button
            onClick={() => {
              setFormError(null);
              setDialog({ mode: "create", item: null });
            }}
          >
            新增公司
          </Button>
        }
      />

      <ManagementHubTabs />

      <FilterBar
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setKeyword("");
                setStatus("ALL");
                setPage(1);
              }}
            >
              重置
            </Button>
            <Button onClick={() => setPage(1)}>查询</Button>
          </>
        }
      >
        <FilterField label="关键词" className="w-[260px]">
          <input
            className="input"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="公司全称 / 简称 / 信用代码 / 联系人"
            autoComplete="off"
          />
        </FilterField>
        <FilterField label="状态" className="w-[150px]">
          <select
            className="select w-full"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="ALL">全部状态</option>
            <option value="ACTIVE">启用</option>
            <option value="INACTIVE">停用</option>
          </select>
        </FilterField>
      </FilterBar>

      {error ? (
        <div className="card mb-4 px-4 py-3 text-[13px] text-status-danger">{error}</div>
      ) : null}

      {loading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <div key={index} className="card h-40 animate-pulse bg-surface" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="card">
          <EmptyState
            title="还没有公司"
            description="新增公司后，可维护公司全称、简称、联系人、地址、电话与公司公章。"
            action={
              <Button
                onClick={() => {
                  setFormError(null);
                  setDialog({ mode: "create", item: null });
                }}
              >
                新增公司
              </Button>
            }
          />
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {items.map((company) => (
            <section key={company.id} className="card flex flex-col px-4 py-3.5">
              <div className="flex items-start gap-3">
                {company.sealUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={company.sealUrl}
                    alt={`${company.name}公章`}
                    className="h-16 w-16 shrink-0 rounded-md border border-line bg-white object-contain"
                  />
                ) : (
                  <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md border border-dashed border-line text-[11px] text-ink-faint">
                    无公章
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div
                        className="truncate text-[14px] font-semibold text-ink"
                        title={company.name}
                      >
                        {company.name}
                      </div>
                      <div className="mt-0.5 truncate text-[12px] text-ink-muted">
                        {company.shortName ?? "—"}
                      </div>
                    </div>
                    {company.status === "INACTIVE" ? (
                      <span className="shrink-0 rounded bg-line px-1.5 py-0.5 text-[10px] text-ink-muted">
                        停用
                      </span>
                    ) : (
                      <span className="shrink-0 rounded bg-status-ok/10 px-1.5 py-0.5 text-[10px] text-status-ok">
                        启用
                      </span>
                    )}
                  </div>
                  <dl className="mt-2 space-y-1 text-[12px] leading-5">
                    <div className="flex gap-1.5">
                      <dt className="shrink-0 text-ink-faint">信用代码</dt>
                      <dd className="truncate text-ink-muted">{company.creditCode ?? "—"}</dd>
                    </div>
                    <div className="flex gap-1.5">
                      <dt className="shrink-0 text-ink-faint">联系人</dt>
                      <dd className="truncate text-ink-muted">
                        {company.contactName ?? "—"}
                        {company.contactPhone ? ` · ${company.contactPhone}` : ""}
                      </dd>
                    </div>
                    <div className="flex gap-1.5">
                      <dt className="shrink-0 text-ink-faint">地址</dt>
                      <dd className="truncate text-ink-muted" title={company.address ?? ""}>
                        {company.address ?? "—"}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-2.5">
                <CompanyImageThumb
                  label="营业执照"
                  url={company.businessLicenseUrl}
                />
                <CompanyImageThumb
                  label="公司银行账户"
                  url={company.bankAccountUrl}
                />
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5">
                <span className="truncate text-[11px] text-ink-faint" title={company.legalPerson ?? ""}>
                  法定代表人 {company.legalPerson ?? "—"}
                </span>
                <div className="flex shrink-0 items-center gap-3">
                  <button
                    type="button"
                    className="text-[12px] text-brand hover:text-brand-dark"
                    onClick={() => {
                      setFormError(null);
                      setDialog({ mode: "edit", item: company });
                    }}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className="text-[12px] text-status-danger hover:underline"
                    onClick={() => handleDelete(company)}
                  >
                    删除
                  </button>
                </div>
              </div>
            </section>
          ))}
        </div>
      )}

      {total > PAGE_SIZE ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-1 pt-3 text-[13px] text-ink-muted">
          <span>
            共 <span className="tabular-nums text-ink">{total}</span> 家 · 每页 {PAGE_SIZE} 家 · 第{" "}
            <span className="tabular-nums text-ink">{page}</span> / {totalPages} 页
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              上一页
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              下一页
            </Button>
          </div>
        </div>
      ) : null}

      {dialog ? (
        <CompanyDialog
          mode={dialog.mode}
          initial={dialog.item}
          saving={saving}
          error={formError}
          onClose={() => {
            if (!saving) setDialog(null);
          }}
          onSubmit={handleSubmit}
        />
      ) : null}
    </>
  );
}
