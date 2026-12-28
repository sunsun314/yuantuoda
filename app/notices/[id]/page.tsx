import Link from "next/link";
import { buttonClass } from "@/components/button";
import { cn } from "@/components/cn";
import { EmptyState } from "@/components/empty-state";
import {
  formatDate,
  formatDateHour,
  formatDateTime,
  remainingLabel,
  remainingToneClass,
} from "@/components/format";
import { CLASSIFICATION_LABELS, screeningStatusLabel } from "@/lib/notice-display";
import type { Classification } from "@/components/app-types";
import { NoticeAiStatusBadges } from "@/components/notice-ai-status";
import { NoticeCaseAction } from "@/components/notice-case-action";
import { NoticeDebugAction } from "@/components/notice-debug-dialog";
import { NoticeRestoreAction } from "@/components/notice-restore-action";
import { NoticeVoidAction } from "@/components/notice-void-action";
import { NoticeEditAction } from "@/components/notice-edit-dialog";
import { NoticeLogButton } from "@/components/notice-log-timeline";
import { NoticeParsedFieldsEditor } from "@/components/notice-parsed-fields";
import { NoticeReclassifyAction } from "@/components/notice-reclassify-action";
import { NoticeReparseAction } from "@/components/notice-reparse-action";
import { NoticeRescreenAction } from "@/components/notice-rescreen-action";
import { OpportunityMaterialTable } from "@/components/opportunity-material-table";
import { PageHeader } from "@/components/page-header";
import { SummaryGrid } from "@/components/summary-grid";
import { toNoticeDetail } from "@/components/view-adapters";
import { getNotice } from "@/lib/actions/notice";
import { filterExistingFiles } from "@/lib/storage";
import {
  ensureOpportunityMaterialTable,
  getOpportunityMaterialExtraction,
} from "@/lib/actions/material-table";

const CLASSIFICATION_CLASS: Record<Classification, string> = {
  SIMPLE: "bg-status-ok/10 text-status-ok",
  COMPLEX: "bg-status-warn/10 text-status-warn",
  UNKNOWN: "bg-ink-faint/10 text-ink-muted",
};

function fileSizeLabel(size: number): string {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

function resolveReturnHref(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !raw.startsWith("/notices")) return "/notices";
  if (raw !== "/notices" && !raw.startsWith("/notices?")) return "/notices";
  return raw;
}

