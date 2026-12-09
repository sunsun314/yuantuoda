"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, buttonClass } from "@/components/button";
import { ComplianceList } from "@/components/compliance-list";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { readDemoUser } from "@/components/demo-user";
import { formatDateTime } from "@/components/format";
import { Money } from "@/components/money";
import { StatusTag } from "@/components/status-tag";
import {
  checkCompliance,
  fetchCost,
  fetchDocuments,
  generateQuoteDocument,
  submitBid,
} from "@/components/cost-data";
import { formatFileSize, type ComplianceItem, type CostSheet, type DemoFile } from "@/components/cost-types";
import { useToast } from "@/components/toast";
import { Tooltip } from "@/components/tooltip";
import { listCompanyOptions } from "@/lib/actions/company";
import { getOpportunity, transition } from "@/lib/actions/opportunity";
import type { CompanyOption } from "@/lib/types";

/** 阶段达到「已定价」后，成本卡必然已签署（用于 signedAt 缺失时兜底） */
const COST_SIGNED_STAGES = ["PRICED", "DOC_READY", "SUBMITTED", "WON", "LOST"];
const DOC_READY_STAGES = ["DOC_READY", "SUBMITTED", "WON", "LOST"];

interface OpportunityBrief {
  stage: string;
  projectCode: string | null;
  externalId: string | null;
  supplierName: string | null;
  quoteNo: string | null;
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

