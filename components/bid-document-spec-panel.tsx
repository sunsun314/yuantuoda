"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/button";
import { readDemoUser } from "@/components/demo-user";
import { formatDateTime } from "@/components/format";
import { useToast } from "@/components/toast";
import {
  extractBidDocumentSpec,
  getBidDocumentSpec,
} from "@/lib/actions/bid-document-spec";
import type {
  BidDocumentChapter,
  BidDocumentSpec,
} from "@/lib/bid-document-spec";

const CONTENT_TYPE_LABELS: Record<string, string> = {
  FORM: "表单",
  TABLE: "表格",
  TEXT: "正文",
  ATTACHMENT: "附件",
  OTHER: "其他",
};

function ChapterCard({ chapter }: { chapter: BidDocumentChapter }) {
  return (
    <div className="rounded-md border border-line px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-medium text-ink">{chapter.title}</span>
        <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-ink-muted">
          {CONTENT_TYPE_LABELS[chapter.contentType] ?? chapter.contentType}
        </span>
        {chapter.required ? (
          <span className="rounded bg-status-warn/10 px-1.5 py-0.5 text-[10px] text-status-warn">
            必填
          </span>
        ) : null}
        {chapter.partOfBid ? (
          <span className="rounded bg-status-ok/10 px-1.5 py-0.5 text-[10px] text-status-ok">
            写入报价文件
          </span>
        ) : (
          <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-ink-faint">
            仅项目参考
          </span>
        )}
      </div>
      {chapter.purpose ? (
        <p className="mt-1.5 text-[12px] leading-5 text-ink-muted">
          {chapter.purpose}
        </p>
      ) : null}

      {chapter.templateText ? (
        <details className="mt-2 rounded-md bg-surface/70 px-2.5 py-2">
          <summary className="cursor-pointer text-[11px] font-medium text-ink-muted">
            固定模板文字
          </summary>
          <pre className="mt-1.5 max-h-[260px] overflow-auto whitespace-pre-wrap break-words text-[11px] leading-5 text-ink-muted">
            {chapter.templateText}
          </pre>
        </details>
      ) : null}

      {chapter.tables.length > 0 ? (
        <div className="mt-2 space-y-2">
          {chapter.tables.map((table) => (
            <div key={`${chapter.title}-${table.title}`}>
              <div className="text-[11px] font-medium text-ink-muted">
                表格：{table.title}
              </div>
              <div className="mt-1 flex flex-wrap gap-1">
                {table.columns.map((column) => (
                  <span
                    key={column}
                    className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] text-brand"
                  >
                    {column}
                  </span>
                ))}
              </div>
              {table.headerText ? (
                <div className="mt-1.5 rounded bg-surface/70 px-2 py-1.5">
                  <div className="text-[10px] font-medium text-ink-faint">表格前固定文字</div>
                  <pre className="mt-0.5 max-h-[180px] overflow-auto whitespace-pre-wrap break-words text-[11px] leading-4 text-ink-muted">
                    {table.headerText}
                  </pre>
                </div>
              ) : null}
              {table.footerText ? (
                <div className="mt-1.5 rounded bg-surface/70 px-2 py-1.5">
                  <div className="text-[10px] font-medium text-ink-faint">表格后备注</div>
                  <pre className="mt-0.5 max-h-[180px] overflow-auto whitespace-pre-wrap break-words text-[11px] leading-4 text-ink-muted">
                    {table.footerText}
                  </pre>
                </div>
              ) : null}
              {table.notes ? (
                <p className="mt-1 text-[11px] leading-4 text-ink-faint">
                  备注：{table.notes}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {chapter.requiredAttachments.length > 0 ? (
        <p className="mt-2 text-[11px] leading-5 text-ink-muted">
          附件：{chapter.requiredAttachments.join("、")}
        </p>
      ) : null}
    </div>
  );
}

export function BidDocumentSpecPanel({
  opportunityId,
}: {
  opportunityId: string;
}) {
  const { show } = useToast();
  const [spec, setSpec] = useState<BidDocumentSpec | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    getBidDocumentSpec({ opportunityId })
      .then((result) => {
        if (!alive) return;
        if (result.ok) setSpec(result.data);
        else setError(result.error);
      })
      .catch(() => {
        if (alive) setError("招标文件格式加载失败");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [opportunityId]);

  const handleExtract = useCallback(async () => {
    setGenerating(true);
    setError(null);
    try {
      const user = readDemoUser();
      const result = await extractBidDocumentSpec({
        opportunityId,
        actorId: user?.id,
      });
      if (result.ok) {
        setSpec(result.data);
        show(
          `已解析 ${result.data.chapters.length} 个章节、${
            result.data.quoteTable?.columns.length ?? 0
          } 个报价表列`,
        );
      } else {
        setError(result.error);
        show(result.error, "error");
      }
    } catch {
      setError("招标文件格式解析失败，请稍后重试");
      show("招标文件格式解析失败，请稍后重试", "error");
    } finally {
      setGenerating(false);
    }
  }, [opportunityId, show]);

  if (loading) {
    return (
      <section className="card mt-4 px-4 py-4">
        <div className="h-4 w-48 animate-pulse rounded bg-line" />
        <div className="mt-3 h-24 animate-pulse rounded-md bg-surface" />
      </section>
    );
  }

  return (
    <section className="card mt-4 px-4 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold text-ink">招标文件格式</h2>
            {spec ? (
              <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
                AI 解析
              </span>
            ) : (
              <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-ink-faint">
                未解析
              </span>
            )}
          </div>
          <p className="mt-1 max-w-3xl text-[12px] leading-5 text-ink-muted">
            识别招标文件要求的章节、报价表列和必须附带的材料；只解析格式，不生成正文，也不计算金额。
          </p>
          {spec ? (
            <p className="mt-1 text-[11px] text-ink-faint">
              {spec.sourceFile ?? "招标文件"} · {spec.chapters.length} 个章节 ·
              报价表 {spec.quoteTable?.columns.length ?? 0} 列 ·{" "}
              {formatDateTime(spec.generatedAt)}
            </p>
          ) : null}
          {error ? (
            <p className="mt-1.5 text-[12px] text-status-danger">{error}</p>
          ) : null}
        </div>
        <Button onClick={handleExtract} disabled={generating} size="sm">
          {generating ? "解析中…" : spec ? "重新解析格式" : "解析招标文件格式"}
        </Button>
      </div>

      {spec ? (
        <div className="mt-4 space-y-4">
          {spec.quoteTable ? (
            <div className="rounded-md border border-brand/25 bg-brand-soft/30 px-3.5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] font-medium text-brand">报价表结构</span>
                <span className="text-[11px] text-ink-muted">
                  {spec.quoteTable.title}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {spec.quoteTable.columns.map((column) => (
                  <span
                    key={column}
                    className="rounded bg-white px-2 py-1 text-[11px] text-ink ring-1 ring-line"
                  >
                    {column}
                  </span>
                ))}
              </div>
              {spec.quoteTable.headerText ? (
                <div className="mt-2 rounded bg-white/80 px-2.5 py-2">
                  <div className="text-[10px] font-medium text-ink-faint">报价表前固定文字</div>
                  <pre className="mt-1 max-h-[220px] overflow-auto whitespace-pre-wrap break-words text-[11px] leading-5 text-ink-muted">
                    {spec.quoteTable.headerText}
                  </pre>
                </div>
              ) : null}
              {spec.quoteTable.footerText ? (
                <div className="mt-1.5 rounded bg-white/80 px-2.5 py-2">
                  <div className="text-[10px] font-medium text-ink-faint">报价表后备注</div>
                  <pre className="mt-1 max-h-[180px] overflow-auto whitespace-pre-wrap break-words text-[11px] leading-5 text-ink-muted">
                    {spec.quoteTable.footerText}
                  </pre>
                </div>
              ) : null}
              {spec.quoteTable.notes ? (
                <p className="mt-2 text-[11px] leading-5 text-ink-muted">
                  备注：{spec.quoteTable.notes}
                </p>
              ) : null}
            </div>
          ) : null}

          {spec.chapters.length > 0 ? (
            <div>
              <h3 className="text-[12px] font-medium text-ink">章节结构</h3>
              <div className="mt-2 space-y-2">
                {spec.chapters.map((chapter) => (
                  <ChapterCard key={chapter.title} chapter={chapter} />
                ))}
              </div>
            </div>
          ) : null}

          {spec.requiredAttachments.length > 0 ? (
            <div>
              <h3 className="text-[12px] font-medium text-ink">整套报价文件必交材料</h3>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {spec.requiredAttachments.map((item) => (
                  <span
                    key={item}
                    className="rounded bg-surface px-2 py-1 text-[11px] text-ink-muted"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {spec.submissionRequirements.length > 0 ? (
            <div>
              <h3 className="text-[12px] font-medium text-ink">提交要求</h3>
              <ul className="mt-2 space-y-1 text-[12px] leading-5 text-ink-muted">
                {spec.submissionRequirements.map((item) => (
                  <li key={item}>· {item}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="mt-3 rounded-md border border-dashed border-line bg-surface/50 px-4 py-6 text-center text-[12px] text-ink-muted">
          还没有解析结果。点击「解析招标文件格式」读取招标文件中的章节和表格要求。
        </div>
      )}
    </section>
  );
}
