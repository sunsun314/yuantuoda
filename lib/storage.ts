/**
 * 本地团队共享文件存储层。
 *
 * 所有业务文件（招标文件、报价附件、供应商资质、生成的报价单、爬虫附件）
 * 统一落到 storage/ 目录，并通过 /files/<key> 访问。这样部署在一台机器上时，
 * 团队所有成员看到的是同一份文件，而不再依赖 public/ 静态目录或浏览器本地路径。
 *
 * 可通过 BIDOPS_STORAGE_DIR 覆盖根目录，便于把数据盘挂到独立位置。
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

export const STORAGE_ROOT = path.resolve(
  process.env.BIDOPS_STORAGE_DIR ?? path.join(process.cwd(), "storage"),
);

export const FILE_URL_PREFIX = "/files/";

export const STORAGE_CATEGORIES = [
  "tender",
  "quote",
  "credential",
  "supplier-photo",
  "generated",
  "quote-template",
  "crecgec",
  "crccep",
  "other",
] as const;

export type StorageCategory = (typeof STORAGE_CATEGORIES)[number];

const MAX_FILE_SIZE = 25 * 1024 * 1024;

const CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  html: "text/html; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  json: "application/json; charset=utf-8",
};

const ALLOWED_EXTENSIONS = new Set(Object.keys(CONTENT_TYPES));

export class StorageError extends Error {
  constructor(
    message: string,
    readonly code:
      | "INVALID_KEY"
      | "INVALID_FILE"
      | "TOO_LARGE"
      | "NOT_FOUND"
      | "WRITE_FAILED" = "INVALID_KEY",
  ) {
    super(message);
    this.name = "StorageError";
  }
}

/** 把文件名规整为安全的 ASCII 片段，保留扩展名。 */
export function safeFileName(value: string, fallback = "file"): string {
  const raw = path.basename(value).trim();
  const dot = raw.lastIndexOf(".");
  const ext = dot > 0 ? raw.slice(dot + 1).toLowerCase() : "";
  const base = dot > 0 ? raw.slice(0, dot) : raw;
  const safeBase =
    base
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/\.{2,}/g, ".")
      .replace(/^[-.]+|[-.]+$/g, "")
      .slice(0, 80) || fallback;
  const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : "";
  return safeExt ? `${safeBase}.${safeExt}` : safeBase;
}

/** 校验并规范化存储键：只接受相对于存储根目录的 POSIX 风格路径。 */
export function normalizeStorageKey(key: string): string {
  if (typeof key !== "string" || key.length === 0) {
    throw new StorageError("存储键不能为空");
  }
  if (key.includes("\0") || key.includes("\\")) {
    throw new StorageError("存储键包含非法字符");
  }
  const clean = key.replace(/^\/+|\/+$/g, "");
  const segments = clean.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new StorageError("存储键包含非法路径段");
  }
  const decoded = segments.map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      throw new StorageError("存储键编码无效");
    }
  });
  if (decoded.some((segment) => !segment || segment.includes("/") || segment.includes(".."))) {
    throw new StorageError("存储键包含路径穿越");
  }
  return decoded.join("/");
}

/** 解析文件路径，并二次确认没有越出存储根目录。 */
export function resolveStoragePath(key: string): string {
  const normalized = normalizeStorageKey(key);
  const filePath = path.join(STORAGE_ROOT, ...normalized.split("/"));
  const relative = path.relative(STORAGE_ROOT, filePath);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new StorageError("存储键越出根目录");
  }
  return filePath;
}

/** 对外暴露的访问 URL。 */
export function storageUrl(key: string): string {
  const normalized = normalizeStorageKey(key);
  return `${FILE_URL_PREFIX}${normalized
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")}`;
}

/**
 * 兼容历史数据：把 DTO 中的 path/file_path 转成当前存储键。
 * 支持 /files/xxx、/demo/xxx、storage/xxx、public/demo/xxx。
 */
