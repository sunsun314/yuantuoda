/**
 * 大企汇商机详情 DOCX。
 *
 * 大企汇部分询价单没有附件，只有页面上的采购清单、采购要求、补充说明。
 * 这里把这些内容整理成 Word 附件，随商机一起保存，方便后续 AI 解析和人工查看。
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { resolvePython } from "../../lib/docx-template";
import { writeStorageFile } from "../../lib/storage";
import type { DemoFile, RequirementLine } from "../../lib/types";

const PYTHON_TIMEOUT_MS = 120_000;
const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export interface DaqihuiDetailDocInput {
  title: string;
  externalId: string;
  projectCode: string | null;
  purchaser: string | null;
  publishAt: string | null;
  bidDeadline: string | null;
  projectLocation: string | null;
  sourceUrl: string;
  quotationRequirement: string;
  addedDesc: string;
  materials: RequirementLine[];
}

interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

function runCommand(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let settled = false;

    const finish = (result: CommandResult | Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (result instanceof Error) reject(result);
      else resolve(result);
    };

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new Error(`生成 DOCX 超时（${Math.round(timeoutMs / 1000)} 秒）`));
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error) => finish(error));
    child.on("close", (code) =>
      finish({
        code: code ?? 1,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      }),
    );
  });
}

function safeId(value: string): string {
  return value.replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 120) || "daqihui";
}

export async function generateDaqihuiDetailDocx(
  input: DaqihuiDetailDocInput,
): Promise<DemoFile> {
  const python = await resolvePython();
  if (!python) {
    throw new Error("未找到带有 python-docx 的 Python，无法生成采购要求 DOCX");
  }

  const id = safeId(input.externalId);
  const filename = `${id}-采购要求及商机详情.docx`;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "bidops-daqihui-"));
  try {
    const payloadFile = path.join(tempDir, "input.json");
    const outputFile = path.join(tempDir, filename);
    await writeFile(
      payloadFile,
      JSON.stringify(
        {
          ...input,
          outputFile,
          generatedAt: new Intl.DateTimeFormat("zh-CN", {
            timeZone: "Asia/Shanghai",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          }).format(new Date()),
        },
        null,
        2,
      ),
      "utf8",
    );

    const script = path.join(
      process.cwd(),
      "scripts",
      "crawler",
      "daqihui-detail-docx.py",
    );
    const result = await runCommand(
      python,
      [script, payloadFile],
      PYTHON_TIMEOUT_MS,
    );
    if (result.code !== 0) {
      throw new Error(
        result.stderr.trim() ||
          result.stdout.trim() ||
          `生成 DOCX 失败（退出码 ${result.code}）`,
      );
    }

    const buffer = await readFile(outputFile);
    const stored = await writeStorageFile(
      `daqihui/${id}/${Date.now()}-${filename}`,
      buffer,
      { contentType: DOCX_MIME, upsert: true },
    );

    return {
      name: filename,
      type: "TENDER",
      path: stored.url,
      size: stored.size,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
