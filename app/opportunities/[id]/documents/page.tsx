"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, buttonClass } from "@/components/button";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { canViewCostModule, readDemoUser } from "@/components/demo-user";
import { useDemoUser } from "@/components/use-demo-user";
import { formatDateTime } from "@/components/format";
import { Money } from "@/components/money";
import { StatusTag } from "@/components/status-tag";
import {
  fetchCost,
  fetchDocuments,
  generateQuoteDocument,
  submitBid,
} from "@/components/cost-data";
import { formatFileSize, type CostSheet, type DemoFile } from "@/components/cost-types";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";
import { listCompanyOptions } from "@/lib/actions/company";
import { listQuoteTemplates } from "@/lib/actions/quote-template";
import { getOpportunity, transition } from "@/lib/actions/opportunity";
import type { CompanyOption, QuoteTemplateItem } from "@/lib/types";

/** 阶段达到「已定价」后，成本卡必然已签署（用于 signedAt 缺失时兜底） */
const COST_SIGNED_STAGES = ["PRICED", "DOC_READY", "SUBMITTED", "WON", "LOST"];
const DOC_READY_STAGES = ["DOC_READY", "SUBMITTED", "WON", "LOST"];

interface OpportunityBrief {
  stage: string;
  projectCode: string | null;
  externalId: string | null;
  supplierName: string | null;
  bidPrice: number | null;
}

function previewHref(filePath: string): string {
  return filePath.startsWith("/files/")
    ? `/preview/${filePath.slice("/files/".length)}`
    : filePath;
}

const FILE_TYPE_LABEL: Record<string, string> = {
  TENDER: "招标文件",
  QUOTE: "报价文件",
  TEMPLATE: "模板",
  OTHER: "附件",
};

