"use client";

/**
 * 数字化供应商资产：列表 + 筛选 + 新增/编辑弹窗 + 拉黑 + 删除。
 *
 * 数据只走 `components/supplier-data.ts` 的接线层，页面不 import lib/actions/*。
 * 筛选条件放 URL query，刷新后保留；分页 20 条/页。
 */

import { Suspense, useCallback, useEffect, useRef, useState, useTransition, type ChangeEvent, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/button";
import { cn } from "@/components/cn";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { readDemoUser } from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { ImageLightbox } from "@/components/image-lightbox";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { StatusTag } from "@/components/status-tag";
import {
  createSupplier,
  deleteSupplier,
  fetchSupplierStats,
  getSupplier,
  listSuppliers,
  regionLabels,
  setSupplierBlacklist,
  updateSupplier,
} from "@/components/supplier-data";
import { SupplierFormDialog } from "@/components/supplier-form-dialog";
import { SupplierDetailDialog } from "@/components/supplier-detail-dialog";
import { SupplierTabs } from "@/components/supplier-tabs";
import {
  isSupplierStatus,
  SUPPLIER_TYPE_LABELS,
  type SupplierDetail,
  type SupplierInput,
  type SupplierListItem,
  type SupplierListStats,
  type SupplierStatus,
} from "@/components/supplier-types";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";

const PAGE_SIZE = 20;

const STATUS_OPTIONS: { value: "ALL" | SupplierStatus; label: string }[] = [
  { value: "ALL", label: "全部状态" },
  { value: "ACTIVE", label: "正常" },
  { value: "BLACKLISTED", label: "拉黑" },
  { value: "INACTIVE", label: "停用" },
];

const ACTION_CLASS =
  "text-[12px] transition-colors disabled:cursor-not-allowed disabled:opacity-40";

function SuppliersFallback() {
  return (
    <>
      <PageHeader title="数字化供应商资产" subtitle="正在加载供应商档案…" />
      <div className="card mb-4 flex gap-3 px-4 py-3">
        <span className="h-9 w-[260px] animate-pulse rounded-md bg-line" />
        <span className="h-9 w-[150px] animate-pulse rounded-md bg-line" />
      </div>
      <div className="card space-y-3 p-5">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="flex gap-4">
            <span className="h-4 w-[180px] animate-pulse rounded bg-line" />
            <span className="h-4 flex-1 animate-pulse rounded bg-line" />
            <span className="h-4 w-20 animate-pulse rounded bg-line" />
            <span className="h-4 w-16 animate-pulse rounded bg-line" />
          </div>
        ))}
      </div>
    </>
  );
}

function baseDetail(row: SupplierListItem): SupplierDetail {
  return {
    ...row,
    creditCode: null,
    address: null,
    paymentTerms: null,
    capacity: null,
    moq: null,
    qualifications: [],
    createdAt: "",
  };
}

interface DialogState {
  mode: "create" | "edit";
  id: string | null;
  /** 先用户列表已有字段回填，再用 getSupplier 补详情字段 */
  detail: SupplierDetail | null;
  detailLoading: boolean;
}

function SuppliersContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { show } = useToast();
  const [isPending, startTransition] = useTransition();

  const keyword = searchParams.get("keyword") ?? "";
  const statusParam = searchParams.get("status") ?? "ALL";
  const status: "ALL" | SupplierStatus = isSupplierStatus(statusParam) ? statusParam : "ALL";
  const parsedPage = Number(searchParams.get("page") ?? "1");
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? Math.floor(parsedPage) : 1;

  const [data, setData] = useState<{ items: SupplierListItem[]; total: number } | null>(null);
  const [stats, setStats] = useState<SupplierListStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [detailDialog, setDetailDialog] = useState<{
    open: boolean;
    detail: SupplierDetail | null;
    loading: boolean;
  }>({ open: false, detail: null, loading: false });
  const [photoPreview, setPhotoPreview] = useState<{ src: string; alt: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const handleImportFile = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;

      setImporting(true);
      try {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("actorId", readDemoUser()?.id ?? "");
        const response = await fetch("/api/suppliers/import", {
          method: "POST",
          body: formData,
        });
        const payload = (await response.json().catch(() => null)) as
          | {
              ok?: boolean;
              error?: string;
              data?: {
                created: number;
                updated: number;
                skipped: number;
                errors: string[];
              };
            }
          | null;
        if (!response.ok || !payload?.ok || !payload.data) {
          show(payload?.error ?? "供应商导入失败", "error");
          return;
        }
        const result = payload.data;
        show(
          `供应商导入完成：新增 ${result.created}，更新 ${result.updated}，跳过 ${result.skipped}`,
        );
        if (result.errors.length > 0) {
          window.alert(
            `部分行未导入：\n${result.errors.slice(0, 10).join("\n")}`,
          );
        }
        reload();
      } catch {
        show("供应商导入失败，请稍后重试", "error");
      } finally {
        setImporting(false);
      }
    },
    [reload, show],
  );

  // 列表
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);

    listSuppliers({
      keyword: keyword || undefined,
      status: status === "ALL" ? undefined : status,
      page,
      pageSize: PAGE_SIZE,
    })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          setData(result.data);
        } else {
          setError(result.error);
        }
      })
      .catch(() => {
        if (alive) setError("供应商列表加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [keyword, status, page, reloadToken]);

  // 顶部统计：共 N 家 / 正常 / 拉黑（失败不阻断列表）
  useEffect(() => {
    let alive = true;
    fetchSupplierStats()
      .then((result) => {
        if (!alive) return;
        if (result.ok) setStats(result.data);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [reloadToken]);

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const hasFilter = Boolean(keyword) || status !== "ALL";
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(page, lastPage);

  const hrefForPage = (nextPage: number) => {
    const params = new URLSearchParams();
    if (keyword) params.set("keyword", keyword);
    if (status !== "ALL") params.set("status", status);
    if (nextPage > 1) params.set("page", String(nextPage));
    const query = params.toString();
    return query ? `/suppliers?${query}` : "/suppliers";
  };

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const nextKeyword = String(formData.get("keyword") ?? "").trim();
    const nextStatus = String(formData.get("status") ?? "ALL");

    const params = new URLSearchParams();
    if (nextKeyword) params.set("keyword", nextKeyword);
    if (nextStatus && nextStatus !== "ALL") params.set("status", nextStatus);
    const query = params.toString();

    startTransition(() => {
      router.replace(query ? `/suppliers?${query}` : "/suppliers");
    });
  };

  const resetFilters = () => {
    startTransition(() => {
      router.replace("/suppliers");
    });
  };

  // ---------------- 弹窗 ----------------

  const openCreate = () => {
    setDialogError(null);
    setSaving(false);
    setDialog({ mode: "create", id: null, detail: null, detailLoading: false });
  };

  const openEdit = async (row: SupplierListItem) => {
    setDialogError(null);
    setSaving(false);
    setDialog({ mode: "edit", id: row.id, detail: baseDetail(row), detailLoading: true });

    const result = await getSupplier({ id: row.id });
    if (!result.ok) {
      setDialog(null);
      show(result.error, "error");
      return;
    }

    setDialog((current) =>
      current && current.id === row.id
        ? { ...current, detail: result.data, detailLoading: false }
        : current,
    );
  };

  const closeDialog = () => {
    if (saving) return;
    setDialog(null);
    setDialogError(null);
  };

  const openDetail = async (row: SupplierListItem) => {
    setDetailDialog({ open: true, detail: baseDetail(row), loading: true });
    const result = await getSupplier({ id: row.id });
    if (!result.ok) {
      setDetailDialog({ open: false, detail: null, loading: false });
      show(result.error, "error");
      return;
    }
    setDetailDialog({ open: true, detail: result.data, loading: false });
  };

  const closeDetail = () => {
    setDetailDialog({ open: false, detail: null, loading: false });
  };

  const editFromDetail = () => {
    const detail = detailDialog.detail;
    if (!detail) return;
    closeDetail();
    setDialogError(null);
    setSaving(false);
    setDialog({ mode: "edit", id: detail.id, detail, detailLoading: false });
  };

  const submitDialog = async (input: SupplierInput) => {
    if (!dialog) return;
    setSaving(true);
    setDialogError(null);

    const result =
      dialog.mode === "create" || !dialog.id
        ? await createSupplier(input)
        : await updateSupplier({ id: dialog.id, ...input });

    if (result.ok) {
      show(dialog.mode === "create" ? `已新增供应商「${input.name}」` : "供应商资料已保存");
      setDialog(null);
      reload();
    } else {
      setDialogError(result.error);
    }
    setSaving(false);
  };

  // ---------------- 拉黑 / 删除 ----------------

  const handleBlacklist = async (row: SupplierListItem) => {
    if (row.blacklisted || row.status === "BLACKLISTED") {
      const confirmed = window.confirm(
        `确认取消拉黑「${row.name}」？\n取消后该供应商会重新参与供应商匹配。`,
      );
      if (!confirmed) return;

      setBusyId(row.id);
      const result = await setSupplierBlacklist({ id: row.id, blacklisted: false });
      setBusyId(null);

      if (result.ok) {
        show(`已取消拉黑「${row.name}」`);
        reload();
      } else {
        show(result.error, "error");
      }
      return;
    }

    const reason = window.prompt(
      `拉黑「${row.name}」，请填写原因（可留空）：`,
      "资质或交付不达标",
    );
    if (reason === null) return;

    setBusyId(row.id);
    const result = await setSupplierBlacklist({
      id: row.id,
      blacklisted: true,
      reason: reason.trim() || undefined,
    });
    setBusyId(null);

    if (result.ok) {
      show(`已拉黑「${row.name}」`);
      reload();
    } else {
      show(result.error, "error");
    }
  };

  const handleDelete = async (row: SupplierListItem) => {
    const confirmed = window.confirm(
      `确认删除供应商「${row.name}」？\n删除后不可恢复；已有报价记录的供应商不能删除。`,
    );
    if (!confirmed) return;

    setBusyId(row.id);
    const result = await deleteSupplier({ id: row.id });
    setBusyId(null);

    if (result.ok) {
      show(`已删除「${row.name}」`);
      reload();
    } else {
      // 后端会返回中文原因，例如「该供应商已有报价记录，不能删除」
      show(result.error, "error");
    }
  };

  // ---------------- 表格 ----------------

  const columns: DataTableColumn<SupplierListItem>[] = [
    {
      key: "supplier",
      header: "供应商",
      width: "min-w-[180px]",
      render: (row) => (
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-ink" title={row.name}>
            {row.name}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-4 text-ink-faint">
            <span className="tabular-nums">{row.supplierCode ?? "—"}</span>
            {row.shortName ? <span className="truncate">· {row.shortName}</span> : null}
            {row.credentialExpired ? (
              <span className="inline-flex h-4 items-center rounded bg-status-danger/10 px-1 text-[10px] font-medium leading-none text-status-danger">
                资质过期
              </span>
            ) : null}
          </div>
          {row.photos.length > 0 ? (
            <div className="mt-1 flex items-center gap-1">
              {row.photos.slice(0, 3).map((photo) => (
                <button
                  key={photo.path}
                  type="button"
                  onClick={() => setPhotoPreview({ src: photo.path, alt: photo.name })}
                  className="block h-6 w-6 cursor-zoom-in overflow-hidden rounded border border-line bg-surface"
                  title={photo.name}
                >
                  <img
                    src={photo.path}
                    alt={photo.name}
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
              {row.photos.length > 3 ? (
                <span className="text-[10px] text-ink-faint">
                  +{row.photos.length - 3}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: "type",
      header: "类型",
      width: "min-w-[64px]",
      render: (row) => (
        <span className="text-[12px] text-ink-muted">{SUPPLIER_TYPE_LABELS[row.supplierType]}</span>
      ),
    },
    {
      key: "categories",
      header: "品类",
      width: "min-w-[110px]",
      render: (row) => {
        const names = row.categories.map((item) => item.name);
        if (names.length === 0 && row.primaryCategory) {
          return (
            <span className="block max-w-[130px] truncate text-[12px] text-ink-muted" title={row.primaryCategory}>
              {row.primaryCategory}
            </span>
          );
        }
        return names.length === 0 ? (
          <span className="text-[12px] text-ink-faint">—</span>
        ) : (
          <span
            className="block max-w-[130px] truncate text-[12px] text-ink-muted"
            title={names.join("、")}
          >
            {names.slice(0, 2).join("、")}
            {names.length > 2 ? ` +${names.length - 2}` : ""}
          </span>
        );
      },
    },
    {
      key: "regions",
      header: "覆盖地区",
      width: "min-w-[100px]",
      render: (row) => {
        const labels = regionLabels(row.regions);
        if (labels.length === 0 && (row.province || row.city)) {
          const location = [row.province, row.city].filter(Boolean).join(" ");
          return (
            <span className="block max-w-[120px] truncate text-[12px] text-ink-muted" title={location}>
              {location}
            </span>
          );
        }
        return labels.length === 0 ? (
          <span className="text-[12px] text-ink-faint">—</span>
        ) : (
          <span
            className="block max-w-[120px] truncate text-[12px] text-ink-muted"
            title={labels.join("、")}
          >
            {labels.slice(0, 2).join("、")}
            {labels.length > 2 ? ` +${labels.length - 2}` : ""}
          </span>
        );
      },
    },
    {
      key: "contact",
      header: "联系人 / 电话 / 微信",
      width: "w-[190px]",
      render: (row) => (
        <div className="w-[180px] max-w-[180px] min-w-0 text-[12px] leading-4">
          <div className="truncate text-ink" title={row.contactName ?? undefined}>
            {row.contactName ?? "—"}
          </div>
          <div
            className="truncate tabular-nums text-ink-faint"
            title={row.contactPhone ?? undefined}
          >
            {row.contactPhone ?? "—"}
          </div>
          <div
            className="truncate text-ink-faint"
            title={row.wechat ?? undefined}
          >
            {row.wechat ?? "—"}
          </div>
        </div>
      ),
    },
    {
      key: "quoteCount",
      header: "报价次数",
      align: "right",
      width: "min-w-[68px]",
      render: (row) => <span className="tabular-nums text-[12px] text-ink">{row.quoteCount}</span>,
    },
    {
      key: "dealCount",
      header: "成交次数",
      align: "right",
      width: "min-w-[68px]",
      render: (row) => (
        <span
          className={cn(
            "tabular-nums text-[12px]",
            row.dealCount > 0 ? "font-medium text-status-ok" : "text-ink-muted",
          )}
        >
          {row.dealCount}
        </span>
      ),
    },
    {
      key: "rating",
      header: "评分",
      align: "right",
      width: "min-w-[56px]",
      render: (row) =>
        row.rating === null ? (
          <span className="text-[12px] text-ink-faint">—</span>
        ) : (
          <span className="tabular-nums text-[12px] text-ink">{row.rating.toFixed(1)}</span>
        ),
    },
    {
      key: "status",
      header: "状态",
      width: "min-w-[84px]",
      render: (row) => <StatusTag kind="supplier" value={row.status} />,
    },
    {
      key: "remark",
      header: "备注",
      width: "min-w-[120px]",
      render: (row) =>
        row.remark ? (
          <span className="block max-w-[150px] truncate text-[12px] text-ink-muted" title={row.remark}>
            {row.remark}
          </span>
        ) : (
          <span className="text-[12px] text-ink-faint">—</span>
        ),
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      width: "min-w-[150px]",
      render: (row) => {
        const busy = busyId === row.id;
        const blacklisted = row.blacklisted || row.status === "BLACKLISTED";
        return (
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => openDetail(row)}
              disabled={busy}
              className={cn(ACTION_CLASS, "text-brand hover:text-brand-dark")}
            >
              详情
            </button>
            <button
              type="button"
              onClick={() => openEdit(row)}
              disabled={busy}
              className={cn(ACTION_CLASS, "text-brand hover:text-brand-dark")}
            >
              编辑
            </button>
            <button
              type="button"
              onClick={() => handleBlacklist(row)}
              disabled={busy}
              className={cn(
                ACTION_CLASS,
                blacklisted ? "text-brand hover:text-brand-dark" : "text-status-danger",
              )}
            >
              {busy ? "处理中…" : blacklisted ? "取消拉黑" : "拉黑"}
            </button>
            <Tooltip content="删除后不可恢复；已有报价记录的供应商不可删除">
              <button
                type="button"
                onClick={() => handleDelete(row)}
                disabled={busy}
                className={cn(ACTION_CLASS, "text-ink-muted hover:text-status-danger")}
              >
                删除
              </button>
            </Tooltip>
          </div>
        );
      },
    },
  ];

  if (!data && loading) return <SuppliersFallback />;

  const subtitle = stats
    ? `共 ${stats.total} 家 · 正常 ${stats.active} · 拉黑 ${stats.blacklisted}${
        stats.inactive ? ` · 停用 ${stats.inactive}` : ""
      }`
    : `共 ${total} 家 · 正在统计档案状态…`;

  return (
    <>
      <PageHeader
        title="数字化供应商资产"
        subtitle={subtitle}
        actions={
          <>
            <input
              ref={importInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={handleImportFile}
            />
            <Button
              variant="secondary"
              onClick={() => importInputRef.current?.click()}
              disabled={importing}
            >
              {importing ? "导入中…" : "批量导入"}
            </Button>
            <Button onClick={openCreate}>新增供应商</Button>
          </>
        }
      />

      <SupplierTabs />

      <form onSubmit={applyFilters}>
        <FilterBar
          actions={
            <>
              <Button variant="secondary" onClick={resetFilters} disabled={isPending}>
                重置
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "筛选中…" : "查询"}
              </Button>
            </>
          }
        >
          <FilterField label="关键词" className="w-[260px]">
            <input
              key={`keyword-${keyword}`}
              name="keyword"
              defaultValue={keyword}
              className="input"
              placeholder="名称 / 编码 / 联系人"
              autoComplete="off"
            />
          </FilterField>

          <FilterField label="状态" className="w-[150px]">
            <select key={`status-${status}`} name="status" defaultValue={status} className="select w-full">
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FilterField>
        </FilterBar>
      </form>

      {error ? (
        <div className="card">
          <ErrorState
            title="供应商列表加载失败"
            description={error}
            action={
              <Button variant="secondary" onClick={reload}>
                重试
              </Button>
            }
          />
        </div>
      ) : (
        <DataTable
          columns={columns}
          rows={items}
          rowKey={(row) => row.id}
          loading={loading || isPending}
          loadingRows={5}
          rowClassName={(row) =>
            row.status === "BLACKLISTED" || row.blacklisted ? "bg-status-danger/[0.03]" : undefined
          }
          empty={
            <EmptyState
              title={hasFilter ? "没有符合条件的供应商" : "还没有供应商档案"}
              description={
                hasFilter
                  ? "试试更换关键词，或把状态改为「全部状态」。"
                  : "新增第一家供应商后，标讯匹配时会把它作为候选。"
              }
              action={
                hasFilter ? (
                  <Button variant="secondary" onClick={resetFilters}>
                    重置筛选
                  </Button>
                ) : (
                  <Button onClick={openCreate}>新增供应商</Button>
                )
              }
            />
          }
        />
      )}

      <Pagination page={currentPage} total={total} pageSize={PAGE_SIZE} hrefForPage={hrefForPage} />

      {dialog ? (
        <SupplierFormDialog
          key={`${dialog.mode}-${dialog.id ?? "new"}-${dialog.detailLoading ? "loading" : "ready"}`}
          mode={dialog.mode}
          initial={dialog.detail}
          detailLoading={dialog.detailLoading}
          saving={saving}
          error={dialogError}
          onClose={closeDialog}
          onSubmit={submitDialog}
        />
      ) : null}

      <SupplierDetailDialog
        open={detailDialog.open}
        detail={detailDialog.detail}
        loading={detailDialog.loading}
        onClose={closeDetail}
        onEdit={editFromDetail}
      />

      <ImageLightbox
        open={Boolean(photoPreview)}
        src={photoPreview?.src ?? null}
        alt={photoPreview?.alt}
        onClose={() => setPhotoPreview(null)}
      />
    </>
  );
}

export default function SuppliersPage() {
  return (
    <Suspense fallback={<SuppliersFallback />}>
      <SuppliersContent />
    </Suspense>
  );
}
