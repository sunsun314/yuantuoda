import Link from "next/link";

import { BidDocumentSpecPanel } from "@/components/bid-document-spec-panel";
import { buttonClass } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { formatDateTime } from "@/components/format";
import { Money } from "@/components/money";
import { PARSE_FIELD_LABELS } from "@/lib/notice-display";
import { SummaryGrid } from "@/components/summary-grid";
import { getNotice } from "@/lib/actions/notice";
import { toNoticeDetail } from "@/components/view-adapters";

function previewHref(filePath: string): string {
  return filePath.startsWith("/files/")
    ? `/preview/${filePath.slice("/files/".length)}`
    : filePath;
}

function fileSizeLabel(size: number): string {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

export default async function OpportunityOriginalPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getNotice({ id });
  const notice = result.ok ? toNoticeDetail(result.data) : null;

  if (!notice) {
    return (
      <section className="card">
        <EmptyState
          title="原始信息不存在"
          description="该商机对应的原始标讯记录已被移除。"
          action={
            <Link href={`/opportunities/${id}`} className={buttonClass({ variant: "secondary" })}>
              返回商机详情
            </Link>
          }
        />
      </section>
    );
  }

  const files = notice.files ?? [];
  const primaryFile = files.find((file) => file.type === "TENDER") ?? files[0];
  const previewSrc = primaryFile ? previewHref(primaryFile.path) : null;
  const requirements = notice.requirements ?? [];
  const parsedFields = notice.parsedJson?.fields ?? {};
  const fieldRows = PARSE_FIELD_LABELS.map((field) => ({
    label: field.label,
    value: parsedFields[field.key],
  })).filter((item) => item.value && String(item.value).trim());

  return (
    <>
      <section className="card mb-4 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-semibold text-ink">原始标讯信息</h2>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              立项前采集到的原始记录，仅用于回看，不影响当前商机流程。
            </p>
          </div>
          {notice.sourceUrl ? (
            <a
              href={notice.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className={buttonClass({ variant: "secondary", size: "sm" })}
            >
              打开原始页面 ↗
            </a>
          ) : null}
        </div>
      </section>

      <SummaryGrid
        className="mb-4"
        items={[
          { label: "标讯来源", value: notice.sourceLabel },
          { label: "业务编号", value: notice.externalId || "—" },
          { label: "项目编号", value: notice.projectCode || "—" },
          { label: "采购人", value: notice.purchaser || "—" },
          { label: "代理机构", value: notice.agency || "—" },
          { label: "预算金额", value: <Money value={notice.budgetAmount} /> },
          { label: "发布时间", value: formatDateTime(notice.publishAt) },
          { label: "报名截止", value: notice.signupDeadline ? formatDateTime(notice.signupDeadline) : "—" },
          { label: "投标截止", value: notice.bidDeadline ? formatDateTime(notice.bidDeadline) : "—" },
          { label: "开标时间", value: notice.openAt ? formatDateTime(notice.openAt) : "—" },
          { label: "项目地区", value: notice.region || "—" },
          { label: "采购品类", value: notice.category || "—" },
        ]}
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <section className="card self-start overflow-hidden">
          <div className="flex h-12 items-center justify-between gap-3 border-b border-line px-4">
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold text-ink">原始公告文件</h2>
              {primaryFile ? (
                <p className="truncate text-[11px] text-ink-muted">
                  {primaryFile.name} · {fileSizeLabel(primaryFile.size)}
                </p>
              ) : null}
            </div>
            {primaryFile ? (
              <a
                href={previewHref(primaryFile.path)}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 text-[12px] text-brand hover:underline"
              >
                新窗口预览
              </a>
            ) : null}
          </div>

          {primaryFile && previewSrc ? (
            <>
              <iframe
                src={previewSrc}
                title={`${notice.externalId} 原始公告文件`}
                className="h-[680px] w-full bg-surface"
              />
              <div className="border-t border-line px-4 py-3">
                <div className="text-[12px] font-medium text-ink">附件列表</div>
                <ul className="mt-2 space-y-1.5">
                  {files.map((file) => (
                    <li key={file.path} className="flex items-center justify-between gap-3 text-[12px]">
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
            </>
          ) : (
            <div className="h-[480px]">
              <EmptyState
                title="原始公告没有附件"
                description="这条标讯采集时没有可下载的公告文件。"
              />
            </div>
          )}
        </section>

        <section className="card self-start px-4 py-4">
          <h2 className="text-[14px] font-semibold text-ink">原始解析字段</h2>
          <p className="mt-1 text-[11px] leading-5 text-ink-faint">
            以下是立项前 AI / 规则解析出的字段。
          </p>
          {fieldRows.length > 0 ? (
            <dl className="mt-3 divide-y divide-line">
              {fieldRows.map((field) => (
                <div key={field.label} className="flex items-start justify-between gap-3 py-2">
                  <dt className="shrink-0 text-[12px] text-ink-muted">{field.label}</dt>
                  <dd className="min-w-0 text-right text-[12px] leading-5 text-ink">
                    {String(field.value)}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-3 text-[12px] text-ink-faint">暂无解析字段。</p>
          )}
        </section>
      </div>

      <BidDocumentSpecPanel opportunityId={id} />

      <section className="card mt-4 overflow-hidden">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-[14px] font-semibold text-ink">原始需求明细</h2>
        </div>
        {requirements.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead className="bg-surface text-ink-muted">
                <tr>
                  <th className="px-4 py-2">行号</th>
                  <th className="px-4 py-2">品名</th>
                  <th className="px-4 py-2">规格</th>
                  <th className="px-4 py-2">单位</th>
                  <th className="px-4 py-2 text-right">数量</th>
                  <th className="px-4 py-2">备注</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {requirements.map((line) => (
                  <tr key={line.lineNo}>
                    <td className="px-4 py-2 tabular-nums text-ink-muted">{line.lineNo}</td>
                    <td className="px-4 py-2 font-medium text-ink">{line.name}</td>
                    <td className="px-4 py-2 text-ink-muted">{line.spec || "—"}</td>
                    <td className="px-4 py-2 text-ink-muted">{line.unit || "—"}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-ink">{line.quantity}</td>
                    <td className="px-4 py-2 text-ink-muted">{line.remark || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-4 py-6 text-[12px] text-ink-faint">原始记录没有需求明细。</p>
        )}
      </section>

      {notice.rawText ? (
        <section className="card mt-4 px-4 py-4">
          <details>
            <summary className="cursor-pointer text-[13px] font-medium text-ink">
              查看原始公告正文
            </summary>
            <pre className="mt-3 max-h-[520px] overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface p-3 text-[12px] leading-6 text-ink-muted">
              {notice.rawText}
            </pre>
          </details>
        </section>
      ) : null}
    </>
  );
}
