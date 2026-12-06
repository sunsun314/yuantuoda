"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, buttonClass } from "@/components/button";
import { CompanyDialog, type CompanyFormInput } from "@/components/company-dialog";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  CompanyQualificationDialog,
  type CompanyQualificationFormInput,
} from "@/components/company-qualification-dialog";
import { readDemoUser, type DemoUser } from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { formatDate } from "@/components/format";
import { ManagementHubTabs } from "@/components/management-hub-tabs";
import { PageHeader } from "@/components/page-header";
import { useToast } from "@/components/toast";
import {
  createCompany,
  deleteCompany,
  listCompanies,
  updateCompany,
} from "@/lib/actions/company";
import {
  createCompanyQualification,
  deleteCompanyQualification,
  getCompanyQualificationSummary,
  listCompanyQualifications,
  updateCompanyQualification,
} from "@/lib/actions/company-qualification";
import { COMPANY_QUALIFICATION_TYPES } from "@/lib/dictionaries";
import type {
  CompanyItem,
  CompanyQualificationItem,
  CompanyQualificationSummary,
  CompanyQualificationValidity,
} from "@/lib/types";

const PAGE_SIZE = 20;

const VALIDITY_META: Record<
  CompanyQualificationValidity,
  { label: string; className: string }
> = {
  VALID: { label: "有效", className: "bg-status-ok/10 text-status-ok" },
  EXPIRING: {
    label: "30 天内到期",
    className: "bg-status-warn/10 text-status-warn",
  },
  EXPIRED: { label: "已过期", className: "bg-status-danger/10 text-status-danger" },
  PERMANENT: { label: "长期有效", className: "bg-brand-soft text-brand" },
};

type DialogState =
  | { kind: "qualification"; mode: "create" | "edit"; item: CompanyQualificationItem | null }
  | { kind: "company"; mode: "create" | "edit"; item: CompanyItem | null };

function isManagerRole(role: string): boolean {
  return role === "MANAGER" || role === "ADMIN";
}

