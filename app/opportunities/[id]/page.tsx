import Link from "next/link";

import { BidDocumentSpecPanel } from "@/components/bid-document-spec-panel";
import { buttonClass } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { NoticeParsedFieldsEditor } from "@/components/notice-parsed-fields";
import { OpportunityMaterialTable } from "@/components/opportunity-material-table";
import { toNoticeDetail, toOpportunityDetail } from "@/components/view-adapters";
import {
  ensureOpportunityMaterialTable,
  getOpportunityMaterialExtraction,
} from "@/lib/actions/material-table";
import { getNotice } from "@/lib/actions/notice";
import { getOpportunity } from "@/lib/actions/opportunity";
import { filterExistingFiles } from "@/lib/storage";

function previewHref(filePath: string): string {
  return filePath.startsWith("/files/")
    ? `/preview/${filePath.slice("/files/".length)}`
    : filePath;
}

function fileSizeLabel(size: number): string {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

export default async function OpportunityDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [result, noticeResult] = await Promise.all([
    getOpportunity({ id }),
    getNotice({ id }).catch(() => null),
  ]);
  const opportunity = result.ok ? toOpportunityDetail(result.data) : null;
  const notice = noticeResult?.ok ? toNoticeDetail(noticeResult.data) : null;

  if (!opportunity) return null;

  const materialResult = await ensureOpportunityMaterialTable({ opportunityId: id });
  const materialTable = materialResult?.ok ? materialResult.data : null;
  const extractionResult = await getOpportunityMaterialExtraction({ opportunityId: id });
  const extractedTables = extractionResult?.ok
    ? extractionResult.data?.tables ?? []
    : [];
  const materialTables =
    materialTable &&
    !extractedTables.some((table) => table.id === materialTable.id)
      ? [materialTable, ...extractedTables]
      : extractedTables.map((table) =>
          materialTable && table.id === materialTable.id ? materialTable : table,
        );

  const rawFiles = notice?.files ?? opportunity.files ?? [];
  const files = await filterExistingFiles(rawFiles);
  const filesCleaned =
    Boolean(notice?.filesCleanedAt) ||
    (rawFiles.length > 0 && files.length === 0);
  const primaryFile = files.find((file) => file.type === "TENDER") ?? files[0];
  const previewSrc = primaryFile ? previewHref(primaryFile.path) : null;
  return (
    <>
      {materialTables.length > 0 ? (
        <OpportunityMaterialTable
          opportunityId={id}
          tables={materialTables}
          selectedId={materialTable?.id ?? materialTables[0]?.id ?? null}
        />
      ) : (
        <section className="card mt-4 overflow-hidden">
          <div className="flex h-12 items-center justify-between border-b border-line px-4">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-semibold text-ink">产品明细</h2>
              <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
                附件解析
              </span>
            </div>
          </div>
          <div className="px-4 py-8">
            <EmptyState
              title="暂无产品明细"
              description="附件中尚未解析出可用的产品或报价表，可在标讯详情核对附件与解析结果。"
              action={
                <Link
                  href={`/notices/${opportunity.id}`}
                  className={buttonClass({ variant: "secondary" })}
                >
                  查看标讯详情
                </Link>
              }
            />
          </div>
        </section>
      )}

      <section className="card mt-4 px-5 py-4">
        <div className="mb-3">
          <h2 className="text-[14px] font-semibold text-ink">标讯解析字段</h2>
          <p className="mt-0.5 text-[12px] text-ink-faint">
            AI / 规则在标讯解析阶段提取的信息，可手工更正并保存
          </p>
        </div>
        <NoticeParsedFieldsEditor
          noticeId={id}
          fields={notice?.parsedJson?.fields ?? opportunity.parsedFields ?? {}}
          missing={notice?.parsedJson?.missing ?? []}
          parsedAt={notice?.parsedAt}
          parseModel={notice?.parseModel}
        />
      </section>

      <section className="card mt-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-ink">原始公告文件</h2>
            {primaryFile ? (
              <p className="mt-0.5 truncate text-[12px] text-ink-muted">
                {primaryFile.name} · {fileSizeLabel(primaryFile.size)} · 共{" "}
                {files.length} 个文件
              </p>
            ) : (
              <p className="mt-0.5 text-[12px] text-ink-muted">暂无原始公告附件</p>
            )}
          </div>
          {primaryFile ? (
            <div className="flex shrink-0 items-center gap-3 text-[13px]">
              <a
                href={previewHref(primaryFile.path)}
                target="_blank"
                rel="noreferrer"
                className="text-brand hover:underline"
              >
                新窗口预览
              </a>
              <a
                href={primaryFile.path}
                target="_blank"
                rel="noreferrer"
                className="text-ink-muted hover:text-brand"
              >
                下载
              </a>
            </div>
          ) : null}
        </div>
        {primaryFile && previewSrc ? (
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 text-[13px] text-ink-muted hover:bg-surface/60">
              <span>展开查看原始公告文件预览</span>
              <span className="text-[12px] text-ink-faint group-open:hidden">展开</span>
              <span className="hidden text-[12px] text-ink-faint group-open:inline">收起</span>
            </summary>
            <div className="border-t border-line">
              <iframe
                src={previewSrc}
                title={`${opportunity.title} 原始公告文件`}
                className="h-[560px] w-full bg-surface"
              />
              {files.length > 1 ? (
                <div className="border-t border-line px-5 py-3">
                  <div className="text-[12px] font-medium text-ink">全部附件</div>
                  <ul className="mt-2 space-y-1.5">
                    {files.map((file) => (
                      <li
                        key={file.path}
                        className="flex items-center justify-between gap-3 text-[12px]"
                      >
                        <a
                          href={previewHref(file.path)}
                          target="_blank"
                          rel="noreferrer"
                          className="min-w-0 truncate text-brand hover:underline"
                          title={file.name}
                        >
                          {file.name}
                        </a>
                        <a
                          href={file.path}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 text-ink-muted hover:text-brand"
                        >
                          下载
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </details>
        ) : (
          <p className="px-5 py-4 text-[13px] text-ink-faint">
            {filesCleaned
              ? "该标讯已过截止时间且未完成投标，原始公告文件已自动清理。"
              : "该标讯没有原始公告文件。"}
          </p>
        )}
      </section>

      {notice?.rawText ? (
        <section className="card mt-4 px-5 py-4">
          <details>
            <summary className="cursor-pointer text-[14px] font-semibold text-ink">
              查看原始公告正文
            </summary>
            <pre className="mt-3 max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface p-3 text-[12px] leading-6 text-ink-muted">
              {notice.rawText}
            </pre>
          </details>
        </section>
      ) : null}

      <BidDocumentSpecPanel opportunityId={id} />
    </>
  );
}