export function toStorageKey(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  let value = pathOrUrl.trim();
  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname;
    } catch {
      return null;
    }
  }
  if (value.startsWith(FILE_URL_PREFIX)) {
    return normalizeStorageKey(value.slice(FILE_URL_PREFIX.length));
  }
  if (value.startsWith("/demo/")) {
    return normalizeStorageKey(`demo/${value.slice("/demo/".length)}`);
  }
  if (value.startsWith("public/")) {
    return normalizeStorageKey(value.slice("public/".length));
  }
  if (value.startsWith("storage/")) {
    return normalizeStorageKey(value.slice("storage/".length));
  }
  if (value.startsWith("/")) {
    return normalizeStorageKey(value.slice(1));
  }
  if (/^[A-Za-z0-9._-]+$/.test(value)) return normalizeStorageKey(value);
  return null;
}

export function contentTypeFor(fileName: string): string {
  const ext = path.extname(fileName).slice(1).toLowerCase();
  return CONTENT_TYPES[ext] ?? "application/octet-stream";
}

export function isAllowedFile(fileName: string): boolean {
  const ext = path.extname(fileName).slice(1).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext);
}

/** 生成业务文件键，避免同名覆盖并保留扩展名。 */
export function uniqueStorageKey(prefix: string, fileName: string): string {
  const category = normalizeStorageKey(prefix);
  return `${category}/${Date.now()}-${randomUUID()}-${safeFileName(fileName)}`;
}

export interface StoredFile {
  key: string;
  url: string;
  name: string;
  size: number;
  contentType: string;
}

/** 写入文件；返回存储键与访问 URL，供数据库字段保存。 */
export async function writeStorageFile(
  key: string,
  body: Uint8Array | string,
  options: { contentType?: string; upsert?: boolean } = {},
): Promise<StoredFile> {
  const normalized = normalizeStorageKey(key);
  const filePath = resolveStoragePath(normalized);
  const data = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
  if (data.length === 0) {
    throw new StorageError("文件内容不能为空", "INVALID_FILE");
  }
  if (data.length > MAX_FILE_SIZE) {
    throw new StorageError("文件超过 25MB 上限", "TOO_LARGE");
  }
  if (!options.upsert) {
    const existing = await stat(filePath).catch(() => null);
    if (existing?.isFile()) {
      throw new StorageError("同名文件已存在", "INVALID_FILE");
    }
  }
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, data);
  return {
    key: normalized,
    url: storageUrl(normalized),
    name: path.basename(normalized),
    size: data.length,
    contentType: options.contentType ?? contentTypeFor(normalized),
  };
}

export async function readStorageFile(key: string): Promise<Buffer> {
  return readFile(resolveStoragePath(key));
}

export async function storageFileExists(key: string): Promise<boolean> {
  const info = await stat(resolveStoragePath(key)).catch(() => null);
  return Boolean(info?.isFile());
}

export interface StorageFileInfo {
  key: string;
  name: string;
  size: number;
  updatedAt: string;
}

/** 列出某个前缀下的文件（不含目录），用于团队共享文件清单。 */
export async function listStorageFiles(prefix: string): Promise<StorageFileInfo[]> {
  const normalized = normalizeStorageKey(prefix);
  const root = resolveStoragePath(normalized);
  const result: StorageFileInfo[] = [];

  async function walk(dir: string, keyPrefix: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const entryKey = keyPrefix ? `${keyPrefix}/${entry.name}` : entry.name;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, entryKey);
        continue;
      }
      if (!entry.isFile()) continue;
      const info = await stat(fullPath);
      result.push({
        key: entryKey,
        name: entry.name,
        size: info.size,
        updatedAt: info.mtime.toISOString(),
      });
    }
  }

  await walk(root, normalized);
  return result.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function removeStorageFile(key: string): Promise<void> {
  try {
    await unlink(resolveStoragePath(key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/** 过滤掉物理文件已不存在的文件记录，避免页面预览/下载时 404。 */
export async function filterExistingFiles<T extends { path: string }>(
  files: T[],
): Promise<T[]> {
  const checked: Array<T | null> = [];
  for (const file of files) {
    const key = toStorageKey(file.path);
    if (!key) {
      checked.push(file);
      continue;
    }
    checked.push((await storageFileExists(key)) ? file : null);
  }
  return checked.filter((file): file is T => file !== null);
}

/** 读取 /files 路由传入的路径段。 */
export function keyFromSegments(segments: string[] | undefined): string | null {
  if (!segments || segments.length === 0) return null;
  try {
    return normalizeStorageKey(segments.join("/"));
  } catch {
    return null;
  }
}