export default async function NoticeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const returnHref = resolveReturnHref(query.returnTo);
  const result = await getNotice({ id });
  const notice = result.ok ? toNoticeDetail(result.data) : null;
  const materialResult = result.ok
    ? await ensureOpportunityMaterialTable({ opportunityId: id })
    : null;
  const materialTable = materialResult?.ok ? materialResult.data : null;
  const extractionResult = result.ok
    ? await getOpportunityMaterialExtraction({ opportunityId: id })
    : null;
  const extractedTables = extractionResult?.ok
    ? extractionResult.data?.tables ?? []
    : [];
  // 选中表可能刚完成预分组，合并进列表，避免 extraction 缓存滞后
  const materialTables =
    materialTable &&
    !extractedTables.some((table) => table.id === materialTable.id)
      ? [materialTable, ...extractedTables]
      : extractedTables.map((table) =>
          materialTable && table.id === materialTable.id ? materialTable : table,
        );

  if (!notice) {
    return (
      <>
        <PageHeader title="AI 投标标讯详情" subtitle="标讯不存在或已被移除" />
        <div className="card">
          <EmptyState
            title={`未找到标讯 ${id}`}
            description="该标讯可能已被移除，或者链接中的编号不正确。"
            action={
              <Link href={returnHref} className={buttonClass()}>
                返回 AI 投标标讯列表
              </Link>
            }
          />
        </div>
      </>
    );
  }

  const parsed = notice.parsedJson;
  const existingFiles = await filterExistingFiles(notice.files);
  const filesCleaned =
    Boolean(notice.filesCleanedAt) ||
    (notice.files.length > 0 && existingFiles.length === 0);
  const tenderFile =
    existingFiles.find((file) => file.type === "TENDER") ?? existingFiles[0];
  const previewSrc = tenderFile
    ? tenderFile.path.startsWith("/files/")
      ? `/preview/${tenderFile.path.slice("/files/".length)}`
      : tenderFile.path
    : null;

  return (
    <>
      <PageHeader
        title={notice.title}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{notice.purchaser}</span>
            <span className="text-ink-faint">·</span>
            <span>{notice.region}</span>
          </span>
        }
        actions={
          <>
            {notice.fileSupplementedAt ? (
              <span
                title={`最近补充附件：${formatDateTime(notice.fileSupplementedAt)}${
                  (notice.fileSupplementNames ?? []).length > 0
                    ? `\n新增文件：${(notice.fileSupplementNames ?? []).join("、")}`
                    : ""
                }`}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-status-warn/40 bg-status-warn/10 px-2.5 text-[12px] font-medium text-status-warn"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-status-warn" />
                标讯补充过文件，请重新查看
              </span>
            ) : null}
            <Link href={returnHref} className={buttonClass({ variant: "secondary" })}>
              返回列表
            </Link>
            <NoticeLogButton noticeId={notice.id} title={notice.title} />
            <NoticeReclassifyAction noticeId={notice.id} />
            <NoticeRescreenAction noticeId={notice.id} />
            <NoticeReparseAction noticeId={notice.id} />
            <NoticeEditAction notice={notice} />
            {notice.stage !== "ABANDONED" &&
            notice.stage !== "FAILED" &&
            !notice.opportunityId ? (
              <NoticeVoidAction noticeId={notice.id} redirectTo={returnHref} />
            ) : null}
            <NoticeCaseAction
              noticeId={notice.id}
              classification={notice.classification}
              opportunityId={notice.opportunityId || undefined}
              noticeStatus={notice.noticeStatus}
              stage={notice.stage}
            />
            <NoticeDebugAction noticeId={notice.id} title={notice.title} />
          </>
        }
      />

      {notice.stage === "ABANDONED" ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-status-danger/30 bg-status-danger/5 px-4 py-3">
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-status-danger">该标讯已作废</div>
            <div className="mt-1 text-[12px] leading-5 text-ink-muted">
              {notice.voidReason ? `作废原因：${notice.voidReason}` : "未记录作废原因"}
              {notice.voidedAt ? ` · 作废时间：${formatDateTime(notice.voidedAt)}` : ""}
            </div>
            {!notice.opportunityId ? (
              <div className="mt-1 text-[11px] leading-4 text-ink-faint">
                仅投标负责人或部门负责人可以恢复为未作废状态。
              </div>
            ) : null}
          </div>
          {!notice.opportunityId ? (
            <div className="shrink-0">
              <NoticeRestoreAction noticeId={notice.id} title={notice.title} />
            </div>
          ) : null}
        </div>
      ) : notice.stage === "FAILED" ? (
        <div className="mb-4 rounded-md border border-status-danger/30 bg-status-danger/5 px-4 py-3">
          <div className="text-[13px] font-medium text-status-danger">该标讯已流标</div>
        </div>
      ) : null}

      <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px] text-ink-muted">
        <span>AI 状态</span>
        <NoticeAiStatusBadges
          classification={notice.classification}
          hasFiles={notice.hasFiles}
          aiScreening={notice.aiScreening}
        />
      </div>

      <SummaryGrid
        items={[
          { label: "招标编号", value: notice.tenderCode || "—" },
          { label: "采购人", value: notice.purchaser },
          {
            label: "发布时间",
            value: (
              <span className="tabular-nums">{formatDateTime(notice.publishAt)}</span>
            ),
          },
          {
            label: "投标截止",
            value: (
              <span className="flex flex-wrap items-baseline gap-2">
                <span className="tabular-nums">{formatDateHour(notice.bidDeadline)}</span>
                <span className={cn("text-[12px]", remainingToneClass(notice.bidDeadline))}>
                  {remainingLabel(notice.bidDeadline)}
                </span>
              </span>
            ),
          },
          { label: "标讯来源", value: notice.sourceLabel },
          {
            label: "原文链接",
            value: notice.sourceUrl ? (
              <a
                href={notice.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="text-brand hover:underline"
              >
                打开原始页面 ↗
              </a>
            ) : (
              "—"
            ),
          },
        ]}
      />

      <div className="mt-4 grid grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] gap-4">
        <section className="card self-start overflow-hidden">
          <div className="flex h-12 items-center justify-between gap-3 border-b border-line px-4">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="text-[14px] font-semibold text-ink">招标文件</h2>
              {tenderFile ? (
                <span className="truncate text-[12px] text-ink-muted">
                  {tenderFile.name} · {fileSizeLabel(tenderFile.size)}
                </span>
              ) : (
                <span className="text-[12px] text-ink-faint">
                  {filesCleaned ? "已清理" : "未附带"}
                </span>
              )}
            </div>
            {tenderFile ? (
              <div className="flex shrink-0 items-center gap-3 text-[12px]">
                <a
                  href={previewSrc ?? tenderFile.path}
                  target="_blank"
                  rel="noreferrer"
                  className="text-brand hover:text-brand-dark"
                >
                  新窗口预览
                </a>
                <a
                  href={tenderFile.path}
                  target="_blank"
                  rel="noreferrer"
                  className="text-ink-muted hover:text-brand"
                >
                  下载
                </a>
              </div>
            ) : null}
          </div>

          {tenderFile && previewSrc ? (
            <iframe
              src={previewSrc}
              title={`${notice.title} 招标文件`}
              className="h-[720px] w-full bg-surface"
            />
          ) : (
            <div className="h-[720px]">
              <EmptyState
                title={filesCleaned ? "原始文件已清理" : "暂无招标文件预览"}
                description={
                  filesCleaned
                    ? "该标讯已过截止时间且未完成投标，系统已自动清理原始招标文件以释放磁盘空间；解析结果和正文数据仍可查看。"
                    : "该条未附带 PDF / Word / Excel 文件；解析结果仍可查看。"
                }
                action={
                  <Link href={returnHref} className={buttonClass({ variant: "secondary" })}>
                    返回 AI 投标标讯列表
                  </Link>
                }
              />
            </div>
          )}
        </section>

        <section className="card self-start overflow-hidden">
          <div className="flex h-12 items-center border-b border-line px-4">
            <h2 className="text-[14px] font-semibold text-ink">AI 解析结果</h2>
          </div>

          <div className="space-y-4 p-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] text-ink-muted">分类判定</span>
                <span
                  className={cn(
                    "inline-flex h-6 items-center rounded-md px-2 text-[12px] font-medium",
                    CLASSIFICATION_CLASS[parsed.classification],
                  )}
                >
                  {CLASSIFICATION_LABELS[parsed.classification]}
                </span>
                {parsed.classification === "COMPLEX" ? (
                  <span className="text-[11px] text-status-warn">需人工复核</span>
                ) : null}
              </div>
              <p className="mt-1.5 text-[12px] leading-5 text-ink-muted">
                {parsed.classificationReason}
              </p>
              {parsed.classifiedAt ? (
                <p className="mt-0.5 text-[11px] text-ink-faint">
                  {parsed.classificationSource === "AI" ? "AI 分类" : "规则兜底"}
                  {parsed.classificationModel ? ` · ${parsed.classificationModel}` : ""}
                  {` · ${formatDateTime(parsed.classifiedAt)}`}
                </p>
              ) : null}
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] text-ink-muted">AI 筛选</span>
                <span
                  className={cn(
                    "inline-flex h-6 items-center rounded-md px-2 text-[12px] font-medium",
                    parsed.aiScreening === "PASSED"
                      ? "bg-status-ok/10 text-status-ok"
                      : parsed.aiScreening === "FAILED"
                        ? "bg-status-danger/10 text-status-danger"
                        : "bg-surface text-ink-muted",
                  )}
                >
                  {screeningStatusLabel(parsed.aiScreening)}
                </span>
                {parsed.screeningSource ? (
                  <span className="text-[11px] text-ink-faint">
                    {parsed.screeningSource === "AI" ? "AI 判定" : "规则判定"}
                  </span>
                ) : null}
              </div>
              <p className="mt-1.5 text-[12px] leading-5 text-ink-muted">
                {parsed.screeningReason ?? "尚未执行 AI 筛选，可点击右上角「重新 AI 筛选」"}
              </p>
              {parsed.screenedAt ? (
                <p className="mt-0.5 text-[11px] text-ink-faint">
                  筛选时间：{formatDateTime(parsed.screenedAt)}
                  {parsed.screeningModel ? ` · ${parsed.screeningModel}` : ""}
                </p>
              ) : null}
            </div>

            <NoticeParsedFieldsEditor
              noticeId={notice.id}
              fields={parsed.fields}
              missing={parsed.missing}
              parsedAt={notice.parsedAt}
              parseModel={notice.parseModel}
              layout="single"
            />
          </div>
        </section>
      </div>

      <OpportunityMaterialTable
        opportunityId={notice.id}
        tables={materialTables}
        selectedId={materialTable?.id ?? materialTables[0]?.id ?? null}
      />
    </>
  );
}
