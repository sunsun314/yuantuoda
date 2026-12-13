/**
 * 基于招标文件原 DOCX 生成报价文件。
 *
 * 目标：保留招标文件原有章节、表格、字体和版式，只替换动态字段，
 * 由 LibreOffice 转成 PDF。Linux 服务器需要：
 *   - libreoffice / soffice
 *   - fonts-noto-cjk（宋体、黑体、仿宋统一映射到 Noto CJK）
 *   - python3 + python-docx（scripts/setup-docx-runtime.sh）
 */
import { spawn } from "node:child_process";
import { access, copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { constants as fsConstants, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { readStorageFile, resolveStoragePath, toStorageKey } from "./storage";

export interface DocxQuoteRow {
  [index: string]: string;
}

export interface DocxBidInput {
  sourceFile: string;
  startMarker: string;
  projectName: string;
  totalAmount: number;
  amountChinese: string;
  company: {
    name: string;
    creditCode: string | null;
    legalPerson: string | null;
    address: string | null;
    contactName: string | null;
    contactPhone: string | null;
  };
  quote: {
    columns: string[];
    rows: DocxQuoteRow[];
  };
  images: {
    seal: string | null;
    license: string | null;
    bankAccount: string | null;
  };
  generatedAt: Date;
}

export interface DocxBidResult {
  pdf: Buffer;
  filledFields: number;
  filledCells: number;
}

const SOFFICE_TIMEOUT_MS = 180_000;
const PYTHON_TIMEOUT_MS = 120_000;

let sofficePromise: Promise<string | null> | null = null;
let pythonPromise: Promise<string | null> | null = null;

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function commandWorks(command: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "ignore" });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve(false);
    }, 15_000);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

export async function resolveSoffice(): Promise<string | null> {
  if (!sofficePromise) {
    sofficePromise = (async () => {
      const candidates = [
        process.env.SOFFICE_BIN,
        process.platform === "darwin"
          ? "/Applications/LibreOffice.app/Contents/MacOS/soffice"
          : null,
        "soffice",
        "libreoffice",
      ].filter((item): item is string => Boolean(item));

      for (const candidate of candidates) {
        if (candidate.includes("/") && !(await exists(candidate))) continue;
        if (await commandWorks(candidate, ["--version"])) return candidate;
      }
      return null;
    })();
  }
  return sofficePromise;
}

export async function resolvePython(): Promise<string | null> {
  if (!pythonPromise) {
    pythonPromise = (async () => {
      const candidates = [
        process.env.BIDOPS_DOCX_PYTHON,
        path.join(process.cwd(), ".venv-docx", "bin", "python"),
        process.env.DATA_DIR
          ? path.join(process.env.DATA_DIR, ".venv-docx", "bin", "python")
          : null,
        process.env.BIDOPS_STORAGE_DIR
          ? path.join(process.env.BIDOPS_STORAGE_DIR, ".venv-docx", "bin", "python")
          : null,
        "/data/bidops-storage/.venv-docx/bin/python",
        "python3",
        "python",
      ].filter((item): item is string => Boolean(item));

      for (const candidate of candidates) {
        if (candidate.includes("/") && !(await exists(candidate))) continue;
        if (await commandWorks(candidate, ["-c", "import docx"])) return candidate;
      }
      return null;
    })();
  }
  return pythonPromise;
}

export function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  // macOS 开发环境：LibreOffice 26 通过 fontconfig 找字体，需要显式指定配置。
  if (process.platform === "darwin" && !env.FONTCONFIG_FILE) {
    const local = path.join(os.homedir(), ".config", "fontconfig", "fonts.conf");
    if (existsSync(local)) env.FONTCONFIG_FILE = local;
  }
  return env;
}

export function runCommand(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: childEnv() });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${path.basename(command)} 执行超时`));
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else {
        reject(
          new Error(
            `${path.basename(command)} 退出码 ${code}：${stderr.trim().slice(-400)}`,
          ),
        );
      }
    });
  });
}

async function convert(
  soffice: string,
  input: string,
  target: "docx" | "pdf",
  tempDir: string,
): Promise<string> {
  await runCommand(
    soffice,
    [
      "--headless",
      "--norestore",
      `-env:UserInstallation=file://${path.join(tempDir, "lo-profile")}`,
      "--convert-to",
      target,
      "--outdir",
      tempDir,
      input,
    ],
    SOFFICE_TIMEOUT_MS,
  );
  const base = path.basename(input).replace(/\.(docx?|DOCX?)$/, "");
  return path.join(tempDir, `${base}.${target}`);
}

export async function renderBidFromDocx(input: DocxBidInput): Promise<DocxBidResult> {
  const [soffice, python] = await Promise.all([resolveSoffice(), resolvePython()]);
  if (!soffice) {
    throw new Error("未找到 LibreOffice（soffice），无法按原版式生成 PDF");
  }
  if (!python) {
    throw new Error("未找到带有 python-docx 的 Python，无法填充 Word 模板");
  }

  const key = toStorageKey(input.sourceFile);
  if (!key) throw new Error(`无法识别招标文件路径：${input.sourceFile}`);
  const extension = path.extname(key).toLowerCase();
  if (extension !== ".doc" && extension !== ".docx") {
    throw new Error(`原版式生成只支持 DOC/DOCX，当前为 ${extension}`);
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "bidops-docx-"));
  try {
    const sourceCopy = path.join(tempDir, `source${extension}`);
    await writeFile(sourceCopy, await readStorageFile(key));

    let sourceDocx: string;
    if (extension === ".docx") {
      sourceDocx = sourceCopy;
    } else {
      sourceDocx = await convert(soffice, sourceCopy, "docx", tempDir);
    }

    const imagePaths = {
      seal: await copyOptional(input.images.seal, tempDir, "seal"),
      license: await copyOptional(input.images.license, tempDir, "license"),
      bankAccount: await copyOptional(input.images.bankAccount, tempDir, "bank"),
    };

    const filledDocx = path.join(tempDir, "filled.docx");
    const payloadFile = path.join(tempDir, "input.json");
    await writeFile(
      payloadFile,
      JSON.stringify({
        sourceDocx,
        outputDocx: filledDocx,
        startMarker: input.startMarker,
        date: new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Shanghai",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(input.generatedAt),
        projectName: input.projectName,
        totalAmount: input.totalAmount,
        amountChinese: input.amountChinese,
        company: input.company,
        quote: input.quote,
        images: imagePaths,
      }),
      "utf8",
    );

    const pythonScript = path.join(
      process.cwd(),
      "scripts",
      "document",
      "fill_bid_docx.py",
    );
    const result = await runCommand(python, [pythonScript, payloadFile], PYTHON_TIMEOUT_MS);
    const parsed = JSON.parse(result.stdout.trim().split("\n").pop() || "{}") as {
      ok?: boolean;
      error?: string;
      filledFields?: number;
      filledCells?: number;
    };
    if (!parsed.ok) {
      throw new Error(parsed.error || "填充 Word 模板失败");
    }

    const pdfPath = await convert(soffice, filledDocx, "pdf", tempDir);
    const pdf = await readFile(pdfPath);
    return {
      pdf,
      filledFields: parsed.filledFields ?? 0,
      filledCells: parsed.filledCells ?? 0,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function copyOptional(
  storagePath: string | null,
  tempDir: string,
  name: string,
): Promise<string | null> {
  if (!storagePath) return null;
  try {
    const source = resolveStoragePath(storagePath);
    const extension = path.extname(source) || ".png";
    const target = path.join(tempDir, `${name}${extension}`);
    await copyFile(source, target);
    return target;
  } catch {
    return null;
  }
}
