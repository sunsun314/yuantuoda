import Link from "next/link";
import { buttonClass } from "@/components/button";
import { cn } from "@/components/cn";
import { EmptyState } from "@/components/empty-state";
import {
  formatDate,
  formatDateTime,
  remainingLabel,
  remainingToneClass,
} from "@/components/format";
import { CLASSIFICATION_LABELS } from "@/lib/notice-display";
import type { Classification, NoticeDetail } from "@/components/app-types";
import { NoticeAiStatusBadges } from "@/components/notice-ai-status";
import { NoticeCaseAction } from "@/components/notice-case-action";
import { NoticeVoidAction } from "@/components/notice-void-action";
import { NoticeEditAction } from "@/components/notice-edit-dialog";
import { NoticeLogButton } from "@/components/notice-log-timeline";
import { NoticeParsedFieldsEditor } from "@/components/notice-parsed-fields";
import { NoticeReclassifyAction } from "@/components/notice-reclassify-action";
import { NoticeRescreenAction } from "@/components/notice-rescreen-action";
import { OpportunityMaterialTable } from "@/components/opportunity-material-table";
import { PageHeader } from "@/components/page-header";
import { SummaryGrid } from "@/components/summary-grid";
import { toNoticeDetail } from "@/components/view-adapters";
import { getNotice } from "@/lib/actions/notice";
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

function depositLabel(notice: NoticeDetail): string {
  const amount = Number(notice.parsedJson.fields.depositAmount ?? "");
  if (notice.depositRequired === true) {
    return Number.isFinite(amount) && amount > 0
      ? `需要 · ${amount.toLocaleString("zh-CN")} 元`
      : "需要";
  }
  if (notice.depositRequired === false) return "不需要";
  return "未识别";
}

function caLabel(notice: NoticeDetail): string {
  if (notice.caRequired === true) return "需要";
  if (notice.caRequired === false) return "不需要";
  return "未识别";
}

export default async function NoticeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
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
              <Link href="/notices" className={buttonClass()}>
                返回 AI 投标标讯列表
              </Link>
            }
          />
        </div>
      </>
    );
  }

  const parsed = notice.parsedJson;
  const tenderFile =
    notice.files.find((file) => file.type === "TENDER") ?? notice.files[0];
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
            <span>{notice.externalId}</span>
            <span className="text-ink-faint">·</span>
            <span>{notice.purchaser}</span>
            <span className="text-ink-faint">·</span>
            <span>{notice.region}</span>
            <span className="text-ink-faint">·</span>
            <span>发布 {formatDate(notice.publishAt)}</span>
          </span>
        }
        actions={
          <>
            <Link href="/notices" className={buttonClass({ variant: "secondary" })}>
              返回列表
            </Link>
            <NoticeLogButton noticeId={notice.id} title={notice.title} />
            <NoticeReclassifyAction noticeId={notice.id} />
            <NoticeRescreenAction noticeId={notice.id} />
            <NoticeEditAction notice={notice} />
            {notice.stage !== "ABANDONED" &&
            notice.stage !== "FAILED" &&
            !notice.opportunityId ? (
              <NoticeVoidAction noticeId={notice.id} />
            ) : null}
            <NoticeCaseAction
              noticeId={notice.id}
              classification={notice.classification}
              opportunityId={notice.opportunityId || undefined}
              noticeStatus={notice.noticeStatus}
              stage={notice.stage}
            />
          </>
        }
      />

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
          { label: "采购人", value: notice.purchaser },
          {
            label: "投标截止",
            value: (
              <span className="flex flex-wrap items-baseline gap-2">
                <span className="tabular-nums">{formatDate(notice.bidDeadline)}</span>
                <span className={cn("text-[12px]", remainingToneClass(notice.bidDeadline))}>
                  {remainingLabel(notice.bidDeadline)}
                </span>
              </span>
            ),
          },
          { label: "采购方式", value: notice.procurementMethod },
          { label: "保证金", value: depositLabel(notice) },
          { label: "CA要求", value: caLabel(notice) },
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
                <span className="text-[12px] text-ink-faint">未附带</span>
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
              title={`${notice.externalId} 招标文件`}
              className="h-[720px] w-full bg-surface"
            />
          ) : (
            <div className="h-[720px]">
              <EmptyState
                title="暂无招标文件预览"
                description="该条未附带 PDF / Word / Excel 文件；解析结果仍可查看。"
                action={
                  <Link href="/notices" className={buttonClass({ variant: "secondary" })}>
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
                      : "bg-status-danger/10 text-status-danger",
                  )}
                >
                  {parsed.aiScreening === "PASSED" ? "通过" : "不通过"}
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
              fieldSources={parsed.fieldSources}
              parsedAt={notice.parsedAt}
              parseModel={notice.parseModel}
            />
          </div>
        </section>
      </div>

      {materialTables.length > 0 ? (
        <OpportunityMaterialTable
          opportunityId={notice.id}
          tables={materialTables}
          selectedId={materialTable?.id ?? materialTables[0]?.id ?? null}
        />
      ) : (
        <section className="card mt-4 overflow-hidden">
          <div className="flex h-12 items-center justify-between border-b border-line px-4">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-semibold text-ink">物料明细</h2>
              <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
                附件解析
              </span>
            </div>
            <span className="text-[11px] text-ink-faint">只读展示</span>
          </div>
          <div className="px-4 py-8">
            <EmptyState
              title="暂无物料明细"
              description="当前标讯附件中尚未解析出可用的物料或报价表。"
            />
          </div>
        </section>
      )}
    </>
  );
}
