import { chromium } from "@playwright/test";

import { writeStorageFile } from "../../lib/storage";
import type { DemoFile } from "../../lib/types";
import type { ExtractedItem } from "./extract";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildHtml(params: {
  title: string;
  externalId: string;
  purchaser: string | null;
  projectCode: string | null;
  items: ExtractedItem[];
  generatedAt: Date;
}): string {
  const rows = params.items
    .map(
      (item) => `<tr>
        <td>${item.lineNo}</td>
        <td>${escapeHtml(item.name)}</td>
        <td>${escapeHtml(item.spec || "—")}</td>
        <td>${escapeHtml(item.unit)}</td>
        <td class="num">${escapeHtml(item.qty)}</td>
        <td>${escapeHtml(item.remark || "—")}</td>
      </tr>`,
    )
    .join("");

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>标的明细 - ${escapeHtml(params.title)}</title>
<style>
  @page { size: A4; margin: 16mm; }
  body { margin: 0; color: #0f172a; font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif; font-size: 12px; }
  h1 { font-size: 18px; margin: 0 0 6px; }
  .meta { color: #475569; line-height: 1.8; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 7px; text-align: left; vertical-align: top; word-break: break-word; }
  th { background: #f1f5f9; font-weight: 600; }
  td.num { text-align: right; }
  .footer { margin-top: 18px; color: #64748b; font-size: 10px; line-height: 1.8; }
</style>
</head>
<body>
  <h1>标的明细</h1>
  <div class="meta">
    <div>项目名称：${escapeHtml(params.title)}</div>
    <div>项目编号：${escapeHtml(params.projectCode ?? params.externalId)}</div>
    <div>采购单位：${escapeHtml(params.purchaser ?? "—")}</div>
    <div>生成时间：${escapeHtml(params.generatedAt.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }))}</div>
  </div>
  <table>
    <colgroup>
      <col style="width:6%" />
      <col style="width:18%" />
      <col style="width:14%" />
      <col style="width:7%" />
      <col style="width:7%" />
      <col style="width:48%" />
    </colgroup>
    <thead>
      <tr><th>序号</th><th>标的名称</th><th>规格型号</th><th>单位</th><th>数量</th><th>技术标准 / 交货信息</th></tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="footer">
    本 PDF 由系统根据公告页面的「标的明细」自动生成，仅用于内部投标准备；
    原始公告以平台页面为准。
  </div>
</body>
</html>`;
}

export async function generateItemsPdf(params: {
  title: string;
  externalId: string;
  purchaser: string | null;
  projectCode: string | null;
  items: ExtractedItem[];
}): Promise<DemoFile> {
  if (params.items.length === 0) {
    throw new Error("没有标的明细，不能生成 PDF");
  }

  const safeId = params.externalId.replace(/[\\/:*?"<>|\s]+/g, "-");
  const filename = `${safeId}-标的明细.pdf`;
  const generatedAt = new Date();

  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    const page = await browser.newPage();
    await page.setContent(
      buildHtml({
        title: params.title,
        externalId: params.externalId,
        purchaser: params.purchaser,
        projectCode: params.projectCode,
        items: params.items,
        generatedAt,
      }),
      { waitUntil: "load" },
    );
    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "16mm", right: "16mm", bottom: "16mm", left: "16mm" },
    });
    const stored = await writeStorageFile(`crecgec/${filename}`, pdfBuffer, {
      contentType: "application/pdf",
      upsert: true,
    });
    return {
      name: filename,
      type: "TENDER",
      path: stored.url,
      size: stored.size,
    };
  } finally {
    await browser.close();
  }
}
