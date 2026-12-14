/**
 * HTML → PDF 渲染：用 Playwright Chromium 打印 A4。
 *
 * - 浏览器实例在进程内复用，避免每次生成都冷启动；
 * - 服务器需要安装 Chromium 与中文字体（部署脚本会处理）；
 * - 仅用于服务端，不要在客户端组件里引用。
 */
import { existsSync } from "node:fs";
import type { Browser } from "playwright";

let browserPromise: Promise<Browser> | null = null;

/** 环境变量若指向不存在的目录，Playwright 会忽略本机已安装的浏览器。 */
function useInstalledBrowsers(): void {
  const configured = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (configured && !existsSync(configured)) {
    delete process.env.PLAYWRIGHT_BROWSERS_PATH;
  }
}

async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = (async () => {
      useInstalledBrowsers();
      const { chromium } = await import("playwright");
      return chromium.launch({
        args: ["--no-sandbox", "--disable-dev-shm-usage"],
      });
    })().catch((error) => {
      browserPromise = null;
      throw error;
    });
  }
  return browserPromise;
}

export async function htmlToPdf(html: string): Promise<Buffer> {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: "load" });
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });
    return Buffer.from(pdf);
  } finally {
    await page.close().catch(() => undefined);
  }
}
