/**
 * 中铁鲁班（crecgec）自动登录与会话复用。
 *
 * 账号密码优先从 crawler_config（source = crecgec）读取；
 * 旧环境如果没有配置记录，兼容读取 CRECGEC_USERNAME / CRECGEC_PASSWORD。
 *
 * 验证码策略：
 * - 图片验证码交给 scripts/crawler/crecgec-captcha.py 识别，最多刷新 3 次；
 * - 识别程序不可用、3 次仍失败、滑块或短信验证时，转人工登录；
 * - manual=true 时先自动识别，失败后再等待人工完成。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import type { Browser, BrowserContext, Page } from "@playwright/test";

import { prisma } from "../../lib/db";

export const CRECGEC_STATE_PATH = path.join(
  process.cwd(),
  ".data",
  "crecgec-state.json",
);
export const CRECGEC_LOGIN_URL = "https://passport.crecgec.com/login";
export const CRECGEC_HOME_URL = "https://eproport.crecgec.com/#/home";
const DEBUG_DIR = path.join(process.cwd(), ".data", "crawler-debug");
const CAPTCHA_SCRIPT = path.join(
  process.cwd(),
  "scripts",
  "crawler",
  "crecgec-captcha.py",
);
const CAPTCHA_TEXT = /^[a-zA-Z0-9]{3,6}$/;
const CAPTCHA_ATTEMPTS = 3;
function pythonCandidates(): string[] {
  const names = [
    process.env.CRECGEC_PYTHON?.trim(),
    "python3",
    "python3.14",
    "python3.13",
    "python3.12",
    "python3.11",
    "python3.10",
    "python3.9",
  ].filter((command): command is string => Boolean(command));
  // 默认 python3 可能是 3.15，装不了 onnxruntime。本机若另有 3.9–3.14，也试这些路径。
  const extras = [
    "/usr/bin/python3",
    "/Library/Developer/CommandLineTools/usr/bin/python3.9",
    "/Library/Frameworks/Python.framework/Versions/3.14/bin/python3",
    "/Library/Frameworks/Python.framework/Versions/3.13/bin/python3",
    "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3",
  ].filter((command) => existsSync(command));
  return [...new Set([...names, ...extras])];
}

export interface CrecgecRuntimeConfig {
  account: string;
  password: string;
  baseUrl: string;
  enabled: boolean;
  intervalMinutes: number;
  maxItemsPerRun: number;
  lastRunAt: Date | null;
}

export class NeedsManualLoginError extends Error {
  readonly screenshotPath: string | null;

  constructor(message: string, screenshotPath: string | null = null) {
    super(message);
    this.name = "NeedsManualLoginError";
    this.screenshotPath = screenshotPath;
  }
}

/** 本机没有 python3 或 ddddocr 时抛出，调用方不再空转重试。 */
class CaptchaRecognizerUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaptchaRecognizerUnavailableError";
  }
}

export async function loadCrecgecConfig(): Promise<CrecgecRuntimeConfig> {
  const row = await prisma.crawlerConfig.findUnique({
    where: { source: "crecgec" },
    select: {
      account: true,
      password: true,
      baseUrl: true,
      enabled: true,
      intervalMinutes: true,
      maxItemsPerRun: true,
      lastRunAt: true,
    },
  });

  const account =
    row?.account?.trim() || process.env.CRECGEC_USERNAME?.trim() || "";
  const password = row?.password || process.env.CRECGEC_PASSWORD || "";

  if (!account || !password) {
    throw new NeedsManualLoginError(
      "请先在「爬虫管理 → 鲁班网」中填写账号和密码",
    );
  }

  return {
    account,
    password,
    baseUrl: row?.baseUrl || "https://eproport.crecgec.com/",
    enabled: row?.enabled ?? true,
    intervalMinutes: Math.max(30, row?.intervalMinutes ?? 30),
    maxItemsPerRun: Math.min(50, Math.max(1, row?.maxItemsPerRun ?? 3)),
    lastRunAt: row?.lastRunAt ?? null,
  };
}

function isLoginUrl(url: string): boolean {
  return url.includes("passport.crecgec.com") && url.includes("/login");
}

function looksBlocked(body: string): boolean {
  return /访问请求可能对网站造成安全威胁|请求已被阻断|安全威胁|Event ID/i.test(
    body,
  );
}

function decodeDataUrl(src: string | null): Buffer | null {
  if (!src) return null;
  const match = src.match(
    /^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/,
  );
  if (!match) return null;
  const buffer = Buffer.from(match[1].replace(/\s/g, ""), "base64");
  return buffer.length > 0 ? buffer : null;
}

function captchaRejected(text: string): boolean {
  return /验证码/.test(text) && /错误|不正确|失效|过期|有误|失败/.test(text);
}

