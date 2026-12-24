/**
 * BidOps 整体健康检查：
 * - 运行环境 / .env / DeepSeek 配置 / 存储目录与磁盘空间
 * - MySQL 连接、关键数据统计、AI 解析任务状态、爬虫配置与运行记录
 * - 数据库引用文件完整性
 * - Web 服务 HTTP 可达性
 * - 本机 / 服务器服务进程：Web、ai-worker、crawler scheduler
 *
 * 用法：
 *   npm run health:check
 *   npm run health:all
 *   npm run health:check -- --url=http://127.0.0.1:3000 --strict
 *   npm run health:check -- --skip-files
 */
import { access, statfs } from "node:fs/promises";
import { constants, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

import { prisma } from "../lib/db";
import { parseJsonArray } from "../lib/json";
import { STORAGE_ROOT, resolveStoragePath, toStorageKey } from "../lib/storage";
import type { DemoFile, SupplierQualification } from "../lib/types";

type Status = "OK" | "WARN" | "FAIL" | "SKIP";

interface CheckItem {
  name: string;
  status: Status;
  detail: string;
}

const args = process.argv.slice(2);
const STRICT = args.includes("--strict");
const SKIP_FILES = args.includes("--skip-files");
const URL_ARG = args.find((item) => item.startsWith("--url="))?.slice("--url=".length);
const APP_URL = (URL_ARG || process.env.HEALTHCHECK_URL || "http://127.0.0.1:3000").replace(/\/$/, "");

const items: CheckItem[] = [];
function add(name: string, status: Status, detail: string): void {
  items.push({ name, status, detail });
}

function compact(value: unknown, max = 200): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function commandExists(command: string): boolean {
  const result = spawnSync("sh", ["-c", `command -v ${command} >/dev/null 2>&1`], {
    stdio: "ignore",
  });
  return result.status === 0;
}

function isLinux(): boolean {
  return process.platform === "linux";
}

function findProcesses(pattern: string): string[] {
  if (isLinux()) return [];
  const result = spawnSync("ps", ["-eo", "pid=,command="], { encoding: "utf8" });
  if (result.status !== 0) return [];
  return (result.stdout || "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && line.includes(pattern) && !line.includes("health-check-all"));
}

function systemdServiceStatus(service: string): { state: string; detail: string } {
  const load = spawnSync("systemctl", ["show", "-p", "LoadState", "--value", service], {
    encoding: "utf8",
    timeout: 5_000,
  });
  const loadState = (load.stdout || "").trim();
  if (load.status !== 0 || loadState !== "loaded") {
    return { state: "SKIP", detail: "未找到 systemd 服务" };
  }
  const active = spawnSync("systemctl", ["is-active", service], {
    encoding: "utf8",
    timeout: 5_000,
  });
  const state = (active.stdout || active.stderr || "").trim();
  return { state: state === "active" ? "OK" : "FAIL", detail: `systemd ${service}: ${state || "unknown"}` };
}

async function checkEnvironment(): Promise<void> {
  add("Node 版本", "OK", process.version);

  const envPath = path.join(process.cwd(), ".env");
  add(".env 文件", existsSync(envPath) ? "OK" : "WARN", existsSync(envPath) ? envPath : "未找到 .env");
  add(
    "DeepSeek 配置",
    process.env.DEEPSEEK_API_KEY?.trim() ? "OK" : "WARN",
    process.env.DEEPSEEK_API_KEY?.trim()
      ? `已配置 ${process.env.DEEPSEEK_MODEL || "deepseek-chat"}`
      : "未配置 DEEPSEEK_API_KEY，AI 解析/筛选不可用",
  );

  try {
    await access(STORAGE_ROOT, constants.W_OK | constants.R_OK);
    let diskText = "";
    try {
      const fsInfo = await statfs(STORAGE_ROOT);
      const freeGb = (Number(fsInfo.bavail) * Number(fsInfo.bsize)) / 1024 ** 3;
      const totalGb = (Number(fsInfo.blocks) * Number(fsInfo.bsize)) / 1024 ** 3;
      diskText = `，磁盘可用 ${freeGb.toFixed(1)} / ${totalGb.toFixed(1)} GB`;
      if (freeGb < 1) {
        add("存储目录", "WARN", `${STORAGE_ROOT} 可读写，但磁盘可用空间不足 1GB${diskText}`);
        return;
      }
    } catch {
      // 部分系统不支持 statfs 时忽略
    }
    add("存储目录", "OK", `${STORAGE_ROOT} 可读写${diskText}`);
  } catch (error) {
    add(
      "存储目录",
      "FAIL",
      `${STORAGE_ROOT} 不可访问：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function checkDatabase(): Promise<{
  ok: boolean;
  aiJobStats: Array<{ status: string; count: number }>;
  pendingJobs: number;
  runningJobs: number;
}> {
  const startedAt = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    add("MySQL 连接", "OK", `连接成功（${Date.now() - startedAt}ms）`);
  } catch (error) {
    add(
      "MySQL 连接",
      "FAIL",
      error instanceof Error ? error.message.split("\n")[0] : String(error),
    );
    return { ok: false, aiJobStats: [], pendingJobs: 0, runningJobs: 0 };
  }

  try {
    const [users, opportunities, suppliers, quotes, runs, logs] = await Promise.all([
      prisma.user.count(),
      prisma.opportunity.count(),
      prisma.supplier.count(),
      prisma.supplierQuote.count(),
      prisma.crawlRun.count(),
      prisma.operationLog.count(),
    ]);
    add(
      "核心数据",
      "OK",
      `用户 ${users}、标讯/商机 ${opportunities}、供应商 ${suppliers}、报价 ${quotes}、爬虫运行 ${runs}、日志 ${logs}`,
    );
  } catch (error) {
    add("核心数据", "WARN", `统计失败：${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  }

  let aiJobStats: Array<{ status: string; count: number }> = [];
  let pendingJobs = 0;
  let runningJobs = 0;
  try {
    const grouped = await prisma.aiParseJob.groupBy({
      by: ["status"],
      _count: { _all: true },
    });
    aiJobStats = grouped.map((row) => ({ status: row.status, count: row._count._all }));
    pendingJobs = aiJobStats.find((row) => row.status === "PENDING")?.count ?? 0;
    runningJobs = aiJobStats.find((row) => row.status === "RUNNING")?.count ?? 0;
    const summary = aiJobStats.map((row) => `${row.status} ${row.count}`).join("、") || "无任务";
    add(
      "AI 解析任务",
      pendingJobs > 0 ? "WARN" : "OK",
      `${summary}${pendingJobs > 0 ? "（存在待处理任务，需确认 AI Worker 正在运行）" : ""}`,
    );
  } catch (error) {
    add("AI 解析任务", "WARN", `查询失败：${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  }

  try {
    const configs = await prisma.crawlerConfig.findMany({
      orderBy: { source: "asc" },
      select: { source: true, enabled: true, scheduleEnabled: true, intervalMinutes: true, lastRunAt: true, nextRunAt: true },
    });
    if (configs.length === 0) {
      add("爬虫配置", "WARN", "未找到 crawler_config 记录");
    } else {
      const lines = configs.map((config) => {
        const last = config.lastRunAt ? config.lastRunAt.toISOString().slice(0, 19).replace("T", " ") : "从未运行";
        return `${config.source}(${config.enabled ? "开启" : "停用"}，调度${config.scheduleEnabled ? "开" : "关"}，上次 ${last})`;
      });
      const stale = configs.some(
        (config) =>
          config.enabled &&
          config.scheduleEnabled &&
          (!config.lastRunAt ||
            Date.now() - config.lastRunAt.getTime() > Math.max(30, config.intervalMinutes) * 2 * 60_000),
      );
      add("爬虫配置", stale ? "WARN" : "OK", lines.join("；"));
    }
  } catch (error) {
    add("爬虫配置", "WARN", `查询失败：${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  }

  try {
    const recentRuns = await prisma.crawlRun.findMany({
      orderBy: { id: "desc" },
      take: 5,
      select: { source: true, status: true, startedAt: true, newCount: true, errorMessage: true },
    });
    const failedRecent = recentRuns.find((run) => run.status === "FAILED");
    add(
      "最近采集记录",
      failedRecent ? "WARN" : "OK",
      recentRuns.length === 0
        ? "暂无采集记录"
        : recentRuns
            .map(
              (run) =>
                `${run.source}:${run.status}(新增${run.newCount}${run.errorMessage ? `，${compact(run.errorMessage, 60)}` : ""})`,
            )
            .join("；"),
    );
  } catch (error) {
    add("最近采集记录", "WARN", `查询失败：${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  }

  return { ok: true, aiJobStats, pendingJobs, runningJobs };
}

async function checkStorageFiles(): Promise<number> {
  if (SKIP_FILES) {
    add("引用文件完整性", "SKIP", "已通过 --skip-files 跳过");
    return 0;
  }
  const missing: string[] = [];
  let checked = 0;
  const check = (pathOrUrl: string | null | undefined, owner: string) => {
    if (!pathOrUrl) return;
    checked += 1;
    try {
      const key = toStorageKey(pathOrUrl);
      if (!key) return;
      if (!existsSync(resolveStoragePath(key))) missing.push(`${owner}: ${pathOrUrl}`);
    } catch (error) {
      missing.push(`${owner}: ${pathOrUrl} (${error instanceof Error ? error.message : String(error)})`);
    }
  };

  try {
    const opps = await prisma.opportunity.findMany({
      select: { id: true, files: true, bidFiles: true },
    });
    for (const row of opps) {
      for (const file of parseJsonArray<DemoFile>(row.files)) check(file.path, `opportunity#${row.id}.files`);
      for (const file of parseJsonArray<DemoFile>(row.bidFiles)) check(file.path, `opportunity#${row.id}.bidFiles`);
    }
    const suppliers = await prisma.supplier.findMany({
      select: { id: true, qualifications: true },
    });
    for (const row of suppliers) {
      for (const credential of parseJsonArray<SupplierQualification>(row.qualifications)) {
        check(credential.file_path, `supplier#${row.id}.qualification`);
      }
    }
    add(
      "引用文件完整性",
      missing.length === 0 ? "OK" : "WARN",
      missing.length === 0
        ? `已检查 ${checked} 个引用，全部存在`
        : `已检查 ${checked} 个引用，缺失 ${missing.length} 个（示例：${missing[0]}）`,
    );
    for (const line of missing.slice(0, 10)) console.log(`    - ${line}`);
    if (missing.length > 10) console.log(`    ... 其余 ${missing.length - 10} 个省略`);
  } catch (error) {
    add("引用文件完整性", "WARN", `检查失败：${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  }
  return missing.length;
}

async function checkWeb(): Promise<void> {
  const url = `${APP_URL}/login`;
  const startedAt = Date.now();
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
    });
    const elapsed = Date.now() - startedAt;
    if (response.status >= 500) {
      add("Web 服务", "FAIL", `${url} HTTP ${response.status}（${elapsed}ms）`);
    } else if (response.status >= 400) {
      add("Web 服务", "WARN", `${url} HTTP ${response.status}（${elapsed}ms）`);
    } else {
      add("Web 服务", "OK", `${url} HTTP ${response.status}（${elapsed}ms）`);
    }
  } catch (error) {
    add(
      "Web 服务",
      "FAIL",
      `${url} 无法访问：${error instanceof Error ? error.message.split("\n")[0] : String(error)}`,
    );
  }
}

function checkRuntimeServices(pendingJobs: number): void {
  if (isLinux()) {
    const web = systemdServiceStatus("bidops");
    if (web.state === "SKIP") {
      // systemd 不可用时仅依赖 Web HTTP 检查
    } else {
      add("Web systemd 服务", web.state as Status, web.detail);
    }
    const worker = systemdServiceStatus("bidops-ai-worker");
    if (worker.state !== "SKIP") {
      add(
        "AI Worker 服务",
        worker.state === "OK" || pendingJobs === 0 ? (worker.state as Status) : "FAIL",
        worker.detail,
      );
    }
    const crawler = systemdServiceStatus("bidops-crawler.timer");
    if (crawler.state !== "SKIP") {
      add("爬虫调度服务", crawler.state as Status, crawler.detail);
    }
    return;
  }

  // 本地 macOS / Linux 开发机：检查端口和后台进程
  if (commandExists("lsof")) {
    const result = spawnSync(
      "sh",
      ["-c", `lsof -nP -iTCP:3000 -sTCP:LISTEN 2>/dev/null | head -2`],
      { encoding: "utf8" },
    );
    if (result.status === 0 && result.stdout.trim()) {
      add("Web 端口 3000", "OK", "正在监听");
    } else {
      add("Web 端口 3000", "WARN", "未监听到 3000 端口（请确认 npm run dev 已启动）");
    }
  }

  const workerProcesses = findProcesses("scripts/ai/worker.ts");
  add(
    "AI Worker 进程",
    workerProcesses.length > 0 ? "OK" : pendingJobs > 0 ? "FAIL" : "WARN",
    workerProcesses.length > 0
      ? `运行中（PID ${workerProcesses.map((line) => line.split(/\s+/)[0]).join(",")}）`
      : pendingJobs > 0
        ? `未运行，且有 ${pendingJobs} 个待处理 AI 解析任务`
        : "未运行（本地调试可忽略，但重解析/自动解析不会消费）",
  );

  const schedulerProcesses = findProcesses("scripts/crawler/scheduler.ts");
  add(
    "爬虫调度进程",
    schedulerProcesses.length > 0 ? "OK" : "WARN",
    schedulerProcesses.length > 0
      ? `运行中（PID ${schedulerProcesses.map((line) => line.split(/\s+/)[0]).join(",")}）`
      : "未运行（本地调试可忽略）",
  );

  for (const [name, file] of [
    ["鲁班登录态", ".data/crecgec-state.json"],
    ["大企汇登录态", ".data/daqihui-state.json"],
    ["铁建云链登录态", ".data/crccep-state.json"],
  ] as const) {
    const exists = existsSync(path.join(process.cwd(), file));
    add(name, exists ? "OK" : "WARN", exists ? file : `未找到 ${file}`);
  }
}

function printSummary(): number {
  const icon: Record<Status, string> = { OK: "[OK]", WARN: "[WARN]", FAIL: "[FAIL]", SKIP: "[SKIP]" };
  console.log("\n================ BidOps 健康检查 ================");
  console.log(`时间：${new Date().toISOString()}  目录：${process.cwd()}`);
  console.log("--------------------------------------------------");
  for (const item of items) {
    console.log(`${icon[item.status].padEnd(7)} ${item.name}：${compact(item.detail, 260)}`);
  }
  const ok = items.filter((item) => item.status === "OK").length;
  const warn = items.filter((item) => item.status === "WARN").length;
  const fail = items.filter((item) => item.status === "FAIL").length;
  const skip = items.filter((item) => item.status === "SKIP").length;
  console.log("--------------------------------------------------");
  console.log(`汇总：OK ${ok}，WARN ${warn}，FAIL ${fail}，SKIP ${skip}`);
  if (fail === 0 && (!STRICT || warn === 0)) {
    console.log("结论：健康检查通过");
    return 0;
  }
  console.log(
    fail > 0
      ? "结论：存在失败项，请先处理 [FAIL] 项目"
      : "结论：存在警告项，--strict 模式下按失败处理",
  );
  return 1;
}

async function main(): Promise<void> {
  await checkEnvironment();

  let pendingJobs = 0;
  let dbOk = false;
  try {
    const db = await checkDatabase();
    dbOk = db.ok;
    pendingJobs = db.pendingJobs;
  } catch (error) {
    add("数据库检查", "FAIL", error instanceof Error ? error.message : String(error));
  }

  if (dbOk) {
    await checkStorageFiles();
  } else {
    add("引用文件完整性", "SKIP", "数据库不可用，跳过");
  }

  await checkWeb();
  checkRuntimeServices(pendingJobs);

  const exitCode = printSummary();
  await prisma.$disconnect().catch(() => undefined);
  process.exitCode = exitCode;
}

main().catch(async (error) => {
  console.error("[health-check-all] 执行失败：", error);
  await prisma.$disconnect().catch(() => undefined);
  process.exitCode = 1;
});
