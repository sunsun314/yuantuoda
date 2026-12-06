import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, resolve, extname } from "node:path";
import { chromium } from "playwright";

const inputArg = process.argv[2];
const outputArg = process.argv[3];

const mdPath = inputArg
  ? resolve(process.cwd(), inputArg)
  : resolve(process.cwd(), "client-docs/01-系统全景.md");
const root = dirname(mdPath);
const htmlPath = resolve(root, ".system-overview.html");
const pdfPath = outputArg
  ? resolve(process.cwd(), outputArg)
  : resolve(root, "投标作业系统-系统全景.pdf");

const md = readFileSync(mdPath, "utf8");
const titleMatch = md.match(/^#\s+(.+)$/m);
const docTitle = titleMatch ? titleMatch[1].trim() : "投标作业系统";
// 标题较长时自动缩小字号，避免 A4 页面折行
const titleLength = [...docTitle].length;
const h1FontSize = titleLength > 22 ? 20 : titleLength > 18 ? 22 : 24;

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function inline(value) {
  let out = escapeHtml(value);
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  return out;
}

function imageTag(alt, src) {
  const abs = resolve(root, src);
  const ext = extname(abs).slice(1).toLowerCase();
  const mime = ext === "svg" ? "image/svg+xml" : `image/${ext || "png"}`;
  const base64 = readFileSync(abs).toString("base64");
  return `<figure><img src="data:${mime};base64,${base64}" alt="${escapeHtml(
    alt,
  )}"/></figure>`;
}

function renderTable(lines) {
  const rows = lines.map((line) =>
    line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim()),
  );
  const header = rows[0] ?? [];
  const body = rows
    .slice(1)
    .filter((row) => !row.every((cell) => /^:?-{2,}:?$/.test(cell)));

  return `<table><thead><tr>${header
    .map((cell) => `<th>${inline(cell)}</th>`)
    .join("")}</tr></thead><tbody>${body
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table>`;
}

function parseBlocks(lines) {
  const html = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (line.trim() === "---") {
      html.push("<hr/>");
      i += 1;
      continue;
    }

    if (line.trim().startsWith("```")) {
      const language = line.trim().slice(3).trim();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      html.push(
        `<pre${language ? ` data-lang="${escapeHtml(language)}"` : ""}><code>${escapeHtml(
          codeLines.join("\n"),
        )}</code></pre>`,
      );
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      html.push(
        `<h${level}>${inline(heading[2])}</h${level}>`,
      );
      i += 1;
      continue;
    }

    const image = line.match(/^!\[([^\]]*)\]\(([^)]+)\)\s*$/);
    if (image) {
      html.push(imageTag(image[1], image[2]));
      i += 1;
      continue;
    }

    if (line.trim().startsWith("|")) {
      const tableLines = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        tableLines.push(lines[i]);
        i += 1;
      }
      html.push(renderTable(tableLines));
      continue;
    }

    if (line.startsWith(">")) {
      const quoteLines = [];
      while (i < lines.length && lines[i].startsWith(">")) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      html.push(`<blockquote>${parseBlocks(quoteLines)}</blockquote>`);
      continue;
    }

    if (/^\s*-\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*-\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*-\s+/, ""));
        i += 1;
      }
      html.push(
        `<ul>${items.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`,
      );
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i += 1;
      }
      html.push(
        `<ol>${items.map((item) => `<li>${inline(item)}</li>`).join("")}</ol>`,
      );
      continue;
    }

    const paragraph = [];
    while (i < lines.length) {
      const current = lines[i];
      if (
        !current.trim() ||
        current.trim() === "---" ||
        /^(#{1,6})\s+/.test(current) ||
        current.trim().startsWith("|") ||
        current.startsWith(">") ||
        /^\s*-\s+/.test(current) ||
        /^\s*\d+\.\s+/.test(current) ||
        /^!\[/.test(current.trim())
      ) {
        break;
      }
      // Markdown 硬换行：行尾两个及以上空格
      paragraph.push({ text: current.trim(), hard: /\s{2,}$/.test(current) });
      i += 1;
    }
    const paraHtml = paragraph
      .map((item, index) => {
        const isLast = index === paragraph.length - 1;
        const sep = isLast ? "" : item.hard ? "<br/>" : " ";
        return inline(item.text) + sep;
      })
      .join("");
    html.push(`<p>${paraHtml}</p>`);
  }

  return html.join("\n");
}

