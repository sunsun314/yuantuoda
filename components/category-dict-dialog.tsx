"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/button";
import type { SupplierCategory } from "@/components/supplier-types";
import {
  createCategory,
  deleteCategory,
  renameCategory,
} from "@/lib/actions/category-dict";

export function CategoryDictDialog({
  open,
  categories,
  onClose,
  onChanged,
  overlayClassName = "fixed inset-0 z-[70] flex items-center justify-center bg-ink/40 p-6",
}: {
  open: boolean;
  categories: SupplierCategory[];
  onClose: () => void;
  onChanged: (items: SupplierCategory[], createdCode?: string) => void;
  overlayClassName?: string;
}) {
  const [items, setItems] = useState<SupplierCategory[]>(categories);
  const [newName, setNewName] = useState("");
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setNewName("");
    setEditingCode(null);
    setEditingName("");
    setBusy(null);
    setError(null);
    setNotice(null);
    // 仅在弹窗打开时重置编辑状态，避免父组件更新时打断编辑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 品类字典从服务端加载完成或外部更新时同步列表（不重置编辑状态）
  useEffect(() => {
    if (!open) return;
    setItems(categories);
  }, [open, categories]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const handleAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) {
      setError("请输入品类名称");
      return;
    }
    setBusy("add");
    setError(null);
    setNotice(null);
    try {
      const result = await createCategory({ name });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const next = [...items, result.data];
      setItems(next);
      onChanged(next, result.data.code);
      setNewName("");
      setNotice(`已添加品类「${result.data.name}」`);
    } catch {
      setError("新增品类失败，请稍后重试");
    } finally {
      setBusy(null);
    }
  };

  const startRename = (item: SupplierCategory) => {
    setEditingCode(item.code);
    setEditingName(item.name);
    setError(null);
    setNotice(null);
  };

  const handleRename = async (code: string) => {
    const name = editingName.trim();
    if (!name) {
      setError("品类名称不能为空");
      return;
    }
    setBusy(`rename:${code}`);
    setError(null);
    setNotice(null);
    try {
      const result = await renameCategory({ code, name });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const next = items.map((item) =>
        item.code === code ? { ...item, name: result.data.name } : item,
      );
      setItems(next);
      onChanged(next);
      setEditingCode(null);
      setEditingName("");
      setNotice(`已修改为「${result.data.name}」`);
    } catch {
      setError("修改品类失败，请稍后重试");
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async (item: SupplierCategory) => {
    const confirmed = window.confirm(`确认删除品类「${item.name}」？`);
    if (!confirmed) return;
    setBusy(`delete:${item.code}`);
    setError(null);
    setNotice(null);
    try {
      const result = await deleteCategory({ code: item.code });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const next = items.filter((row) => row.code !== item.code);
      setItems(next);
      onChanged(next);
      if (editingCode === item.code) {
        setEditingCode(null);
        setEditingName("");
      }
      setNotice(`已删除品类「${item.name}」`);
    } catch {
      setError("删除品类失败，请稍后重试");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className={overlayClassName}
      role="dialog"
      aria-modal="true"
      aria-labelledby="category-dict-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="flex w-full max-w-[560px] flex-col overflow-hidden rounded-lg bg-white text-left shadow-card">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
          <div>
            <h2
              id="category-dict-title"
              className="text-[15px] font-semibold text-ink"
            >
              维护品类字典
            </h2>
            <p className="mt-0.5 text-[11px] text-ink-faint">
              新增或维护后，供应商品类和服务标讯品目会同步使用
            </p>
          </div>
          <button
            type="button"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface"
            onClick={onClose}
            disabled={Boolean(busy)}
            aria-label="关闭"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <form onSubmit={handleAdd} className="flex items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-[12px] leading-4 text-ink-muted">
                新增品类
              </span>
              <input
                className="input"
                value={newName}
                onChange={(event) => {
                  setNewName(event.target.value);
                  setError(null);
                }}
                maxLength={50}
                placeholder="例如：钢板"
                autoComplete="off"
                disabled={Boolean(busy)}
              />
            </label>
            <Button type="submit" disabled={Boolean(busy)}>
              {busy === "add" ? "添加中…" : "添加"}
            </Button>
          </form>

          {error ? (
            <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p className="rounded-md border border-status-ok/30 bg-status-ok/5 px-3 py-2 text-[12px] text-status-ok">
              {notice}
            </p>
          ) : null}

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[12px] text-ink-muted">
                已有品类（{items.length}）
              </span>
              <span className="text-[11px] text-ink-faint">
                已被使用的品类不可删除
              </span>
            </div>
            <div className="max-h-[300px] overflow-y-auto rounded-md border border-line">
              {items.length === 0 ? (
                <div className="px-3 py-8 text-center text-[12px] text-ink-faint">
                  暂无品类，请在上方添加
                </div>
              ) : (
                items.map((item) => {
                  const isEditing = editingCode === item.code;
                  const rowBusy =
                    busy === `rename:${item.code}` ||
                    busy === `delete:${item.code}`;
                  return (
                    <div
                      key={item.code}
                      className="flex min-h-[46px] items-center justify-between gap-3 border-b border-line px-3 py-2 last:border-b-0"
                    >
                      {isEditing ? (
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <input
                            className="input h-8"
                            value={editingName}
                            onChange={(event) => setEditingName(event.target.value)}
                            maxLength={50}
                            autoFocus
                            disabled={Boolean(busy)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                void handleRename(item.code);
                              }
                            }}
                          />
                        </div>
                      ) : (
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-medium text-ink">
                            {item.name}
                          </div>
                          <div className="font-mono text-[11px] text-ink-faint">
                            {item.code}
                          </div>
                        </div>
                      )}

                      <div className="flex shrink-0 items-center gap-2 text-[12px]">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              className="text-brand hover:text-brand-dark disabled:cursor-not-allowed disabled:text-ink-faint"
                              onClick={() => void handleRename(item.code)}
                              disabled={Boolean(busy)}
                            >
                              {busy === `rename:${item.code}` ? "保存中…" : "保存"}
                            </button>
                            <button
                              type="button"
                              className="text-ink-muted hover:text-ink disabled:cursor-not-allowed disabled:text-ink-faint"
                              onClick={() => {
                                setEditingCode(null);
                                setEditingName("");
                                setError(null);
                              }}
                              disabled={Boolean(busy)}
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="text-brand hover:text-brand-dark disabled:cursor-not-allowed disabled:text-ink-faint"
                              onClick={() => startRename(item)}
                              disabled={Boolean(busy) || rowBusy}
                            >
                              重命名
                            </button>
                            <button
                              type="button"
                              className="text-status-danger hover:underline disabled:cursor-not-allowed disabled:text-ink-faint disabled:no-underline"
                              onClick={() => void handleDelete(item)}
                              disabled={Boolean(busy) || rowBusy}
                            >
                              {busy === `delete:${item.code}` ? "删除中…" : "删除"}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end border-t border-line px-5 py-3">
          <Button variant="secondary" onClick={onClose} disabled={Boolean(busy)}>
            关闭
          </Button>
        </div>
      </div>
    </div>
  );
}