function credentialError(text: string): boolean {
  return /用户名或密码|账号或密码|密码错误|用户不存在|账号不存在|账号已锁定|用户被锁定/.test(
    text,
  );
}

async function pageNotice(page: Page): Promise<string> {
  const body = await page.locator("body").innerText().catch(() => "");
  const toast = await page
    .locator(".el-message, .el-message__content")
    .allInnerTexts()
    .catch(() => [] as string[]);
  return `${body}\n${toast.join("\n")}`;
}

/** 滑块或短信验证不自动处理。 */
async function hasNonImageChallenge(page: Page): Promise<boolean> {
  const slider = page
    .locator(".slider-verify, .slide-verify, [class*='slide-verify']")
    .first();
  if (await slider.isVisible().catch(() => false)) return true;
  const sms = page.getByPlaceholder("请输入短信验证码");
  if (await sms.isVisible().catch(() => false)) return true;
  const body = await page.locator("body").innerText().catch(() => "");
  return /拖动滑块|滑块验证/.test(body);
}

async function waitForCaptchaImage(page: Page): Promise<boolean> {
  const img = page.locator("img.verificationCode").first();
  const visible = await img
    .waitFor({ state: "visible", timeout: 8_000 })
    .then(() => true)
    .catch(() => false);
  if (!visible) return false;

  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const src = (await img.getAttribute("src").catch(() => "")) ?? "";
    if (
      src.startsWith("data:image") ||
      src.startsWith("http") ||
      src.startsWith("blob:")
    ) {
      return true;
    }
    await page.waitForTimeout(300);
  }
  return true;
}

async function readCaptchaImage(page: Page): Promise<Buffer | null> {
  const img = page.locator("img.verificationCode").first();
  const src = await img.getAttribute("src").catch(() => null);
  const decoded = decodeDataUrl(src);
  if (decoded) return decoded;
  try {
    const bytes = await img.screenshot({ type: "png" });
    return bytes.length > 0 ? bytes : null;
  } catch {
    return null;
  }
}

async function refreshCaptcha(page: Page): Promise<boolean> {
  const img = page.locator("img.verificationCode").first();
  const previous = (await img.getAttribute("src").catch(() => "")) ?? "";
  await img.click().catch(() => undefined);
  try {
    await page.waitForFunction(
      (prev) => {
        const node = document.querySelector("img.verificationCode");
        const src = node?.getAttribute("src") ?? "";
        return src.length > 20 && src !== prev;
      },
      previous,
      { timeout: 8_000 },
    );
    return true;
  } catch {
    return false;
  }
}

function probePython(command: string): Promise<boolean | null> {
  return new Promise((resolve) => {
    const child = spawn(command, ["-c", "import ddddocr"], { stdio: "ignore" });
    let settled = false;
    const finish = (result: boolean | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(false);
    }, 60_000);
    child.on("error", () => finish(null));
    child.on("close", (code) => finish(code === 0));
  });
}

let resolvedPython: string | null = null;

/** 优先使用已经装好 ddddocr 的解释器。Python 3.15 目前没有 onnxruntime。 */
async function resolvePython(): Promise<string> {
  if (resolvedPython) return resolvedPython;
  const candidates = pythonCandidates();
  for (const command of candidates) {
    const available = await probePython(command);
    if (available) {
      resolvedPython = command;
      return command;
    }
  }
  resolvedPython = candidates[0] ?? "python3";
  return resolvedPython;
}

function recognizeCaptcha(image: Buffer, python: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(python, [CAPTCHA_SCRIPT], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        PYTHONWARNINGS: "ignore",
        PYTHONIOENCODING: "utf-8",
      },
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let settled = false;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, 120_000);

    const finish = (error: Error | null, text?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(text ?? "");
    };

    child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.stdin?.on("error", () => undefined);
    child.on("error", (error: NodeJS.ErrnoException) => {
      finish(
        new CaptchaRecognizerUnavailableError(
          error.code === "ENOENT"
            ? `未找到 ${python}，无法识别图片验证码。请安装 Python 3.9–3.14 后执行: python3 -m pip install ddddocr`
            : `验证码识别进程启动失败：${error.message}`,
        ),
      );
    });
    child.on("close", (code) => {
      const text = Buffer.concat(stdout).toString("utf8").trim();
      const message = Buffer.concat(stderr).toString("utf8").trim();
      if (code === 2) {
        finish(
          new CaptchaRecognizerUnavailableError(
            message ||
              "未安装 ddddocr。请使用 Python 3.9–3.14 执行: python3 -m pip install ddddocr",
          ),
        );
        return;
      }
      if (code !== 0 || !CAPTCHA_TEXT.test(text)) {
        finish(new Error(message || "验证码识别结果无效"));
        return;
      }
      finish(null, text);
    });
    try {
      child.stdin.end(image);
    } catch {
      // 进程未启动时写入会失败，由 error/close 回调处理。
    }
  });
}