  const [files, setFiles] = useState<DemoFile[] | null>(null);
  const [compliance, setCompliance] = useState<ComplianceItem[]>([]);
  const [passed, setPassed] = useState(false);
  const [cost, setCost] = useState<CostSheet | null>(null);
  const [opportunity, setOpportunity] = useState<OpportunityBrief | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [marking, setMarking] = useState(false);
  const [lastGeneratedAt, setLastGeneratedAt] = useState<string | null>(null);
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);

    Promise.all([
      fetchDocuments({ opportunityId: id }),
      getOpportunity({ id }).catch(() => null),
      fetchCost({ opportunityId: id }).catch(() => null),
      listCompanyOptions({ actorId: readDemoUser()?.id }),
    ])
      .then(([documentsResult, opportunityResult, costResult, companyResult]) => {
        if (!alive) return;

        if (documentsResult.ok) {
          setFiles(documentsResult.data.files);
          setCompliance(documentsResult.data.compliance);
          setPassed(documentsResult.data.passed);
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

        if (opportunityResult && opportunityResult.ok) {
          const detail = opportunityResult.data;
          setOpportunity({
            stage: detail.stage,
            projectCode: detail.projectCode ?? null,
            externalId: detail.externalId ?? null,
            supplierName: detail.selectedQuote?.supplierName ?? null,
            quoteNo: detail.selectedQuote?.quoteNo ?? null,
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
  const selectedCompany = useMemo(
    () => companies.find((item) => item.id === selectedCompanyId) ?? null,
    [companies, selectedCompanyId],
  );
  const projectCode = opportunity?.projectCode ?? opportunity?.externalId ?? "—";
  const supplierName = opportunity?.supplierName ?? cost?.supplierName ?? "未选定供应商";
  const bidPrice = opportunity?.bidPrice ?? cost?.suggestedPrice ?? null;
  const quoteNo = opportunity?.quoteNo ?? "—";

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
      });
      if (result.ok) {
        setLastGeneratedAt(result.data.generatedAt || new Date().toISOString());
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
  }, [id, reload, router, selectedCompanyId, show]);

  const handleCompliance = useCallback(async () => {
    setChecking(true);
    try {
      const result = await checkCompliance({ opportunityId: id });
      if (result.ok) {
        setCompliance(result.data.items);
        setPassed(result.data.passed);
        if (result.data.passed) {
          show(`合规自检通过，共 ${result.data.items.length} 项`);
        } else {
          const failed = result.data.items.filter((item) => !item.pass).length;
          show(`合规自检未通过：还有 ${failed} 项需要处理`, "error");
        }
      } else {
        show(result.error, "error");
      }
    } catch {
      show("合规自检失败，请稍后重试", "error");
    } finally {
      setChecking(false);
    }
  }, [id, show]);

  const handleMarkReady = useCallback(async () => {
    setMarking(true);
    try {
      const result = await transition({ opportunityId: id, to: "DOC_READY" });
      if (result.ok) {
        setOpportunity((current) =>
          current ? { ...current, stage: result.data.stage } : current,
        );
        show("报价文件已就绪，阶段推进为「文件就绪」");
        router.refresh();
      } else {
        show(result.error, "error");
      }
    } catch {
      show("标记文件就绪失败，请稍后重试", "error");
    } finally {
      setMarking(false);
    }
  }, [id, router, show]);

  const handleSubmitBid = useCallback(async () => {
    const user = readDemoUser();
    if (!window.confirm("确认完成投标？完成后项目将进入AI成交反馈，且不能再修改文件。")) {
      return;
    }
    setSubmitting(true);
    try {
      const result = await submitBid({ opportunityId: id, actorId: user?.id });
      if (result.ok) {
        setOpportunity((current) =>
          current ? { ...current, stage: result.data.stage } : current,
        );
        show("已完成投标，项目已进入AI成交反馈");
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
  }, [id, reload, router, show]);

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
            报价文件按模板生成，文件名与生成时间会记录在下方列表；全部合规项通过且阶段为「已定价」后，
            可标记文件就绪并进入投标。报价单号 <span className="tabular-nums text-ink">{quoteNo}</span>。
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={reload} disabled={generating || marking}>
            刷新
          </Button>
          <Link
            href={`/opportunities/${id}/cost`}
            className={buttonClass({ variant: "secondary", size: "sm" })}
          >
            成本卡
          </Link>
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
          <span className="text-ink-muted">成本卡尚未签署，生成报价文件前请先完成成本卡：</span>
          <Link href={`/opportunities/${id}/cost`} className="link">
            去成本卡定价并签署
          </Link>
          <span className="text-ink-faint">。</span>
        </div>
      ) : null}

<section className="card mb-4 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-ink">投标公司</h2>
            <p className="mt-1 max-w-2xl text-[12px] leading-5 text-ink-muted">
              报价文件将使用所选公司的全称、信用代码、法定代表人、联系方式、地址与公章生成 PDF。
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
            还没有可用的公司信息，请联系管理员在「管理智能仓 → 公司资质」中维护公司并上传公章。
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
                  disabled={generating || marking || !selectedCompanyId}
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
              {hasFiles ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleCompliance}
                  disabled={checking || generating}
                >
                  {checking ? "自检中…" : "运行合规自检"}
                </Button>
              ) : (
                <Tooltip content="先生成报价文件，再运行合规自检">
                  <Button size="sm" variant="secondary" disabled>
                    运行合规自检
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
                    ? "点击「生成报价文件」，系统会按模板填充供应商、报价与成本数据，生成后可在新窗口打开。"
                    : "报价文件依赖签署后的成本卡。完成定价与签署后回到本页，即可一键生成。"
                }
                action={
                  costSigned ? (
                    <Button onClick={handleGenerate} disabled={generating}>
                      {generating ? "生成中…" : "生成报价文件"}
                    </Button>
                  ) : (
                    <Link href={`/opportunities/${id}/cost`} className={buttonClass()}>
                      去完成成本卡
                    </Link>
                  )
                }
              />
            }
          />

          <p className="mt-3 text-[12px] leading-5 text-ink-muted">
            文件保存在团队共享存储 <span className="tabular-nums text-ink">storage/</span>，
            点击文件名或「预览」可在线查看；Word/Excel 会转换为网页预览，PDF 直接打开；「下载」保存原文件。
          </p>

        </section>

        {/* 合规自检 */}
        <aside className="space-y-4">
          <section className="card px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-ink">合规自检</h2>
              {compliance.length > 0 ? (
                <span
                  className={`inline-flex h-6 items-center gap-1 rounded-md px-2 text-[12px] font-medium leading-none ${
                    passed ? "bg-status-ok/10 text-status-ok" : "bg-status-danger/10 text-status-danger"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${passed ? "bg-status-ok" : "bg-status-danger"}`}
                  />
                  {passed
                    ? `${compliance.length} 项全部通过`
                    : `${compliance.filter((item) => !item.pass).length} 项未通过`}
                </span>
              ) : (
                <span className="inline-flex h-6 items-center gap-1 rounded-md bg-surface px-2 text-[12px] font-medium leading-none text-ink-muted">
                  尚未自检
                </span>
              )}
            </div>

            <ComplianceList
              className="mt-3"
              items={compliance}
              empty={
                hasFiles
                  ? "点击「运行合规自检」，检查签章、报价一致性、资质有效期等 6 项内容。"
                  : "生成报价文件后可运行合规自检。"
              }
            />

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
              {hasFiles ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleCompliance}
                  disabled={checking || generating}
                >
                  {checking ? "自检中…" : "运行合规自检"}
                </Button>
              ) : (
                <Tooltip content="先生成报价文件，再运行合规自检">
                  <Button variant="secondary" size="sm" disabled>
                    运行合规自检
                  </Button>
                </Tooltip>
              )}

              {documentReady ? (
                <span className="text-[12px] text-status-ok">文件已就绪，可进入投标。</span>
              ) : stage === "PRICED" ? (
                passed && hasFiles ? (
                  <Button size="sm" onClick={handleMarkReady} disabled={marking || checking}>
                    {marking ? "标记中…" : "标记文件就绪"}
                  </Button>
                ) : (
                  <Tooltip content="需先通过全部合规自检">
                    <Button size="sm" disabled>
                      标记文件就绪
                    </Button>
                  </Tooltip>
                )
              ) : (
                <Tooltip content="成本卡签署并推进到「已定价」后才可标记文件就绪">
                  <Button size="sm" disabled>
                    标记文件就绪
                  </Button>
                </Tooltip>
              )}
            </div>
          </section>

          <section className="card px-5 py-4">
            <h2 className="text-[14px] font-semibold text-ink">下一步</h2>
            <p className="mt-1.5 text-[12px] leading-5 text-ink-muted">
              文件就绪后，演示流程进入投标登记；如需修改报价，回到比价表重新选定后，成本卡与报价文件需要重新生成。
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
      {documentReady ? (
        <section className="card mt-4 flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-ink">投标递交</h2>
            <p className="mt-1 text-[12px] leading-5 text-ink-muted">
              报价文件已就绪、合规自检全部通过后，在这里完成投标。
              完成后项目进入「AI成交反馈」，AI执行列表不再显示。
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {stage === "SUBMITTED" ? (
              <>
                <span className="inline-flex h-8 items-center gap-1.5 rounded-md bg-status-ok/10 px-3 text-[12px] font-medium text-status-ok">
                  <span className="h-1.5 w-1.5 rounded-full bg-status-ok" />
                  已完成投标
                </span>
                <Link href="/history" className={buttonClass({ variant: "secondary", size: "sm" })}>
                  AI成交反馈
                </Link>
              </>
            ) : (
              <Tooltip content={passed ? "确认后进入AI成交反馈" : "还有合规项未通过"}>
                <Button onClick={handleSubmitBid} disabled={!passed || submitting}>
                  {submitting ? "提交中…" : "完成投标"}
                </Button>
              </Tooltip>
            )}
          </div>
        </section>
      ) : null}
    </>
  );
}
