"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, buttonClass } from "@/components/button";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  readDemoUser,
  roleLabel,
  type DemoUser,
} from "@/components/demo-user";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { formatDateTime } from "@/components/format";
import { ManagementHubTabs } from "@/components/management-hub-tabs";
import { PageHeader } from "@/components/page-header";
import { StatusTag } from "@/components/status-tag";
import { useToast } from "@/components/toast";
import {
  createUser,
  deleteUser,
  listUsers,
  resetUserPassword,
  updateUser,
} from "@/lib/actions/user-admin";
import type { UserListItem } from "@/lib/types";

const PAGE_SIZE = 20;

type DialogMode = "create" | "edit" | "password";

interface DialogState {
  mode: DialogMode;
  user?: UserListItem;
}

const ROLE_OPTIONS = [
  { value: "BIDDER", label: "业务员" },
  { value: "SOURCING", label: "寻源" },
  { value: "BID_LEAD", label: "投标负责人" },
  { value: "MANAGER", label: "部门负责人" },
  { value: "ADMIN", label: "管理员" },
];

const STATUS_OPTIONS = [
  { value: "ALL", label: "全部状态" },
  { value: "ACTIVE", label: "启用" },
  { value: "DISABLED", label: "停用" },
];

function isManagerRole(role: string): boolean {
  return role === "MANAGER" || role === "ADMIN";
}

