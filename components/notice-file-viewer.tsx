"use client";

import { useState } from "react";
import { cn } from "@/components/cn";

export interface NoticeFileViewerFile {
  name: string;
  path: string;
  size: number;
}

function fileSizeLabel(size: number): string {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

function previewHref(filePath: string): string {
  return filePath.startsWith("/files/")
    ? `/preview/${filePath.slice("/files/".length)}`
    : filePath;
}

export function NoticeFileViewer({
  title,
  files,
}: {
  title: string;
  files: NoticeFileViewerFile[];
}) {
  const [activePath, setActivePath] = useState(
    () =>
      files.find((file) => file.name.toLowerCase().endsWith(".pdf"))?.path ??
      files[0]?.path ??
      "",
  );
  const active = files.find((file) => file.path === activePath) ?? files[0];
  if (!active) return null;
  const activePreview = previewHref(active.path);

  return (
    <>
      <div className="flex h-12 items-center justify-between gap-3 border-b border-line px-4">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-[14px] font-semibold text-ink">招标文件</h2>
          <span className="truncate text-[12px] text-ink-muted">
            {files.length > 1 ? `${files.length} 个附件 · ` : ""}
            {active.name} · {fileSizeLabel(active.size)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-3 text-[12px]">
          <a
            href={activePreview}
            target="_blank"
            rel="noreferrer"
            className="text-brand hover:text-brand-dark"
          >
            新窗口预览
          </a>
          <a
            href={active.path}
            target="_blank"
            rel="noreferrer"
            className="text-ink-muted hover:text-brand"
          >
            下载
          </a>
        </div>
      </div>

      {files.length > 1 ? (
        <div className="space-y-1 border-b border-line bg-surface/50 px-3 py-2">
          {files.map((file, index) => {
            const selected = file.path === active.path;
            return (
              <div
                key={`${file.path}-${index}`}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-[12px]",
                  selected
                    ? "bg-brand-soft text-brand"
                    : "text-ink-muted hover:bg-white",
                )}
              >
                <button
                  type="button"
                  onClick={() => setActivePath(file.path)}
                  className="min-w-0 flex-1 truncate text-left"
                  title={file.name}
                >
                  {index + 1}. {file.name}
                  <span className="ml-2 text-[11px] opacity-70">
                    {fileSizeLabel(file.size)}
                  </span>
                </button>
                <a
                  href={file.path}
                  target="_blank"
                  rel="noreferrer"
                  download={file.name}
                  className="shrink-0 font-medium text-brand hover:underline"
                >
                  下载
                </a>
              </div>
            );
          })}
        </div>
      ) : null}

      <iframe
        src={activePreview}
        title={`${title} ${active.name}`}
        className="h-[720px] w-full bg-surface"
      />
    </>
  );
}
