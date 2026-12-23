/**
 * 标的所有附件展示：审批核价/生成报价文件前，方便确认模板和格式要求。
 */
import type { DemoFile } from "@/lib/types";

type AttachmentItem = Pick<DemoFile, "name" | "path" | "size">;

function previewHref(filePath: string): string {
  return filePath.startsWith("/files/")
    ? `/preview/${filePath.slice("/files/".length)}`
    : filePath;
}

function fileSizeLabel(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return "—";
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

function fileTypeLabel(name: string): string {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  if (extension === "pdf") return "PDF";
  if (extension === "doc" || extension === "docx") return "Word";
  if (extension === "xls" || extension === "xlsx") return "Excel";
  if (extension === "ppt" || extension === "pptx") return "PPT";
  if (extension === "zip" || extension === "rar" || extension === "7z") return "压缩包";
  return extension ? extension.toUpperCase() : "附件";
}

export function TenderAttachments({
  files,
  title = "标的所有附件",
  description = "请先查看招标附件，确认报价 / 投标文件的模板、格式和提交要求。",
}: {
  files: AttachmentItem[];
  title?: string;
  description?: string;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
            <span className="rounded-full bg-surface px-2 text-[11px] leading-5 text-ink-muted">
              {files.length} 个
            </span>
          </div>
          <p className="mt-0.5 text-[12px] leading-5 text-ink-muted">{description}</p>
        </div>
      </div>

      {files.length > 0 ? (
        <ul className="mt-3 divide-y divide-line overflow-hidden rounded-md border border-line bg-white">
          {files.map((file, index) => (
            <li
              key={`${file.path}-${index}`}
              className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="inline-flex h-7 min-w-[44px] shrink-0 items-center justify-center rounded bg-brand-soft px-1.5 text-[11px] font-medium text-brand">
                  {fileTypeLabel(file.name)}
                </span>
                <div className="min-w-0">
                  <a
                    href={previewHref(file.path)}
                    target="_blank"
                    rel="noreferrer"
                    className="block truncate text-[13px] font-medium text-brand hover:underline"
                    title={file.name}
                  >
                    {file.name}
                  </a>
                  <span className="text-[11px] text-ink-faint">
                    {fileTypeLabel(file.name)} · {fileSizeLabel(file.size)}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2 text-[12px]">
                <a
                  href={previewHref(file.path)}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-md border border-line px-2.5 py-1 text-brand hover:border-brand/40 hover:bg-brand-soft/40"
                >
                  在线预览
                </a>
                <a
                  href={file.path}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-md border border-line px-2.5 py-1 text-ink-muted hover:border-brand/40 hover:text-brand"
                >
                  下载
                </a>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 rounded-md border border-dashed border-line bg-surface/50 px-3 py-4 text-center text-[12px] text-ink-muted">
          该标讯暂无附件。
        </p>
      )}
    </div>
  );
}