function ValidityTag({ item }: { item: CompanyQualificationItem }) {
  if (item.status === "INACTIVE") {
    return (
      <span className="inline-flex items-center rounded bg-line px-1.5 py-0.5 text-[11px] font-medium leading-4 text-ink-muted">
        已停用
      </span>
    );
  }
  const meta = VALIDITY_META[item.validity];
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-4 ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

export default function CompanyQualificationsPage() {
  const { show } = useToast();
  const [currentUser, setCurrentUser] = useState<DemoUser | null | undefined>(undefined);
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>("ALL");
  const [items, setItems] = useState<CompanyQualificationItem[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<CompanyQualificationSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("");
  const [type, setType] = useState("ALL");
  const [status, setStatus] = useState("ALL");
  const [page, setPage] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
  const [dialog, setDialog] = useState<DialogState | null>(null);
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

    const companyId = selectedCompanyId === "ALL" ? undefined : selectedCompanyId;

    Promise.all([
      listCompanies({ actorId: currentUser.id, page: 1, pageSize: 100 }),
      listCompanyQualifications({
        actorId: currentUser.id,
        companyId,
        keyword: keyword || undefined,
        type: type === "ALL" ? undefined : type,
        status: status === "ALL" ? "ALL" : (status as "ACTIVE" | "INACTIVE"),
        page,
        pageSize: PAGE_SIZE,
      }),
      getCompanyQualificationSummary({ actorId: currentUser.id, companyId }),
    ])
      .then(([companyResult, listResult, summaryResult]) => {
        if (!alive) return;

        if (companyResult.ok) {
          setCompanies(companyResult.data.items);
          setSelectedCompanyId((current) => {
            if (current === "ALL") return current;
            return companyResult.data.items.some((item) => item.id === current)
              ? current
              : "ALL";
          });
        } else {
          setError(companyResult.error);
        }

        if (listResult.ok) {
          setItems(listResult.data.items);
          setTotal(listResult.data.total);
        } else {
          setError(listResult.error);
          setItems([]);
          setTotal(0);
        }

        if (summaryResult.ok) setSummary(summaryResult.data);
      })
      .catch(() => {
        if (alive) setError("公司资质列表加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [allowed, currentUser, keyword, page, reloadToken, selectedCompanyId, status, type]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const selectedCompany = useMemo(
    () => (selectedCompanyId === "ALL" ? null : companies.find((item) => item.id === selectedCompanyId) ?? null),
    [companies, selectedCompanyId],
  );

  const companyOptions = useMemo(
    () => companies.map((item) => ({ id: item.id, name: item.name })),
    [companies],
  );

  const handleQualificationSubmit = useCallback(
    async (input: CompanyQualificationFormInput) => {
      if (!currentUser || !dialog || dialog.kind !== "qualification") return;
      setSaving(true);
      setFormError(null);
      try {
        const result =
          dialog.mode === "create"
            ? await createCompanyQualification({
                actorId: currentUser.id,
                ...input,
              })
            : await updateCompanyQualification({
                actorId: currentUser.id,
                id: dialog.item?.id ?? "",
                ...input,
              });
        if (result.ok) {
          show(dialog.mode === "create" ? "公司资质已新增" : "公司资质已更新");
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

  const handleCompanySubmit = useCallback(
    async (input: CompanyFormInput) => {
      if (!currentUser || !dialog || dialog.kind !== "company") return;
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
          if (dialog.mode === "create") setSelectedCompanyId(result.data.id);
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

  const handleQualificationDelete = useCallback(
    async (item: CompanyQualificationItem) => {
      if (!currentUser) return;
      if (!window.confirm(`确认删除资质「${item.name}」？`)) return;
      const result = await deleteCompanyQualification({
        actorId: currentUser.id,
        id: item.id,
      });
      if (result.ok) {
        show("公司资质已删除");
        reload();
      } else {
        show(result.error, "error");
      }
    },
    [currentUser, reload, show],
  );

  const handleCompanyDelete = useCallback(
    async (company: CompanyItem) => {
      if (!currentUser) return;
      if (
        !window.confirm(
          `确认删除公司「${company.name}」？该公司下有 ${company.qualificationCount} 条资质，需先删除或调整归属。`,
        )
      ) {
        return;
      }
      const result = await deleteCompany({ actorId: currentUser.id, id: company.id });
      if (result.ok) {
        show("公司已删除");
        if (selectedCompanyId === company.id) setSelectedCompanyId("ALL");
        reload();
      } else {
        show(result.error, "error");
      }
    },
    [currentUser, reload, selectedCompanyId, show],
  );

  const columns: DataTableColumn<CompanyQualificationItem>[] = [
    {
      key: "company",
      header: "归属公司",
      width: "min-w-[160px]",
      render: (item) => (
        <span className="text-[12px] text-ink">
          {item.companyName ?? <span className="text-status-warn">未归属</span>}
        </span>
      ),
    },
    {
      key: "name",
      header: "资质名称",
      width: "min-w-[200px]",
      render: (item) => (
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-ink" title={item.name}>
            {item.name}
          </div>
          <div className="mt-0.5 text-[11px] text-ink-faint">{item.typeName}</div>
        </div>
      ),
    },
    {
      key: "number",
      header: "证书编号",
      width: "min-w-[150px]",
      render: (item) => (
        <span className="text-[12px] tabular-nums text-ink-muted">
          {item.number ?? "—"}
        </span>
      ),
    },
    {
      key: "issuer",
      header: "发证机构",
      width: "min-w-[140px]",
      render: (item) => (
        <span className="line-clamp-2 text-[12px] text-ink-muted" title={item.issuer ?? ""}>
          {item.issuer ?? "—"}
        </span>
      ),
    },
    {
      key: "expiresAt",
      header: "有效期至",
      width: "min-w-[110px]",
      render: (item) => (
        <span className="text-[12px] tabular-nums text-ink-muted">
          {item.expiresAt ? formatDate(item.expiresAt) : "长期"}
        </span>
      ),
    },
    {
      key: "validity",
      header: "状态",
      width: "min-w-[110px]",
      render: (item) => <ValidityTag item={item} />,
    },
    {
      key: "actions",
      header: "操作",
      width: "min-w-[110px]",
      align: "right",
      render: (item) => (
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            className="text-[12px] text-brand hover:text-brand-dark"
            onClick={() => {
              setFormError(null);
              setDialog({ kind: "qualification", mode: "edit", item });
            }}
          >
            编辑
          </button>
          <button
            type="button"
            className="text-[12px] text-status-danger hover:underline"
            onClick={() => handleQualificationDelete(item)}
          >
            删除
          </button>
        </div>
      ),
    },
  ];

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
  const allCounts = companies.reduce(
    (acc, company) => ({
      total: acc.total + company.qualificationCount,
      expiring: acc.expiring + company.expiringCount,
      expired: acc.expired + company.expiredCount,
    }),
    { total: 0, expiring: 0, expired: 0 },
  );

  return (
    <>
      <PageHeader
        title="管理智能仓"
        subtitle={`公司资质信息管理 · ${companies.length} 家公司 · 共 ${total} 条资质 · 仅负责人/管理员可维护`}
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setFormError(null);
                setDialog({ kind: "company", mode: "create", item: null });
              }}
            >
              新增公司
            </Button>
            <Button
              onClick={() => {
                setFormError(null);
                setDialog({ kind: "qualification", mode: "create", item: null });
              }}
            >
              新增资质
            </Button>
          </>
        }
      />

      <ManagementHubTabs />

      <section className="mb-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[13px] font-medium text-ink">公司主体</h2>
          <span className="text-[12px] text-ink-faint">
            点击卡片筛选该公司资质；资质必须归属到某家公司
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <button
            type="button"
            onClick={() => {
              setSelectedCompanyId("ALL");
              setPage(1);
            }}
            className={`card px-4 py-3 text-left transition-colors ${
              selectedCompanyId === "ALL"
                ? "border-brand/50 bg-brand-soft/30"
                : "hover:border-brand/40"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] leading-4 text-ink-faint">全部公司</div>
                <div className="truncate text-[14px] font-semibold text-ink">
                  {companies.length} 家公司
                </div>
              </div>
              {selectedCompanyId === "ALL" ? (
                <span className="rounded bg-brand/10 px-1.5 py-0.5 text-[10px] font-medium text-brand">
                  当前
                </span>
              ) : null}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-ink-muted">
              <span className="rounded bg-surface px-1.5 py-0.5">资质 {allCounts.total}</span>
              {allCounts.expiring > 0 ? (
                <span className="rounded bg-status-warn/10 px-1.5 py-0.5 text-status-warn">
                  临期 {allCounts.expiring}
                </span>
              ) : null}
              {allCounts.expired > 0 ? (
                <span className="rounded bg-status-danger/10 px-1.5 py-0.5 text-status-danger">
                  过期 {allCounts.expired}
                </span>
              ) : null}
            </div>
          </button>

          {companies.map((company) => {
            const active = selectedCompanyId === company.id;
            return (
              <div
                key={company.id}
                className={`card px-4 py-3 transition-colors ${
                  active ? "border-brand/50 bg-brand-soft/30" : "hover:border-brand/40"
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCompanyId(company.id);
                    setPage(1);
                  }}
                  className="w-full text-left"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {company.sealUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={company.sealUrl}
                          alt={`${company.name}公章`}
                          className="h-10 w-10 shrink-0 rounded border border-line bg-white object-contain"
                        />
                      ) : (
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-dashed border-line text-[10px] text-ink-faint">
                          无公章
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="text-[11px] leading-4 text-ink-faint">
                          {company.shortName ?? company.creditCode ?? "公司主体"}
                        </div>
                        <div className="truncate text-[14px] font-semibold text-ink" title={company.name}>
                          {company.name}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {company.status === "INACTIVE" ? (
                        <span className="rounded bg-line px-1.5 py-0.5 text-[10px] text-ink-muted">
                          停用
                        </span>
                      ) : null}
                      {active ? (
                        <span className="rounded bg-brand/10 px-1.5 py-0.5 text-[10px] font-medium text-brand">
                          当前
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-ink-muted">
                    <span className="rounded bg-surface px-1.5 py-0.5">
                      资质 {company.qualificationCount}
                    </span>
                    {company.expiringCount > 0 ? (
                      <span className="rounded bg-status-warn/10 px-1.5 py-0.5 text-status-warn">
                        临期 {company.expiringCount}
                      </span>
                    ) : null}
                    {company.expiredCount > 0 ? (
                      <span className="rounded bg-status-danger/10 px-1.5 py-0.5 text-status-danger">
                        过期 {company.expiredCount}
                      </span>
                    ) : null}
                  </div>
                </button>
                <div className="mt-2 flex items-center justify-end gap-3 border-t border-line pt-2">
                  <button
                    type="button"
                    className="text-[11px] text-brand hover:underline"
                    onClick={() => {
                      setFormError(null);
                      setDialog({ kind: "company", mode: "edit", item: company });
                    }}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className="text-[11px] text-status-danger hover:underline"
                    onClick={() => handleCompanyDelete(company)}
                  >
                    删除
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            label: selectedCompany ? `${selectedCompany.shortName ?? selectedCompany.name} · 资质总数` : "资质总数",
            value: summary?.total ?? 0,
            tone: "text-ink",
          },
          {
            label: "有效 / 长期",
            value: (summary?.valid ?? 0) + (summary?.permanent ?? 0),
            tone: "text-status-ok",
          },
          { label: "30 天内到期", value: summary?.expiring ?? 0, tone: "text-status-warn" },
          { label: "已过期", value: summary?.expired ?? 0, tone: "text-status-danger" },
        ].map((card) => (
          <div key={card.label} className="card px-4 py-3">
            <div className="truncate text-[11px] leading-4 text-ink-faint">{card.label}</div>
            <div className={`mt-1 text-[22px] font-semibold tabular-nums ${card.tone}`}>
              {card.value}
            </div>
          </div>
        ))}
      </div>

      <FilterBar
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setKeyword("");
                setType("ALL");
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
        <FilterField label="关键词" className="w-[240px]">
          <input
            className="input"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="资质名称 / 编号 / 发证机构"
            autoComplete="off"
          />
        </FilterField>
        <FilterField label="资质类型" className="w-[220px]">
          <select
            className="select w-full"
            value={type}
            onChange={(event) => setType(event.target.value)}
          >
            <option value="ALL">全部类型</option>
            {COMPANY_QUALIFICATION_TYPES.map((option) => (
              <option key={option.code} value={option.code}>
                {option.name}
              </option>
            ))}
          </select>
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

      <DataTable
        columns={columns}
        rows={items}
        rowKey={(item) => item.id}
        loading={loading}
        empty={
          <EmptyState
            title={selectedCompany ? "该公司还没有资质" : "还没有公司资质"}
            description={
              companies.length === 0
                ? "先新增公司主体，再为每家公司维护营业执照、体系认证与行业资质。"
                : "新增营业执照、体系认证或行业资质后，可在这里跟踪有效期。"
            }
            action={
              companies.length === 0 ? (
                <Button onClick={() => setDialog({ kind: "company", mode: "create", item: null })}>
                  新增公司
                </Button>
              ) : (
                <Button
                  onClick={() =>
                    setDialog({ kind: "qualification", mode: "create", item: null })
                  }
                >
                  新增资质
                </Button>
              )
            }
          />
        }
      />

      {total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-1 pt-3 text-[13px] text-ink-muted">
          <span>
            共 <span className="tabular-nums text-ink">{total}</span> 条 · 每页 {PAGE_SIZE} 条 · 第{" "}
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

      {dialog?.kind === "qualification" ? (
        <CompanyQualificationDialog
          mode={dialog.mode}
          initial={dialog.item}
          companies={companyOptions}
          defaultCompanyId={
            selectedCompanyId === "ALL"
              ? companies[0]?.id
              : selectedCompanyId
          }
          saving={saving}
          error={formError}
          onClose={() => {
            if (!saving) setDialog(null);
          }}
          onSubmit={handleQualificationSubmit}
        />
      ) : null}

      {dialog?.kind === "company" ? (
        <CompanyDialog
          mode={dialog.mode}
          initial={dialog.item}
          saving={saving}
          error={formError}
          onClose={() => {
            if (!saving) setDialog(null);
          }}
          onSubmit={handleCompanySubmit}
        />
      ) : null}
    </>
  );
}
