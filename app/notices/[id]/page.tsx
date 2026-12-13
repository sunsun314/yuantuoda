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
import {
  CLASSIFICATION_LABELS,
  PARSE_FIELD_LABELS,
} from "@/lib/notice-display";
import type { Classification, NoticeDetail } from "@/components/app-types";
import { Money } from "@/components/money";
import { NoticeAiStatusBadges } from "@/components/notice-ai-status";
import { NoticeCaseAction } from "@/components/notice-case-action";
import { NoticeEditAction } from "@/components/notice-edit-dialog";
import { NoticeLogButton } from "@/components/notice-log-timeline";
import { NoticeReclassifyAction } from "@/components/notice-reclassify-action";
import { NoticeRescreenAction } from "@/components/notice-rescreen-action";
import { PageHeader } from "@/components/page-header";
import { StatusTag } from "@/components/status-tag";
import { SummaryGrid } from "@/components/summary-grid";
import { Tooltip } from "@/components/tooltip";
import { toNoticeDetail } from "@/components/view-adapters";
import { getNotice } from "@/lib/actions/notice";

const CLASSIFICATION_CLASS: Record<Classification, string> = {
  SIMPLE: "bg-status-ok/10 text-status-ok",
  COMPLEX: "bg-status-warn/10 text-status-warn",
  UNKNOWN: "bg-ink-faint/10 text-ink-muted",
};

function confidenceBarClass(confidence: number): string {
  if (confidence >= 0.8) return "bg-status-ok";
  if (confidence >= 0.6) return "bg-status-warn";
  return "bg-status-danger";
}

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

function parsedFieldValue(key: string, value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (key === "depositAmount") {
    const amount = Number(value);
    return Number.isFinite(amount)
      ? `${amount.toLocaleString("zh-CN")} 元`
      : value;
  }
  return value;
}

export default async function NoticeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getNotice({ id });
  const notice = result.ok ? toNoticeDetail(result.data) : null;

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
  const confidencePct = Math.round(parsed.confidence * 100);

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
            <NoticeCaseAction
              noticeId={notice.id}
              classification={notice.classification}
              opportunityId={notice.opportunityId || undefined}
              noticeStatus={notice.noticeStatus}
            />
          </>
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px] text-ink-muted">
        <span>AI 状态</span>
        <NoticeAiStatusBadges
          classification={notice.classification}
          confidence={notice.confidence}
          hasFiles={notice.hasFiles}
          aiScreening={notice.aiScreening}
        />
      </div>

      <SummaryGrid
        items={[
          { label: "采购人", value: notice.purchaser },
          {
            label: "预算金额",
            value: <Money value={notice.budgetAmount} className="text-[14px] font-medium" />,
          },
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
          { label: "代理机构", value: notice.agency },
          { label: "品目", value: notice.category },
          {
            label: "商机阶段",
            value: <StatusTag kind="stage" value={notice.stage} />,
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
          <div className="flex h-12 items-center justify-between border-b border-line px-4">
            <h2 className="text-[14px] font-semibold text-ink">AI 解析结果</h2>
            <span className="text-[12px] text-ink-muted">
              置信度 <span className="font-medium tabular-nums text-ink">{confidencePct}%</span>
            </span>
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

            <div>
              <div className="flex items-center justify-between text-[11px] text-ink-faint">
                <span>解析置信度</span>
                <span className="tabular-nums">{confidencePct}%</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface">
                <div
                  className={cn("h-full rounded-full", confidenceBarClass(parsed.confidence))}
                  style={{ width: `${confidencePct}%` }}
                />
              </div>
            </div>

            {parsed.missing.length > 0 ? (
              <div className="rounded-md border border-status-danger/20 bg-status-danger/5 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium text-status-danger">
                    缺失项 · {parsed.missing.length} 项
                  </span>
                  <span className="text-[11px] text-status-danger/80">立项前需补充</span>
                </div>
                <ul className="mt-1.5 space-y-1">
                  {parsed.missing.map((item) => (
                    <li key={item} className="flex items-center gap-1.5 text-[12px] text-status-danger">
                      <span className="h-1 w-1 rounded-full bg-status-danger" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="rounded-md border border-status-ok/20 bg-status-ok/5 px-3 py-2 text-[12px] text-status-ok">
                关键字段已识别完整，可直接立项并询价
              </div>
            )}

            <div className="overflow-hidden rounded-md border border-line">
              <div className="flex h-8 items-center justify-between bg-surface/70 px-3 text-[11px] text-ink-muted">
                <span>字段</span>
                <span>解析值与原文对照</span>
              </div>
              <div className="divide-y divide-line">
                {PARSE_FIELD_LABELS.map((field) => {
                  const value = parsed.fields[field.key];
                  const displayValue = parsedFieldValue(field.key, value);
                  const missing = parsed.missing.includes(field.label);
                  const excerpt = parsed.fieldSources?.[field.key];

                  return (
                    <div key={field.key} className="px-3 py-2">
                      <div className="flex items-start gap-2">
                        <span className="w-[68px] shrink-0 text-[12px] leading-5 text-ink-muted">
                          {field.label}
                        </span>
                        <span
                          className={cn(
                            "min-w-0 flex-1 text-[13px] leading-5",
                            missing
                              ? "text-status-danger"
                              : displayValue
                                ? "text-ink"
                                : "text-ink-faint",
                          )}
                        >
                          {missing ? "缺失，需人工补充" : (displayValue ?? "—")}
                        </span>
                      </div>
                      {excerpt ? (
                        <p
                          className="mt-0.5 truncate pl-[76px] text-[11px] leading-4 text-ink-faint"
                          title={excerpt}
                        >
                          {excerpt}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-line pt-3">
              <span className="text-[11px] leading-4 text-ink-faint">
                {formatDateTime(notice.parsedAt)} · {notice.parseModel}
              </span>
              <Tooltip content="正式版支持">
                <button
                  type="button"
                  disabled
                  className="h-8 cursor-not-allowed rounded-md border border-line px-3 text-[12px] text-ink-faint"
                >
                  确认字段
                </button>
              </Tooltip>
            </div>
          </div>
        </section>
      </div>

      <section className="card mt-4 overflow-hidden">
        <div className="flex h-12 items-center justify-between border-b border-line px-4">
          <h2 className="text-[14px] font-semibold text-ink">公告原文（节选）</h2>
          <span className="text-[11px] text-ink-faint">用于字段抽检 · 不是完整文件</span>
        </div>
        <pre className="max-h-[320px] overflow-auto whitespace-pre-wrap px-5 py-4 text-[12px] leading-6 text-ink-muted">
          {notice.rawText}
        </pre>
      </section>
    </>
  );
}
