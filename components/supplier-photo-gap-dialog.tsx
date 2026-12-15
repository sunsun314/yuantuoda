"use client";

import { useState } from "react";
import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import type { SupplierPhoto } from "@/components/supplier-types";
import { saveSupplierPhotos } from "@/lib/actions/supplier-admin";

/** 提交审批前补齐供应商图片。当前只要求至少一张，不校验执照字段。 */
export function SupplierPhotoGapDialog({
  suppliers,
  onClose,
  onSaved,
}: {
  suppliers: Array<{ id: string; name: string }>;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [photos, setPhotos] = useState<Record<string, SupplierPhoto[]>>({});
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = suppliers.every((supplier) => (photos[supplier.id]?.length ?? 0) > 0);

  const upload = async (supplierId: string, files: FileList | null) => {
    if (!files || files.length === 0) return;
    const current = photos[supplierId] ?? [];
    const remaining = 10 - current.length;
    if (remaining <= 0) {
      setError("每个供应商最多上传 10 张图片");
      return;
    }
    setError(null);
    setUploadingId(supplierId);
    try {
      const uploaded: SupplierPhoto[] = [];
      for (const file of Array.from(files).slice(0, remaining)) {
        if (!file.type.startsWith("image/") || file.size === 0) {
          setError(`${file.name} 不是有效图片`);
          continue;
        }
        if (file.size > 5 * 1024 * 1024) {
          setError(`${file.name} 超过 5MB`);
          continue;
        }
        const formData = new FormData();
        formData.append("file", file);
        formData.append("category", "supplier-photo");
        const response = await fetch("/api/files", { method: "POST", body: formData });
        const result = await response.json();
        if (!response.ok || !result.ok) {
          throw new Error(result.error ?? "图片上传失败");
        }
        uploaded.push({
          name: result.data.name,
          path: result.data.url,
          size: result.data.size,
        });
      }
      if (uploaded.length > 0) {
        setPhotos((prev) => ({
          ...prev,
          [supplierId]: [...(prev[supplierId] ?? []), ...uploaded].slice(0, 10),
        }));
      }
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "图片上传失败");
    } finally {
      setUploadingId(null);
    }
  };

  const save = async () => {
    if (!ready) {
      setError("每个选定供应商都要至少上传一张图片");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      for (const supplier of suppliers) {
        const result = await saveSupplierPhotos({
          id: supplier.id,
          photos: photos[supplier.id] ?? [],
          actorId: readDemoUser()?.id,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
      }
      await onSaved();
    } catch {
      setError("图片保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6">
      <div className="flex max-h-[86vh] w-full max-w-[640px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">补齐供应商图片</h2>
            <p className="text-[11px] text-ink-faint">
              提交审批前，选定供应商需要上传营业执照或其他图片，至少一张。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving || uploadingId !== null}
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink"
            aria-label="关闭"
          >
            ✕
          </button>
        </div>
        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {error ? (
            <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
              {error}
            </p>
          ) : null}
          {suppliers.map((supplier) => {
            const items = photos[supplier.id] ?? [];
            return (
              <section key={supplier.id} className="rounded-md border border-line px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-medium text-ink">{supplier.name}</div>
                    <div className="mt-0.5 text-[12px] text-ink-muted">
                      {items.length > 0 ? `已选择 ${items.length} 张` : "还没有图片"}
                    </div>
                  </div>
                  <label className="inline-flex h-8 cursor-pointer items-center rounded-md bg-brand px-3 text-[12px] font-medium text-white hover:bg-brand-dark">
                    {uploadingId === supplier.id ? "上传中…" : "上传图片"}
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      disabled={saving || uploadingId !== null}
                      onChange={(event) => {
                        void upload(supplier.id, event.target.files);
                        event.target.value = "";
                      }}
                    />
                  </label>
                </div>
                {items.length > 0 ? (
                  <ul className="mt-2 space-y-1">
                    {items.map((photo, index) => (
                      <li key={`${photo.path}-${index}`} className="flex items-center justify-between gap-2 text-[12px]">
                        <span className="truncate text-ink">{photo.name}</span>
                        <button
                          type="button"
                          className="shrink-0 text-ink-muted hover:text-status-danger"
                          onClick={() =>
                            setPhotos((prev) => ({
                              ...prev,
                              [supplier.id]: items.filter((_, itemIndex) => itemIndex !== index),
                            }))
                          }
                        >
                          移除
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="secondary" onClick={onClose} disabled={saving || uploadingId !== null}>
            取消
          </Button>
          <Button onClick={() => void save()} disabled={!ready || saving || uploadingId !== null}>
            {saving ? "保存中…" : "保存并提交审批"}
          </Button>
        </div>
      </div>
    </div>
  );
}
