/**
 * 文档预览：
 * - PDF/图片直接跳转到 /files；
 * - DOCX 用 mammoth 转 HTML；
 * - XLSX/XLS 用 xlsx 转 HTML 表格；
 * - TXT/CSV 以等宽文本展示。
 *
 * 只读取共享存储，不写入；路径经过 normalizeStorageKey 校验。
 */
import path from "node:path";

import mammoth from "mammoth";
import WordExtractor from "word-extractor";
import * as XLSX from "xlsx";

import { getSessionUser } from "@/lib/auth-session";
import {
  contentTypeFor,
  keyFromSegments,
  readStorageFile,
} from "@/lib/storage";

export const runtime = "nodejs";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function htmlResponse(
  title: string,
  body: string,
  downloadHref: string,
): Response {
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; background: #f5f6f8; color: #111827; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  .toolbar { position: sticky; top: 0; z-index: 10; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 18px; background: #fff; border-bottom: 1px solid #e5e7eb; }
  .toolbar strong { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .toolbar a { flex-shrink: 0; font-size: 13px; color: #2563eb; text-decoration: none; }
  .page { max-width: 980px; margin: 24px auto 60px; padding: 36px 44px; background: #fff; box-shadow: 0 1px 3px rgba(15,23,42,.08); }
  .page img { max-width: 100%; height: auto; }
  .page table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px; }
  .page th, .page td { border: 1px solid #d1d5db; padding: 6px 8px; vertical-align: top; }
  .page th { background: #f3f4f6; }
  .page pre { white-space: pre-wrap; word-break: break-word; font: 13px/1.7 ui-monospace, SFMono-Regular, Menlo, monospace; }
  .sheet-title { margin: 24px 0 8px; font-size: 16px; }
  .empty { color: #6b7280; }
</style>
</head>
<body>
<div class="toolbar">
  <strong>${escapeHtml(title)}</strong>
  <a href="${escapeHtml(downloadHref)}" download>下载原文件</a>
</div>
<div class="page">${body}</div>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, max-age=0, must-revalidate",
    },
  });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const user = await getSessionUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { path: segments } = await context.params;
  const key = keyFromSegments(segments);
  if (!key) return new Response("Forbidden", { status: 403 });

  const extension = path.extname(key).toLowerCase();
  const name = key.split("/").pop() ?? "file";
  const fileHref = `/files/${segments.map(encodeURIComponent).join("/")}`;

  try {
    const data = await readStorageFile(key);

    // PDF / 图片直接返回文件流，避免经过 302 重定向：
    // 反向代理后 request.url 可能变成 http://127.0.0.1:3000，HTTPS 页面 iframe 跳转会被浏览器拦截；
    // 直接返回同源内联内容可兼容 HTTPS/HTTP 部署。
    if ([".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"].includes(extension)) {
      return new Response(new Uint8Array(data), {
        headers: {
          "Content-Type": contentTypeFor(name),
          "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
          "Content-Length": String(data.length),
          "Cache-Control": "private, max-age=0, must-revalidate",
        },
      });
    }

    if (extension === ".doc") {
      const document = await new WordExtractor().extract(data);
      const text = document.getBody().trim();
      return htmlResponse(
        name,
        text
          ? `<pre>${escapeHtml(text)}</pre>`
          : '<p class="empty">文档没有可展示的内容。</p>',
        fileHref,
      );
    }

    if (extension === ".docx") {
      const result = await mammoth.convertToHtml({ buffer: data });
      const body = result.value.trim()
        ? result.value
        : '<p class="empty">文档没有可展示的内容。</p>';
      return htmlResponse(name, body, fileHref);
    }

    if (extension === ".xlsx" || extension === ".xls") {
      const workbook = XLSX.read(data, { type: "buffer" });
      const sections = workbook.SheetNames.map((sheetName) => {
        const sheet = workbook.Sheets[sheetName];
        // 空工作表没有 !ref，sheet_to_html 会抛异常，导致整个预览被误判为文件已清理。
        if (!sheet || !sheet["!ref"]) return "";
        const html = XLSX.utils.sheet_to_html(sheet, {
          id: `sheet-${sheetName}`,
        });
        const start = html.indexOf("<table");
        const end = html.lastIndexOf("</table>");
        const table =
          start >= 0 && end > start
            ? html.slice(start, end + "</table>".length)
            : "";
        return table
          ? `<h2 class="sheet-title">${escapeHtml(sheetName)}</h2>${table}`
          : "";
      }).filter(Boolean);
      return htmlResponse(
        name,
        sections.length
          ? sections.join("\n")
          : '<p class="empty">工作簿没有可展示的数据。</p>',
        fileHref,
      );
    }

    if (extension === ".txt" || extension === ".csv") {
      return htmlResponse(
        name,
        `<pre>${escapeHtml(data.toString("utf8"))}</pre>`,
        fileHref,
      );
    }

    // 其他格式：给出下载入口，避免浏览器直接下载。
    return htmlResponse(
      name,
      `<p class="empty">该文件类型暂不支持在线预览。</p>` +
        `<p><a href="${escapeHtml(fileHref)}" download>下载原文件</a></p>`,
      fileHref,
    );
  } catch {
    return new Response(
      `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" /><title>文件预览失败或不存在</title></head>` +
        `<body style="margin:0;padding:48px 24px;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;color:#374151;text-align:center;background:#f5f6f8;">` +
        `<h1 style="font-size:18px;color:#111827;">文件预览失败或不存在</h1>` +
        `<p style="font-size:13px;">文件可能已清理，或该文件格式异常、暂不支持在线预览；请尝试下载原文件。</p>` +
        `</body></html>`,
      {
        status: 404,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      },
    );
  }
}
