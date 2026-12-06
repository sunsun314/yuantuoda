import { chromium } from "@playwright/test";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Render a local HTML file to A4 PDF with optional page-number footer.
 * Usage: node scripts/render-pdf.mjs <input.html> <output.pdf> [footer:0|1]
 */
const [htmlPath, pdfPath, footerFlag] = process.argv.slice(2);
if (!htmlPath || !pdfPath) {
  console.error("usage: node scripts/render-pdf.mjs <input.html> <output.pdf> [footer:0|1]");
  process.exit(1);
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(path.resolve(htmlPath)).href, { waitUntil: "load" });
  await page.pdf({
    path: pdfPath,
    format: "A4",
    printBackground: true,
    displayHeaderFooter: footerFlag === "1",
    headerTemplate: "<div></div>",
    footerTemplate:
      '<div style="width:100%;font-size:8px;color:#666;text-align:center;font-family:\'PingFang SC\',\'Hiragino Sans GB\',sans-serif;">第 <span class="pageNumber"></span> 页 / 共 <span class="totalPages"></span> 页</div>',
    margin: { top: "18mm", bottom: "18mm", left: "16mm", right: "16mm" },
  });
} finally {
  await browser.close();
}
