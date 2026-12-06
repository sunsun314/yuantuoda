"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, buttonClass } from "@/components/button";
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
  createCompanyQualification,
  deleteCompanyQualification,
  getCompanyQualificationSummary,
  listCompanyQualifications,
  updateCompanyQualification,
} from "@/lib/actions/company-qualification";
import { COMPANY_QUALIFICATION_TYPES } from "@/lib/dictionaries";
import type {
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
  const [dialog, setDialog] = useState<{
    mode: "create" | "edit";
    item: CompanyQualificationItem | null;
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

    Promise.all([
      listCompanyQualifications({
        actorId: currentUser.id,
        keyword: keyword || undefined,
        type: type === "ALL" ? undefined : type,
        status: status === "ALL" ? "ALL" : (status as "ACTIVE" | "INACTIVE"),
        page,
        pageSize: PAGE_SIZE,
      }),
      getCompanyQualificationSummary({ actorId: currentUser.id }),
    ])
      .then(([listResult, summaryResult]) => {
        if (!alive) return;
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
  }, [allowed, currentUser, keyword, page, reloadToken, status, type]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const handleSubmit = useCallback(
    async (input: CompanyQualificationFormInput) => {
      if (!currentUser || !dialog) return;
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

  const handleDelete = useCallback(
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

  const columns: DataTableColumn<CompanyQualificationItem>[] = [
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
      width: "min-w-[160px]",
      render: (item) => (
        <span className="text-[12px] tabular-nums text-ink-muted">
          {item.number ?? "—"}
        </span>
      ),
    },
    {
      key: "issuer",
      header: "发证机构",
      width: "min-w-[150px]",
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
      key: "remark",
      header: "备注",
      width: "min-w-[160px]",
      render: (item) => (
        <span className="line-clamp-2 text-[12px] text-ink-muted" title={item.remark ?? ""}>
          {item.remark ?? "—"}
        </span>
      ),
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
              setDialog({ mode: "edit", item });
            }}
          >
            编辑
          </button>
          <button
            type="button"
            className="text-[12px] text-status-danger hover:underline"
            onClick={() => handleDelete(item)}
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

  return (
    <>
      <PageHeader
        title="管理智能仓"
        subtitle={`公司资质信息管理 · 共 ${total} 条 · 仅负责人/管理员可维护`}
        actions={
          <Button
            onClick={() => {
              setFormError(null);
              setDialog({ mode: "create", item: null });
            }}
          >
            新增资质
          </Button>
        }
      />

      <ManagementHubTabs />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "资质总数", value: summary?.total ?? 0, tone: "text-ink" },
          {
            label: "有效 / 长期",
            value: (summary?.valid ?? 0) + (summary?.permanent ?? 0),
            tone: "text-status-ok",
          },
          { label: "30 天内到期", value: summary?.expiring ?? 0, tone: "text-status-warn" },
          { label: "已过期", value: summary?.expired ?? 0, tone: "text-status-danger" },
        ].map((card) => (
          <div key={card.label} className="card px-4 py-3">
            <div className="text-[11px] leading-4 text-ink-faint">{card.label}</div>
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
            title="还没有公司资质"
            description="新增营业执照、体系认证或行业资质后，可在这里跟踪有效期。"
            action={
              <Button onClick={() => setDialog({ mode: "create", item: null })}>
                新增资质
              </Button>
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

      {dialog ? (
        <CompanyQualificationDialog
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
