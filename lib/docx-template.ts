/**
 * 基于招标文件原 DOCX 生成报价文件。
 *
 * 目标：保留招标文件原有章节、表格、字体和版式，只替换动态字段，
 * 交付填好的 DOCX。旧版 DOC 才用 LibreOffice 转成 DOCX。需要：
 *   - python3 + python-docx（scripts/setup-docx-runtime.sh）
 *   - 源文件为 .doc 时还需要 libreoffice / soffice
 */
import { spawn } from "node:child_process";
import { access, copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { constants as fsConstants, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import AdmZip from "adm-zip";

import { decodeZipEntryName } from "./extract/zip-name";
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
  /** 可选模板占位符：{{key}} */
  placeholders?: Record<string, string>;
  generatedAt: Date;
}

export interface DocxBidResult {
  docx: Buffer;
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

export interface OpenedBidDocx {
  docxPath: string;
  close: () => Promise<void>;
}

function zipEntryName(entry: AdmZip.IZipEntry): string {
  const raw = Buffer.isBuffer(entry.rawEntryName)
    ? entry.rawEntryName
    : Buffer.from(String(entry.rawEntryName ?? entry.entryName));
  const meta = entry as AdmZip.IZipEntry & {
    efs?: boolean;
    header?: { flags_efs?: boolean; flags?: number };
  };
  const utf8Flag = Boolean(
    meta.efs ||
      meta.header?.flags_efs ||
      ((meta.header?.flags ?? 0) & 0x800) !== 0,
  );
  return decodeZipEntryName(raw, utf8Flag);
}

function wordScore(name: string, size: number): number {
  const base = /询价|采购|报价|投标/.test(name) ? 1_000_000 : 0;
  return base + size;
}

async function writeWordBytes(
  bytes: Buffer,
  extension: ".doc" | ".docx",
  tempDir: string,
): Promise<string> {
  if (extension === ".docx") {
    const docxPath = path.join(tempDir, "source.docx");
    await writeFile(docxPath, bytes);
    return docxPath;
  }
  const docPath = path.join(tempDir, "source.doc");
  await writeFile(docPath, bytes);
  const soffice = await resolveSoffice();
  if (!soffice) {
    throw new Error("未找到 LibreOffice（soffice），无法把旧版 DOC 转成 DOCX");
  }
  return convert(soffice, docPath, "docx", tempDir);
}

async function docxFromZip(bytes: Buffer, tempDir: string): Promise<string> {
  const zip = new AdmZip(bytes);
  const candidates: Array<{ name: string; extension: ".doc" | ".docx"; data: Buffer }> = [];
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const name = zipEntryName(entry).replace(/\\/g, "/");
    if (name.includes("__MACOSX") || path.basename(name).startsWith("~$")) continue;
    const extension = path.extname(name).toLowerCase();
    if (extension !== ".doc" && extension !== ".docx") continue;
    candidates.push({
      name,
      extension,
      data: entry.getData(),
    });
  }
  if (candidates.length === 0) {
    throw new Error("招标压缩包里没有 DOC 或 DOCX");
  }
  candidates.sort(
    (left, right) => wordScore(right.name, right.data.length) - wordScore(left.name, left.data.length),
  );
  const chosen = candidates[0];
  return writeWordBytes(chosen.data, chosen.extension, tempDir);
}

/** 把招标 DOC、DOCX 或 ZIP 中的 Word 准备成可填充的 DOCX。 */
export async function openBidDocx(sourceFile: string): Promise<OpenedBidDocx> {
  const key = toStorageKey(sourceFile);
  if (!key) throw new Error(`无法识别招标文件路径：${sourceFile}`);
  const extension = path.extname(key).toLowerCase();
  if (extension !== ".doc" && extension !== ".docx" && extension !== ".zip") {
    throw new Error(`报价文件只从 DOC、DOCX 或包含 Word 的 ZIP 生成，当前为 ${extension}`);
  }
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "bidops-docx-src-"));
  const close = () => rm(tempDir, { recursive: true, force: true }).then(() => undefined);
  try {
    const bytes = await readStorageFile(key);
    const docxPath =
      extension === ".zip"
        ? await docxFromZip(bytes, tempDir)
        : await writeWordBytes(bytes, extension, tempDir);
    return { docxPath, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** 读取第一张报价表的表头，供没有版式解析结果时填充。 */
export async function readQuoteTableColumns(docxPath: string): Promise<string[]> {
  const python = await resolvePython();
  if (!python) {
    throw new Error("未找到带有 python-docx 的 Python，无法读取报价表");
  }
  const script = [
    "import json, sys",
    "from docx import Document",
    "doc = Document(sys.argv[1])",
    "found = []",
    "for table in doc.tables:",
    "    if not table.rows: continue",
    "    header, seen = [], set()",
    "    for cell in table.rows[0].cells:",
    "        text = cell.text.strip().replace('\\n', '')",
    "        if not text or text in seen: continue",
    "        seen.add(text)",
    "        header.append(text)",
    "    blob = ''.join(header)",
    "    if any(key in blob for key in ('单价', '合价', '总价', '金额')):",
    "        found = header",
    "        break",
    "print(json.dumps(found, ensure_ascii=False))",
  ].join("\n");
  const result = await runCommand(python, ["-c", script, docxPath], PYTHON_TIMEOUT_MS);
  const parsed = JSON.parse(result.stdout.trim().split("\n").pop() || "[]") as unknown;
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((column): column is string => typeof column === "string" && column.trim().length > 0);
}

export async function renderBidFromDocx(input: DocxBidInput): Promise<DocxBidResult> {
  const python = await resolvePython();
  if (!python) {
    throw new Error("未找到带有 python-docx 的 Python，无法填充 Word 模板");
  }

  const localDocx =
    path.isAbsolute(input.sourceFile) &&
    path.extname(input.sourceFile).toLowerCase() === ".docx" &&
    existsSync(input.sourceFile);

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "bidops-docx-"));
  try {
    let sourceDocx = input.sourceFile;
    if (!localDocx) {
      const key = toStorageKey(input.sourceFile);
      if (!key) throw new Error(`无法识别招标文件路径：${input.sourceFile}`);
      const extension = path.extname(key).toLowerCase();
      if (extension !== ".doc" && extension !== ".docx" && extension !== ".zip") {
        throw new Error(`原版式生成只支持 DOC/DOCX/ZIP，当前为 ${extension}`);
      }
      const bytes = await readStorageFile(key);
      sourceDocx =
        extension === ".zip"
          ? await docxFromZip(bytes, tempDir)
          : await writeWordBytes(bytes, extension, tempDir);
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
        placeholders: input.placeholders ?? {},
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

    const docx = await readFile(filledDocx);
    return {
      docx,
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