type CaptchaSolveResult =
  | { status: "success" }
  | { status: "credentials" }
  | { status: "failed"; message: string };

async function submitWithCaptcha(
  page: Page,
  credentials: Pick<CrecgecRuntimeConfig, "account" | "password">,
): Promise<CaptchaSolveResult> {
  let unavailable: string | null = null;

  for (let attempt = 1; attempt <= CAPTCHA_ATTEMPTS; attempt += 1) {
    if (attempt > 1) {
      const refreshed = await refreshCaptcha(page);
      if (!refreshed) {
        console.log("[crawler:crecgec] 刷新验证码图片未成功，仍尝试识别当前图片");
      }
    }

    const image = await readCaptchaImage(page);
    if (!image) {
      console.log(`[crawler:crecgec] 第 ${attempt} 次未读到验证码图片`);
      continue;
    }

    let code: string;
    try {
      code = await recognizeCaptcha(image, await resolvePython());
    } catch (error) {
      if (error instanceof CaptchaRecognizerUnavailableError) {
        unavailable = error.message;
        console.error(`[crawler:crecgec] ${error.message}`);
        break;
      }
      console.log(`[crawler:crecgec] 第 ${attempt} 次验证码识别失败`);
      continue;
    }

    console.log(`[crawler:crecgec] 第 ${attempt} 次识别验证码：${code}`);
    await page.getByPlaceholder("请输入图片验证码").fill(code);
    await page.getByPlaceholder("请输入用户名或邮箱").fill(credentials.account);
    await page.getByPlaceholder("请输入密码").fill(credentials.password);
    await clickLogin(page);

    const outcome = await waitForLoginOutcome(page, 12_000);
    if (outcome === "success") return { status: "success" };
    if (outcome === "credentials") return { status: "credentials" };
    console.log(
      `[crawler:crecgec] 第 ${attempt} 次验证码未通过${
        attempt < CAPTCHA_ATTEMPTS ? "，刷新后重试" : ""
      }`,
    );
  }

  if (unavailable) {
    return {
      status: "failed",
      message: `${unavailable}。请安装后重试，或执行 npm run crawler:login 人工登录一次`,
    };
  }
  return {
    status: "failed",
    message:
      "图片验证码自动识别未通过，请执行 npm run crawler:login 人工登录一次；会话会保存并自动复用",
  };
}

async function saveLoginScreenshot(page: Page): Promise<string | null> {
  try {
    await mkdir(DEBUG_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(DEBUG_DIR, `crecgec-login-${stamp}.png`);
    await page.screenshot({ path: file, fullPage: true });
    return file;
  } catch {
    return null;
  }
}

async function hasValidSession(context: BrowserContext): Promise<boolean> {
  const page = await context.newPage();
  try {
    await page.goto(CRECGEC_HOME_URL, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForTimeout(8_000);
    if (isLoginUrl(page.url())) return false;
    const body = await page.locator("body").innerText().catch(() => "");
    if (looksBlocked(body)) return false;
    return !(body.includes("请登录") && !body.includes("退出"));
  } catch {
    return false;
  } finally {
    await page.close().catch(() => undefined);
  }
}

async function clickLogin(page: Page): Promise<void> {
  const button = page
    .locator("button, input[type='submit'], .el-button, .login-btn")
    .filter({ hasText: /^\s*登\s*录\s*$/ })
    .first();
  if (await button.count().catch(() => 0)) {
    await button.click().catch(() => undefined);
    return;
  }
  const submit = page.locator("button[type='submit'], input[type='submit']").first();
  if (await submit.count().catch(() => 0)) {
    await submit.click().catch(() => undefined);
    return;
  }
  await page.press('input[placeholder="请输入密码"]', "Enter").catch(() => undefined);
}

type LoginOutcome = "success" | "captcha" | "credentials" | "timeout";

async function waitForLoginOutcome(
  page: Page,
  timeoutMs: number,
): Promise<LoginOutcome> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(800);
    const text = await pageNotice(page);
    if (looksBlocked(text)) {
      throw new Error("登录被平台安全策略拦截，请降低频率或联系平台处理");
    }
    if (!isLoginUrl(page.url()) && !text.includes("请登录")) return "success";
    if (credentialError(text)) return "credentials";
    if (captchaRejected(text)) return "captcha";
  }
  if (!isLoginUrl(page.url())) return "success";
  return "timeout";
}