function FileIcon() {
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M7 3.8h7.2L19 8.6v11.6H7a1.6 1.6 0 0 1-1.6-1.6V5.4A1.6 1.6 0 0 1 7 3.8Z"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path d="M14 4v4.6h4.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function SkeletonBlock() {
  return (
    <div className="space-y-3">
      <div className="h-4 w-28 animate-pulse rounded bg-line" />
      <div className="h-10 animate-pulse rounded-md bg-line/80" />
      <div className="h-10 animate-pulse rounded-md bg-line/80" />
      <div className="h-10 animate-pulse rounded-md bg-line/60" />
    </div>
  );
}

export default function DocumentsPage() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params?.id) ? params.id[0] : (params?.id ?? "");
  const router = useRouter();
  const { show } = useToast();
  const demoUser = useDemoUser();
  const showCost = canViewCostModule(demoUser?.role);

  const [files, setFiles] = useState<DemoFile[] | null>(null);
  const [cost, setCost] = useState<CostSheet | null>(null);
  const [opportunity, setOpportunity] = useState<OpportunityBrief | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitStep, setSubmitStep] = useState(0);
  const [lastGeneratedAt, setLastGeneratedAt] = useState<string | null>(null);
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState("");
  const [templates, setTemplates] = useState<QuoteTemplateItem[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);

    Promise.all([
      fetchDocuments({ opportunityId: id }),
      getOpportunity({ id }).catch(() => null),
      fetchCost({ opportunityId: id }).catch(() => null),
      listCompanyOptions({ actorId: readDemoUser()?.id }),
      listQuoteTemplates({ actorId: readDemoUser()?.id }).catch(() => null),
    ])
      .then(([documentsResult, opportunityResult, costResult, companyResult, templateResult]) => {
        if (!alive) return;

        if (documentsResult.ok) {
          setFiles(documentsResult.data.files);
        } else {
          setFiles(null);
          setError(documentsResult.error);
        }

        if (companyResult.ok) {
          setCompanies(companyResult.data);
          setSelectedCompanyId((current) => {
            if (current) return current;
            const saved = documentsResult.ok ? documentsResult.data.documentCompanyId : null;
            const exists = companyResult.data.some((item) => item.id === saved);
            return exists && saved ? saved : companyResult.data[0]?.id ?? "";
          });
        } else {
          setCompanies([]);
        }

        if (templateResult && templateResult.ok) {
          setTemplates(templateResult.data);
          setSelectedTemplateId((current) =>
            templateResult.data.some((item) => item.id === current) ? current : "",
          );
        } else {
          setTemplates([]);
        }

        if (opportunityResult && opportunityResult.ok) {
          const detail = opportunityResult.data;
          setOpportunity({
            stage: detail.stage,
            projectCode: detail.projectCode ?? null,
            externalId: detail.externalId ?? null,
            supplierName: detail.selectedQuote?.supplierName ?? null,
            bidPrice: detail.bidPrice ?? null,
          });
        }

        if (costResult && costResult.ok) {
          setCost(costResult.data);
        }
      })
      .catch(() => {
        if (alive) {
          setFiles(null);
          setError("报价文件加载失败，请稍后重试");
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [id, reloadToken]);

  const reload = useCallback(() => setReloadToken((token) => token + 1), []);

  const stage = opportunity?.stage ?? (cost?.signedAt ? "PRICED" : "SUPPLIER_SELECTED");
  const costSigned = Boolean(cost?.signedAt) || COST_SIGNED_STAGES.includes(stage);
  const documentReady = DOC_READY_STAGES.includes(stage);
  const quoteRows = useMemo(
    () => (files ?? []).filter((file) => file.type === "QUOTE" || file.type === "OTHER"),
    [files],
  );
  const hasFiles = quoteRows.length > 0;
  useEffect(() => {
    setSubmitStep(0);
  }, [id, loading, quoteRows.length]);
  const selectedCompany = useMemo(
    () => companies.find((item) => item.id === selectedCompanyId) ?? null,
    [companies, selectedCompanyId],
  );
  const selectedTemplate = useMemo(
    () => templates.find((item) => item.id === selectedTemplateId) ?? null,
    [selectedTemplateId, templates],
  );
  const projectCode = opportunity?.projectCode ?? "—";
  const supplierName = opportunity?.supplierName ?? cost?.supplierName ?? "未选定供应商";
  const bidPrice = opportunity?.bidPrice ?? cost?.suggestedPrice ?? null;

  const handleGenerate = useCallback(async () => {
    if (!selectedCompanyId) {
      show("请先选择用于报价的投标公司", "error");
      return;
    }
    setGenerating(true);
    try {
      const result = await generateQuoteDocument({
        opportunityId: id,
        companyId: selectedCompanyId,
        templateId: selectedTemplateId || null,
      });
      if (result.ok) {
        setLastGeneratedAt(result.data.generatedAt || new Date().toISOString());
        setSubmitStep(0);
        show(`报价文件已生成：${result.data.fileName}`);
        reload();
        router.refresh();
      } else {
        show(result.error, "error");
      }
    } catch {
      show("报价文件生成失败，请稍后重试", "error");
    } finally {
      setGenerating(false);
    }
  }, [id, reload, router, selectedCompanyId, selectedTemplateId, show]);

  const handleSubmitBid = useCallback(async () => {
    const user = readDemoUser();
    if (submitStep < 2) {
      show("请先依次确认「投标文件是否正确」和「系统是否已经上传」", "error");
      return;
    }
    setSubmitting(true);
    try {
      const result = await submitBid({
        opportunityId: id,
        actorId: user?.id,
        confirmations: {
          fileCorrect: true,
          systemUploaded: true,
          bidCompleted: true,
        },
      });
      if (result.ok) {
        setOpportunity((current) =>
          current ? { ...current, stage: result.data.stage } : current,
        );
        show("已完成投标，项目已进入AI成交反馈");
        setSubmitStep(0);
        reload();
        router.refresh();
      } else {
        show(result.error, "error");
      }
    } catch {
      show("完成投标失败，请稍后重试", "error");
    } finally {
      setSubmitting(false);
    }
  }, [id, reload, router, show, submitStep]);

  const columns: DataTableColumn<DemoFile>[] = [
    {
      key: "name",
      header: "文件名",
      width: "min-w-[240px]",
      render: (file) => (
        <div className="flex items-center gap-2 py-1.5">
          <FileIcon />
          <div className="min-w-0">
            <a
              href={previewHref(file.path)}
              target="_blank"
              rel="noopener noreferrer"
              className="block truncate text-[13px] font-medium text-brand hover:underline"
              title={file.name}
            >
              {file.name}
            </a>
            <span className="text-[11px] text-ink-faint">{FILE_TYPE_LABEL[file.type] ?? "附件"}</span>
          </div>
        </div>
      ),
    },
    {
      key: "size",
      header: "大小",
      width: "w-24",
      render: (file) => (
        <span className="text-[12px] tabular-nums text-ink-muted">{formatFileSize(file.size)}</span>
      ),
    },
    {
      key: "generatedAt",
      header: "生成时间",
      width: "min-w-[130px]",
      render: (file) => (
        <span className="text-[12px] tabular-nums text-ink-muted">
          {formatDateTime(file.generatedAt ?? lastGeneratedAt)}
        </span>
      ),
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      width: "w-24",
      render: (file) => (
        <div className="flex items-center justify-end gap-1.5">
          <a
            href={previewHref(file.path)}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClass({ variant: "secondary", size: "sm" })}
          >
            预览
          </a>
          <a
            href={file.path}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClass({ variant: "ghost", size: "sm" })}
          >
            下载
          </a>
        </div>
      ),
    },
  ];

  // ------------------------------------------------------------
  // 三态
  // ------------------------------------------------------------

  if (loading) {
    return (
            <div className="grid grid-cols-3 gap-4">
        <section className="card col-span-2 px-5 py-4">
          <SkeletonBlock />
        </section>
        <aside className="card px-5 py-4">
          <SkeletonBlock />
        </aside>
      </div>
    );
  }

  if (error) {
    return (
      <div className="card">
        <ErrorState
          title="报价文件加载失败"
          description={error}
          action={
            <>
              <Button variant="secondary" onClick={reload}>
                重试
              </Button>
              <Link href={`/opportunities/${id}`} className={buttonClass({ variant: "ghost" })}>
                返回商机详情
              </Link>
            </>
          }
        />
      </div>
    );
  }

  return (
    <>
      {/* 顶部摘要 */}
      <section className="card mb-4 flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <StatusTag kind="stage" value={stage} />
            <span className="text-[13px] text-ink">
              <span className="text-ink-muted">项目编号</span>{" "}
              <span className="font-medium tabular-nums">{projectCode}</span>
            </span>
            <span className="text-ink-faint">·</span>
            <span className="text-[13px] text-ink">
              <span className="text-ink-muted">选中供应商</span>{" "}
              <span className="font-medium">{supplierName}</span>
            </span>
            <span className="text-ink-faint">·</span>
            <span className="text-[13px] text-ink">
              <span className="text-ink-muted">投标价</span>{" "}
              <Money value={bidPrice} className="font-medium" />
            </span>
          </div>
          <p className="mt-1.5 max-w-3xl text-[12px] leading-5 text-ink-muted">
            报价文件按招标 Word 原件或所选固定模板生成 DOCX，文件名会记录在下方列表；生成后即可进入投标。
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={reload} disabled={generating}>
            刷新
          </Button>
          {showCost ? (
            <Link
              href={`/opportunities/${id}/cost`}
              className={buttonClass({ variant: "secondary", size: "sm" })}
            >
              成本卡
            </Link>
          ) : null}
          {documentReady ? (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-md bg-status-ok/10 px-3 text-[12px] font-medium text-status-ok">
              <span className="h-1.5 w-1.5 rounded-full bg-status-ok" />
              文件已就绪
            </span>
          ) : null}
        </div>
      </section>

      {!costSigned ? (
        <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-status-warn/30 bg-status-warn/5 px-4 py-2.5 text-[13px] leading-5 text-ink">
          <span className="font-medium text-status-warn">提示</span>
          <span className="text-ink-muted">
            {showCost
              ? "成本卡尚未签署，生成报价文件前请先完成成本卡："
              : "成本卡尚未签署，请等待投标负责人完成核价。"}
          </span>
          {showCost ? (
            <Link href={`/opportunities/${id}/cost`} className="link">
              去成本卡定价并签署
            </Link>
          ) : null}
          <span className="text-ink-faint">。</span>
        </div>
      ) : null}

<section className="card mb-4 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-ink">投标公司</h2>
            <p className="mt-1 max-w-2xl text-[12px] leading-5 text-ink-muted">
              报价文件将使用所选公司的全称、信用代码、法定代表人、联系方式、地址与公章，按招标 Word 原件生成 DOCX。
            </p>
          </div>
          <div className="w-[300px] max-w-full">
            <select
              aria-label="使用公司"
              className="select w-full"
              value={selectedCompanyId}
              onChange={(event) => setSelectedCompanyId(event.target.value)}
              disabled={companies.length === 0}
            >
              {companies.length === 0 ? <option value="">暂无可用公司</option> : null}
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {companies.length === 0 ? (
          <p className="mt-3 rounded-md border border-status-warn/30 bg-status-warn/5 px-3 py-2 text-[12px] text-status-warn">
            还没有可用的公司信息，请联系管理员在「管理智能仓 → 公司资质管理」中维护公司并上传公章。
          </p>
        ) : selectedCompany ? (
          <div className="mt-3 flex flex-wrap items-center gap-4 rounded-md border border-line bg-surface/50 px-3 py-2.5">
            {selectedCompany.sealUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={selectedCompany.sealUrl}
                alt={`${selectedCompany.name}公章`}
                className="h-16 w-16 shrink-0 rounded border border-line bg-white object-contain"
              />
            ) : (
              <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded border border-dashed border-line text-[11px] text-ink-faint">
                无公章
              </span>
            )}
            <div className="min-w-0 flex-1 text-[12px] leading-5 text-ink-muted">
              <div className="truncate text-[13px] font-medium text-ink">
                {selectedCompany.name}
              </div>
              <div className="truncate">
                信用代码：{selectedCompany.creditCode ?? "—"}　法定代表人：
                {selectedCompany.legalPerson ?? "—"}
              </div>
              <div className="truncate">
                联系人：{selectedCompany.contactName ?? "—"}　电话：
                {selectedCompany.contactPhone ?? "—"}
              </div>
              <div className="truncate" title={selectedCompany.address ?? ""}>
                地址：{selectedCompany.address ?? "—"}
              </div>
            </div>
            {!selectedCompany.sealUrl ? (
              <span className="text-[12px] text-status-warn">该公司未上传公章，报价文件将不带盖章</span>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="card mb-4 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-ink">报价文件模板</h2>
            <p className="mt-1 max-w-2xl text-[12px] leading-5 text-ink-muted">
              默认按招标 Word 原件版式生成；也可以选择管理智能仓中维护的固定模板生成 DOCX。
            </p>
          </div>
          <div className="flex w-[340px] max-w-full flex-col gap-1.5">
            <select
              aria-label="报价文件模板"
              className="select w-full"
              value={selectedTemplateId}
              onChange={(event) => setSelectedTemplateId(event.target.value)}
            >
              <option value="">不使用固定模板（按招标原件生成）</option>
              {templates.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            {selectedTemplate ? (
              <span className="text-[11px] leading-4 text-ink-faint">
                使用模板：{selectedTemplate.fileName}
                {selectedTemplate.description ? ` · ${selectedTemplate.description}` : ""}
              </span>
            ) : (
              <span className="text-[11px] leading-4 text-ink-faint">
                {templates.length > 0
                  ? `当前有 ${templates.length} 个固定模板可选`
                  : "暂未维护固定模板，可在管理智能仓 → 报价文件模板中上传"}
              </span>
            )}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-3 gap-4">
        {/* 文件列表 */}
        <section className="col-span-2">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] font-semibold text-ink">报价文件</h2>
              <span className="rounded-full bg-surface px-2 text-[11px] leading-5 text-ink-muted">
                {quoteRows.length} 个
              </span>
            </div>
            <div className="flex items-center gap-2">
              {costSigned ? (
                <Button
                  size="sm"
                  onClick={handleGenerate}
                  disabled={generating || !selectedCompanyId}
                >
                  {generating ? "生成中…" : hasFiles ? "重新生成报价文件" : "生成报价文件"}
                </Button>
              ) : (
                <Tooltip content="先完成成本卡并签署，才能生成报价文件">
                  <Button size="sm" disabled>
                    生成报价文件
                  </Button>
                </Tooltip>
              )}
            </div>
          </div>

          <DataTable
            columns={columns}
            rows={quoteRows}
            rowKey={(file) => file.path}
            empty={
              <EmptyState
                title={costSigned ? "还没有生成报价文件" : "先完成成本卡，再生成报价文件"}
                description={
                  costSigned
                    ? "点击「生成报价文件」，系统按招标 Word 原件或所选固定模板填充公司、报价和成本，生成 DOCX。需要 PDF 时请下载后自行转换。"
                    : "报价文件依赖签署后的成本卡。完成定价与签署后回到本页，即可一键生成。"
                }
                action={
                  costSigned ? (
                    <Button onClick={handleGenerate} disabled={generating}>
                      {generating ? "生成中…" : "生成报价文件"}
                    </Button>
                  ) : (
                    showCost ? (
                    <Link href={`/opportunities/${id}/cost`} className={buttonClass()}>
                      去完成成本卡
                    </Link>
                    ) : (
                      <span className="text-[12px] text-ink-muted">等待投标负责人核价</span>
                    )
                  )
                }
              />
            }
          />

          <p className="mt-3 text-[12px] leading-5 text-ink-muted">
            文件保存在团队共享存储 <span className="tabular-nums text-ink">storage/</span>，
            生成结果为 DOCX。点击文件名或「预览」可在线查看，「下载」保存 Word 原件。需要 PDF 时请下载后自行转换。
          </p>

        </section>

        <aside className="space-y-4">
          <section className="card px-5 py-4">
            <h2 className="text-[14px] font-semibold text-ink">下一步</h2>
            <p className="mt-1.5 text-[12px] leading-5 text-ink-muted">
              投递阶段生成报价文件后，在这里完成投标，阶段进入「完成」。如需修改报价，回到比价表重新选定后，成本卡与报价文件需要重新生成。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link
                href={`/opportunities/${id}/quotes`}
                className={buttonClass({ variant: "secondary", size: "sm" })}
              >
                查看比价
              </Link>
              <Link href={`/opportunities/${id}`} className={buttonClass({ variant: "ghost", size: "sm" })}>
                返回商机详情
              </Link>
            </div>
          </section>
        </aside>
      </div>
      {hasFiles && (stage === "PRICED" || documentReady) ? (
        <section className="card mt-4 px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold text-ink">投标递交</h2>
              <p className="mt-1 text-[12px] leading-5 text-ink-muted">
                报价文件已生成。请依次确认以下三项，全部确认后才会完成投标并进入「AI成交反馈」。
              </p>
            </div>
            {stage === "SUBMITTED" ? (
              <div className="flex shrink-0 items-center gap-2">
                <span className="inline-flex h-8 items-center gap-1.5 rounded-md bg-status-ok/10 px-3 text-[12px] font-medium text-status-ok">
                  <span className="h-1.5 w-1.5 rounded-full bg-status-ok" />
                  已完成投标
                </span>
                <Link href="/history" className={buttonClass({ variant: "secondary", size: "sm" })}>
                  AI成交反馈
                </Link>
              </div>
            ) : null}
          </div>

          {stage !== "SUBMITTED" ? (
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Button
                variant={submitStep === 0 ? "primary" : "secondary"}
                disabled={submitting || submitStep > 0}
                onClick={() => setSubmitStep(1)}
                className={submitStep > 0 ? "border-status-ok/40 text-status-ok" : undefined}
              >
                {submitStep > 0 ? "✓ 投标文件是否正确" : "投标文件是否正确"}
              </Button>
              <Button
                variant={submitStep === 1 ? "primary" : "secondary"}
                disabled={submitting || submitStep < 1 || submitStep > 1}
                onClick={() => setSubmitStep(2)}
                className={submitStep > 1 ? "border-status-ok/40 text-status-ok" : undefined}
              >
                {submitStep > 1 ? "✓ 系统是否已经上传" : "系统是否已经上传"}
              </Button>
              <Button
                variant={submitStep >= 2 ? "primary" : "secondary"}
                disabled={submitting || submitStep < 2}
                onClick={() => void handleSubmitBid()}
                className={submitStep >= 2 ? "bg-status-ok hover:bg-status-ok/90" : undefined}
              >
                {submitting ? "提交中…" : "是否完成投标"}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
