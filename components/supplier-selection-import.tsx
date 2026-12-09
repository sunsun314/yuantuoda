"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/button";
import { useToast } from "@/components/toast";

interface ImportResult {
  total: number;
  imported: number;
  created: number;
  updated: number;
  blank: number;
  skipped: number;
}

export function SupplierSelectionImport() {
  const router = useRouter();
  const { show } = useToast();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setImporting(true);
    setResult(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch("/api/supplier-selection/import", {
        method: "POST",
        body: formData,
      });
      const payload = (await response.json().catch(() => null)) as
        | { ok: true; data: ImportResult }
        | { ok: false; error?: string }
        | null;

      if (!response.ok || !payload || !payload.ok) {
        const message =
          payload && "error" in payload && payload.error
            ? payload.error
            : "导入失败，请检查 Excel 内容";
        show(message, "error");
        return;
      }

      setResult(payload.data);
      show(
        `导入完成：共 ${payload.data.imported} 条，新增 ${payload.data.created}，更新 ${payload.data.updated}`,
      );
      router.refresh();
    } catch {
      show("导入失败，请稍后重试", "error");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        ref={inputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={handleFile}
      />
      <a
        href="/api/supplier-selection/template"
        className="inline-flex h-9 items-center rounded-md border border-line bg-white px-3 text-[13px] text-ink-muted transition-colors hover:border-brand hover:text-brand"
      >
        下载模板
      </a>
      <Button
        variant="secondary"
        onClick={() => inputRef.current?.click()}
        disabled={importing}
      >
        {importing ? "导入中…" : "导入 Excel"}
      </Button>
      {result ? (
        <span className="text-[11px] leading-5 text-ink-faint">
          共 {result.total} 行 · 新增 {result.created} · 更新 {result.updated}
          {result.blank > 0 ? ` · 空行 ${result.blank}` : ""}
        </span>
      ) : null}
    </div>
  );
}