async function waitForLoginSuccess(
  page: Page,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(1_500);
    const body = await page.locator("body").innerText().catch(() => "");
    if (looksBlocked(body)) {
      throw new Error("登录被平台安全策略拦截，请降低频率或联系平台处理");
    }
    if (!isLoginUrl(page.url()) && !body.includes("请登录")) {
      return true;
    }
  }
  return false;
}

/**
 * 自动填写账号密码并登录。
 * 先识别图片验证码；manual=true 且识别失败时，等待人工在浏览器中完成。
 */
export async function loginCrecgec(
  context: BrowserContext,
  credentials: Pick<CrecgecRuntimeConfig, "account" | "password">,
  options: { manual?: boolean } = {},
): Promise<void> {
  const page = await context.newPage();
  try {
    await page.goto(CRECGEC_LOGIN_URL, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.waitForTimeout(1_500);

    if (!isLoginUrl(page.url())) {
      // 打开登录页后直接回到了业务页，说明已有会话。
      await mkdir(path.dirname(CRECGEC_STATE_PATH), { recursive: true });
      await context.storageState({ path: CRECGEC_STATE_PATH });
      return;
    }

    const landed = await page.locator("body").innerText().catch(() => "");
    if (looksBlocked(landed)) {
      throw new Error("登录被平台安全策略拦截，请降低频率或联系平台处理");
    }

    await page
      .getByPlaceholder("请输入用户名或邮箱")
      .waitFor({ state: "visible", timeout: 15_000 });
    await page
      .getByPlaceholder("请输入用户名或邮箱")
      .fill(credentials.account);
    await page.getByPlaceholder("请输入密码").fill(credentials.password);

    let success = false;
    let manualMessage: string | null = null;

    const imageReady = await waitForCaptchaImage(page);
    const slider = await hasNonImageChallenge(page);

    if (imageReady && !slider) {
      const solved = await submitWithCaptcha(page, credentials);
      if (solved.status === "success") {
        success = true;
      } else if (solved.status === "credentials") {
        const screenshotPath = await saveLoginScreenshot(page);
        throw new NeedsManualLoginError(
          "自动登录未成功，请检查账号密码",
          screenshotPath,
        );
      } else {
        manualMessage = solved.message;
      }
    } else if (!slider) {
      await clickLogin(page);
      success = (await waitForLoginOutcome(page, 15_000)) === "success";
      if (!success) {
        manualMessage =
          "自动登录未成功，请检查账号密码或执行 npm run crawler:login";
      }
    } else {
      manualMessage =
        "登录出现滑块或短信验证，请执行 npm run crawler:login 人工完成";
    }

    if (!success && manualMessage) {
      const screenshotPath = await saveLoginScreenshot(page);
      if (options.manual) {
        console.log(
          `[crawler:crecgec] ${manualMessage}。请在打开的浏览器中完成验证码并点击登录`,
        );
        success = await waitForLoginSuccess(page, 5 * 60_000);
        if (!success) {
          throw new NeedsManualLoginError(
            "验证码未在 5 分钟内完成，请重新执行 npm run crawler:login",
            screenshotPath,
          );
        }
      } else {
        throw new NeedsManualLoginError(manualMessage, screenshotPath);
      }
    }

    if (!success) {
      const screenshotPath = await saveLoginScreenshot(page);
      throw new NeedsManualLoginError(
        "自动登录未成功，请检查账号密码或执行 npm run crawler:login",
        screenshotPath,
      );
    }

    await page.goto(CRECGEC_HOME_URL, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    }).catch(() => undefined);
    await page.waitForTimeout(4_000);
    await mkdir(path.dirname(CRECGEC_STATE_PATH), { recursive: true });
    await context.storageState({ path: CRECGEC_STATE_PATH });
    console.log("[crawler:crecgec] 登录成功，会话已保存");
  } finally {
    await page.close().catch(() => undefined);
  }
}

/** 复用会话；失效时自动使用数据库账号密码登录。 */
export async function ensureCrecgecSession(
  browser: Browser,
  config: CrecgecRuntimeConfig,
  options: { manual?: boolean } = {},
): Promise<BrowserContext> {
  const context = await browser.newContext({
    storageState: existsSync(CRECGEC_STATE_PATH)
      ? CRECGEC_STATE_PATH
      : undefined,
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    acceptDownloads: true,
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  });

  try {
    if (await hasValidSession(context)) {
      console.log("[crawler:crecgec] 复用已保存的登录会话");
      return context;
    }

    console.log("[crawler:crecgec] 登录会话无效，使用数据库账号密码登录");
    await loginCrecgec(context, config, options);
    return context;
  } catch (error) {
    await context.close().catch(() => undefined);
    throw error;
  }
}