export default function UsersPage() {
  const { show } = useToast();
  const [currentUser, setCurrentUser] = useState<DemoUser | null | undefined>(undefined);
  const [items, setItems] = useState<UserListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("");
  const [role, setRole] = useState("ALL");
  const [status, setStatus] = useState("ALL");
  const [page, setPage] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
  const [dialog, setDialog] = useState<DialogState | null>(null);

  useEffect(() => {
    setCurrentUser(readDemoUser());
  }, []);

  const allowed = currentUser ? isManagerRole(currentUser.role) : false;

  useEffect(() => {
    if (!currentUser || !allowed) return;
    let alive = true;
    setLoading(true);
    setError(null);

    listUsers({
      actorId: currentUser.id,
      keyword: keyword || undefined,
      role: role === "ALL" ? undefined : role,
      status: status === "ALL" ? "ALL" : (status as "ACTIVE" | "DISABLED"),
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
        if (alive) setError("用户列表加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [allowed, currentUser, keyword, page, reloadToken, role, status]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const columns: DataTableColumn<UserListItem>[] = [
    {
      key: "username",
      header: "账号",
      width: "min-w-[120px]",
      render: (user) => (
        <span className="font-medium tabular-nums text-ink">{user.username}</span>
      ),
    },
    {
      key: "displayName",
      header: "姓名",
      width: "min-w-[100px]",
      render: (user) => <span className="text-[13px] text-ink">{user.displayName}</span>,
    },
    {
      key: "role",
      header: "角色",
      width: "min-w-[90px]",
      render: (user) => (
        <span className="text-[12px] text-ink-muted">{roleLabel(user.role)}</span>
      ),
    },
    {
      key: "status",
      header: "状态",
      width: "min-w-[80px]",
      render: (user) => (
        <StatusTag kind="user" value={user.status === 1 ? "ACTIVE" : "DISABLED"} />
      ),
    },
    {
      key: "lastLoginAt",
      header: "最近登录",
      width: "min-w-[140px]",
      render: (user) => (
        <span className="text-[12px] tabular-nums text-ink-muted">
          {formatDateTime(user.lastLoginAt)}
        </span>
      ),
    },
    {
      key: "createdAt",
      header: "创建时间",
      width: "min-w-[140px]",
      render: (user) => (
        <span className="text-[12px] tabular-nums text-ink-muted">
          {formatDateTime(user.createdAt)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "操作",
      width: "min-w-[190px]",
      align: "right",
      render: (user) => (
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            className="text-[12px] text-brand hover:text-brand-dark"
            onClick={() => setDialog({ mode: "edit", user })}
          >
            编辑
          </button>
          <button
            type="button"
            className="text-[12px] text-status-warn hover:underline"
            onClick={() => setDialog({ mode: "password", user })}
          >
            重置密码
          </button>
          <button
            type="button"
            className="text-[12px] text-status-danger hover:underline disabled:cursor-not-allowed disabled:opacity-40"
            disabled={user.id === currentUser?.id}
            onClick={async () => {
              if (!currentUser) return;
              if (!window.confirm(`确认删除用户「${user.displayName}」？`)) return;
              const result = await deleteUser({ actorId: currentUser.id, id: user.id });
              if (result.ok) {
                show("用户已删除");
                reload();
              } else {
                show(result.error, "error");
              }
            }}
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

  return (
    <>
      <PageHeader
        title="管理智能仓"
        subtitle={`用户管理 · 共 ${total} 个账号 · 仅负责人/管理员可维护`}
        actions={
          <Button onClick={() => setDialog({ mode: "create" })}>新增用户</Button>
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
                setRole("ALL");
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
            placeholder="账号 / 姓名"
            autoComplete="off"
          />
        </FilterField>
        <FilterField label="角色" className="w-[150px]">
          <select
            className="select w-full"
            value={role}
            onChange={(event) => setRole(event.target.value)}
          >
            <option value="ALL">全部角色</option>
            {ROLE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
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
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>
      </FilterBar>

      {error ? (
        <div className="card mb-4 px-4 py-3 text-[13px] text-status-danger">{error}</div>
      ) : null}

      <DataTable
        columns={columns}
        rows={items}
        rowKey={(user) => user.id}
        loading={loading}
        empty={
          <EmptyState
            title="没有符合条件的用户"
            description="试试更换关键词、角色或状态，或者新增一个账号。"
          />
        }
      />

      {total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-1 pt-3 text-[13px] text-ink-muted">
          <span>
            共 <span className="tabular-nums text-ink">{total}</span> 条 · 每页 {PAGE_SIZE} 条 · 第{" "}
            <span className="tabular-nums text-ink">{page}</span> /{" "}
            {Math.max(1, Math.ceil(total / PAGE_SIZE))} 页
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
              disabled={page >= Math.ceil(total / PAGE_SIZE)}
              onClick={() => setPage((current) => current + 1)}
            >
              下一页
            </Button>
          </div>
        </div>
      ) : null}

      {dialog ? (
        <UserDialog
          dialog={dialog}
          currentUser={currentUser}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            reload();
          }}
        />
      ) : null}
    </>
  );
}

function UserDialog({
  dialog,
  currentUser,
  onClose,
  onSaved,
}: {
  dialog: DialogState;
  currentUser: DemoUser;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { show } = useToast();
  const target = dialog.user;
  const [username, setUsername] = useState(target?.username ?? "");
  const [displayName, setDisplayName] = useState(target?.displayName ?? "");
  const [role, setRole] = useState(target?.role ?? "BIDDER");
  const [status, setStatus] = useState(String(target?.status ?? 1));
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const title =
    dialog.mode === "create"
      ? "新增用户"
      : dialog.mode === "edit"
        ? `编辑用户 · ${target?.username}`
        : `重置密码 · ${target?.username}`;

  const submit = async () => {
    setError(null);
    if (dialog.mode !== "password" && !displayName.trim()) {
      setError("请填写姓名");
      return;
    }
    if (dialog.mode !== "password" && !/^[A-Za-z0-9_.-]{3,32}$/.test(username.trim())) {
      setError("账号需为 3–32 位字母、数字或 _ . -");
      return;
    }
    if (dialog.mode === "create" || dialog.mode === "password") {
      if (password.length < 6) {
        setError("密码至少 6 位");
        return;
      }
      if (password !== confirm) {
        setError("两次输入的密码不一致");
        return;
      }
    }

    setSaving(true);
    try {
      if (dialog.mode === "create") {
        const result = await createUser({
          actorId: currentUser.id,
          username: username.trim(),
          displayName: displayName.trim(),
          role,
          password,
          status: Number(status),
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        show("用户已新增");
      } else if (dialog.mode === "edit" && target) {
        const result = await updateUser({
          actorId: currentUser.id,
          id: target.id,
          username: username.trim(),
          displayName: displayName.trim(),
          role,
          status: Number(status),
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        show("用户已更新");
      } else if (dialog.mode === "password" && target) {
        const result = await resetUserPassword({
          actorId: currentUser.id,
          id: target.id,
          password,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        show("密码已重置");
      }
      onSaved();
    } catch {
      setError("保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  const self = dialog.mode === "edit" && target?.id === currentUser.id;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6">
      <div className="flex w-full max-w-[560px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
        <div className="flex h-14 items-center justify-between border-b border-line px-5">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          <button
            type="button"
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface"
            onClick={onClose}
            aria-label="关闭"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          {error ? (
            <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
              {error}
            </p>
          ) : null}

          {dialog.mode === "password" ? (
            <>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">新密码</span>
                <input
                  type="password"
                  className="input"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">确认新密码</span>
                <input
                  type="password"
                  className="input"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  autoComplete="new-password"
                />
              </label>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">账号</span>
                <input
                  className="input"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  autoComplete="off"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">姓名</span>
                <input
                  className="input"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">角色</span>
                <select
                  className="select w-full"
                  value={role}
                  disabled={self}
                  onChange={(event) => setRole(event.target.value)}
                >
                  {ROLE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-ink-muted">状态</span>
                <select
                  className="select w-full"
                  value={status}
                  disabled={self}
                  onChange={(event) => setStatus(event.target.value)}
                >
                  <option value="1">启用</option>
                  <option value="0">停用</option>
                </select>
              </label>
              {dialog.mode === "create" ? (
                <>
                  <label className="flex flex-col gap-1">
                    <span className="text-[12px] text-ink-muted">初始密码</span>
                    <input
                      type="password"
                      className="input"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      autoComplete="new-password"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[12px] text-ink-muted">确认密码</span>
                    <input
                      type="password"
                      className="input"
                      value={confirm}
                      onChange={(event) => setConfirm(event.target.value)}
                      autoComplete="new-password"
                    />
                  </label>
                </>
              ) : null}
            </div>
          )}

          {self ? (
            <p className="text-[11px] text-ink-faint">
              不能修改当前登录用户的角色和状态；如需调整，请让其他负责人操作。
            </p>
          ) : null}
        </div>

        <div className="flex h-14 items-center justify-end gap-2 border-t border-line px-5">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? "保存中…" : dialog.mode === "password" ? "重置密码" : "保存"}
          </Button>
        </div>
      </div>
    </div>
  );
}
