"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { useToast } from "@/components/toast";
import { getSupplier } from "@/components/supplier-data";
import type {
  SupplierDetail,
  SupplierQualification,
} from "@/components/supplier-types";
import { verifySupplierCredentials } from "@/lib/actions/supplier-credentials";

const GROUPS: Array<{ key: string; label: string; hint?: string }> = [
  { key: "BUSINESS_LICENSE", label: "营业执照" },
  { key: "FACTORY_PHOTO", label: "厂区照片", hint: "可多张" },
  { key: "TAX_CERT", label: "完税证明" },
  { key: "STORE_PHOTO", label: "店面门头照片" },
  { key: "OTHER", label: "其他资质" },
];

const TYPE_LABELS: Record<string, string> = {
  BUSINESS_LICENSE: "营业执照",
  FACTORY_PHOTO: "厂区照片",
  TAX_CERT: "完税证明",
  STORE_PHOTO: "店面门头照片",
  PRODUCT_CERT: "产品认证",
  OTHER: "其他",
};

function groupOf(type: string): string {
  return ["BUSINESS_LICENSE", "FACTORY_PHOTO", "TAX_CERT", "STORE_PHOTO"].includes(type)
    ? type
    : "OTHER";
}

function credentialStatus(item: SupplierQualification): {
  label: string;
  className: string;
} {
  if (item.expires_at) {
    const time = Date.parse(item.expires_at);
    if (Number.isFinite(time) && time < Date.now()) {
      return { label: "已过期", className: "bg-status-danger/10 text-status-danger" };
    }
  }
  if (item.verified_at) {
    return { label: "已核验", className: "bg-status-ok/10 text-status-ok" };
  }
  return { label: "待核验", className: "bg-status-warn/10 text-status-warn" };
}

export function SupplierCredentialDialog({
  supplierId,
  supplierName,
  onClose,
}: {
  supplierId: string;
  supplierName: string;
  onClose: () => void;
}) {
  const { show } = useToast();
  const [supplier, setSupplier] = useState<SupplierDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getSupplier({ id: supplierId })
      .then((result) => {
        if (!alive) return;
        if (result.ok) setSupplier(result.data);
        else setError(result.error);
      })
      .catch(() => {
        if (alive) setError("供应商档案加载失败，请稍后重试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [supplierId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !verifying) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, verifying]);

  const handleVerify = async () => {
    const actor = readDemoUser();
    if (!actor) {
      show("请先登录后再核验", "error");
      return;
    }
    setVerifying(true);
    try {
      const result = await verifySupplierCredentials({
        supplierId,
        actorId: actor.id,
      });
      if (result.ok) {
        setSupplier((current) =>
          current
            ? {
                ...current,
                qualifications: current.qualifications.map((item) => ({
                  ...item,
                  verified_at: result.data.verifiedAt,
                })),
              }
            : current,
        );
        show("资质材料已确认核验");
      } else {
        show(result.error, "error");
      }
    } catch {
      show("资质核验失败，请稍后重试", "error");
    } finally {
      setVerifying(false);
    }
  };

  const groups = GROUPS.map((group) => ({
    ...group,
    items: (supplier?.qualifications ?? []).filter(
      (item) => groupOf(item.type) === group.key,
    ),
  }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 px-4 py-6">
      <div className="flex max-h-full w-full max-w-[920px] flex-col overflow-hidden rounded-lg bg-white shadow-card">
        <div className="flex h-14 items-center justify-between border-b border-line px-5">
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold text-ink">
              {supplier?.name ?? supplierName} · 资质档案
            </h2>
            <p className="truncate text-[11px] text-ink-faint">
              {supplier
                ? `${supplier.supplierCode ?? "—"} · ${supplier.regionName ?? "—"} · ${supplier.contactName ?? "—"} ${supplier.contactPhone ?? ""}`
                : "正在读取供应商资料…"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={verifying}
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink"
            aria-label="关闭"
          >
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error ? (
            <p className="rounded-md border border-status-danger/30 bg-status-danger/5 px-3 py-2 text-[12px] text-status-danger">
              {error}
            </p>
          ) : null}

          {loading ? (
            <div className="grid grid-cols-2 gap-4">
              {[0, 1, 2, 3].map((index) => (
                <div key={index} className="h-[220px] animate-pulse rounded-lg bg-surface" />
              ))}
            </div>
          ) : (
            <div className="space-y-5">
              {groups.map((group) => (
                <section key={group.key}>
                  <div className="mb-2 flex items-center gap-2">
                    <h3 className="text-[13px] font-semibold text-ink">{group.label}</h3>
                    {group.hint ? (
                      <span className="text-[11px] text-ink-faint">{group.hint}</span>
                    ) : null}
                    <span className="text-[11px] text-ink-faint">
                      {group.items.length} 份
                    </span>
                  </div>

                  {group.items.length === 0 ? (
                    <div className="rounded-md border border-dashed border-line px-4 py-5 text-center text-[12px] text-ink-faint">
                      未上传{group.label}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-4">
                      {group.items.map((item, index) => {
                        const status = credentialStatus(item);
                        return (
                          <a
                            key={`${item.type}-${index}`}
                            href={item.file_path ?? "/files/demo/cred/other.svg"}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="group overflow-hidden rounded-lg border border-line bg-white transition-colors hover:border-brand/50"
                          >
                            <div className="relative h-[180px] overflow-hidden bg-surface">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={item.file_path ?? "/files/demo/cred/other.svg"}
                                alt={`${TYPE_LABELS[item.type] ?? item.type}`}
                                className="h-full w-full object-cover transition-transform group-hover:scale-[1.02]"
                              />
                              <span
                                className={`absolute left-2 top-2 rounded px-2 py-0.5 text-[11px] font-medium ${status.className}`}
                              >
                                {status.label}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 px-3 py-2">
                              <div className="min-w-0">
                                <div className="truncate text-[12px] font-medium text-ink">
                                  {TYPE_LABELS[item.type] ?? item.type}
                                </div>
                                <div className="truncate text-[11px] text-ink-faint">
                                  {item.number ?? "—"}
                                  {item.expires_at ? ` · 有效期至 ${item.expires_at}` : ""}
                                </div>
                              </div>
                              <span className="shrink-0 text-[11px] text-brand">查看原图</span>
                            </div>
                          </a>
                        );
                      })}
                    </div>
                  )}
                </section>
              ))}
            </div>
          )}
        </div>

        <div className="flex h-14 items-center justify-between gap-2 border-t border-line px-5">
          <span className="text-[11px] text-ink-faint">
            点击图片可查看原图；确认后写入核验时间和操作日志。
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose} disabled={verifying}>
              关闭
            </Button>
            <Button onClick={handleVerify} disabled={verifying || loading || Boolean(error)}>
              {verifying ? "核验中…" : "确认资质已核验"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