const body = parseBlocks(md.split(/\r?\n/));

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<title>${docTitle}</title>
<style>
  @page { size: A4; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
    color: #0f172a;
    font-size: 10.5pt;
    line-height: 1.75;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  h1 {
    font-size: ${h1FontSize}pt;
    line-height: 1.3;
    margin: 0 0 12pt;
    padding-bottom: 10pt;
    border-bottom: 3pt solid #2563eb;
    color: #0f172a;
  }
  h2 {
    font-size: 16pt;
    line-height: 1.4;
    margin: 22pt 0 9pt;
    padding-left: 9pt;
    border-left: 4pt solid #2563eb;
    color: #1e3a8a;
    page-break-after: avoid;
  }
  h3 {
    font-size: 12.5pt;
    margin: 14pt 0 5pt;
    color: #0f172a;
    page-break-after: avoid;
  }
  p { margin: 5pt 0; text-align: justify; }
  ul, ol { margin: 5pt 0 5pt 18pt; padding: 0; }
  li { margin: 2.5pt 0; }
  strong { color: #0f172a; }
  code {
    font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
    font-size: 9pt;
    background: #f1f5f9;
    padding: 1pt 3pt;
    border-radius: 3pt;
  }
  pre {
    margin: 8pt 0;
    padding: 10pt 12pt;
    background: #f8fafc;
    border: 0.5pt solid #e2e8f0;
    border-radius: 6pt;
    font-family: "PingFang SC", "Microsoft YaHei", sans-serif;
    font-size: 8.8pt;
    line-height: 1.65;
    white-space: pre-wrap;
    word-break: break-word;
    page-break-inside: auto;
  }
  pre code {
    font-family: inherit;
    font-size: inherit;
    background: none;
    padding: 0;
    border-radius: 0;
  }
  blockquote {
    margin: 10pt 0;
    padding: 8pt 12pt;
    background: #f8fafc;
    border-left: 3pt solid #94a3b8;
    color: #475569;
    page-break-inside: avoid;
  }
  blockquote p { margin: 3pt 0; }
  blockquote ul, blockquote ol { margin-top: 3pt; margin-bottom: 3pt; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 10pt 0;
    font-size: 9pt;
    line-height: 1.55;
  }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th, td {
    border: 0.5pt solid #cbd5e1;
    padding: 5pt 6pt;
    vertical-align: top;
    text-align: left;
    word-break: break-word;
  }
  th {
    background: #f1f5f9;
    color: #334155;
    font-weight: 600;
  }
  figure {
    margin: 12pt 0;
    text-align: center;
    page-break-inside: avoid;
  }
  img {
    max-width: 100%;
    height: auto;
    display: block;
    margin: 0 auto;
  }
  hr {
    border: 0;
    border-top: 0.5pt solid #e2e8f0;
    margin: 16pt 0;
  }
  a { color: #2563eb; text-decoration: none; }
</style>
</head>
<body>
${body}
</body>
</html>`;

writeFileSync(htmlPath, html, "utf8");

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(`file://${htmlPath}`, { waitUntil: "load" });
  await page.pdf({
    path: pdfPath,
    format: "A4",
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: "<div></div>",
    footerTemplate: `<div style="width:100%; padding:0 16mm; font-family:'PingFang SC','Microsoft YaHei',sans-serif; font-size:8px; color:#94a3b8; display:flex; justify-content:space-between;">
      <span>${docTitle}</span>
      <span>第 <span class="pageNumber"></span> 页 / 共 <span class="totalPages"></span> 页</span>
    </div>`,
    margin: { top: "16mm", right: "16mm", bottom: "16mm", left: "16mm" },
  });
  console.log("PDF generated:", pdfPath);
} finally {
  await browser.close();
  if (process.env.KEEP_HTML !== "1") {
    try {
      unlinkSync(htmlPath);
    } catch {
      // ignore cleanup errors
    }
  }
}
