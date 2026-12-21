/**
 * Skill ZIP 解析：读取 manifest.json / skill.json / package.json / SKILL.md 元数据。
 * 只解析元数据与文件清单，不把 ZIP 内容解压到磁盘。
 */
import AdmZip from "adm-zip";
import path from "node:path";

import type { SkillPackage } from "@prisma/client";

import { parseJsonArray } from "./json";
import { storageUrl } from "./storage";
import { skillTypeMeta, type SkillPackageSummary, type SkillType } from "./skills";

export class SkillPackageParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillPackageParseError";
  }
}

export interface SkillZipEntry {
  name: string;
  size: number;
}

export interface ParsedSkillPackage {
  name: string;
  version: string;
  description: string;
  manifestJson: string;
  files: SkillZipEntry[];
  /** SKILL.md 正文；没有则为空字符串 */
  markdown: string;
}

const MAX_METADATA_BYTES = 512 * 1024;
const MAX_ENTRIES = 300;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function cleanScalar(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/** 解析 SKILL.md 的简单 YAML frontmatter（支持单行与 | / > 多行描述）。 */
export function parseSkillFrontmatter(content: string): Record<string, string> {
  const match = content.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};

  const result: Record<string, string> = {};
  let currentKey: string | null = null;
  let collectingMultiline = false;

  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const keyMatch = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (keyMatch) {
      currentKey = keyMatch[1];
      const value = keyMatch[2].trim();
      if (value === "|" || value === ">") {
        result[currentKey] = "";
        collectingMultiline = true;
      } else {
        result[currentKey] = cleanScalar(value);
        collectingMultiline = false;
      }
      continue;
    }

    if (currentKey && collectingMultiline && /^\s+/.test(rawLine)) {
      const part = rawLine.trim();
      result[currentKey] = result[currentKey]
        ? `${result[currentKey]}\n${part}`
        : part;
    }
  }

  return result;
}

function entryText(entry: AdmZip.IZipEntry): string | null {
  if (entry.header.size > MAX_METADATA_BYTES) return null;
  try {
    return entry.getData().toString("utf8");
  } catch {
    return null;
  }
}

function findEntry(
  entries: AdmZip.IZipEntry[],
  matcher: (name: string) => boolean,
): AdmZip.IZipEntry | null {
  const matched = entries.filter((entry) => !entry.isDirectory && matcher(entry.entryName));
  if (matched.length === 0) return null;
  // 优先根目录，其次浅层目录
  matched.sort(
    (a, b) =>
      a.entryName.split("/").length - b.entryName.split("/").length ||
      a.entryName.localeCompare(b.entryName),
  );
  return matched[0];
}

function parseManifest(content: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(content);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseSkillZip(
  buffer: Buffer,
  fileName: string,
): ParsedSkillPackage {
  if (buffer.length === 0) {
    throw new SkillPackageParseError("ZIP 文件为空");
  }

  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw new SkillPackageParseError("ZIP 解析失败，请检查文件是否完整");
  }

  const entries = zip.getEntries();
  if (entries.length === 0) {
    throw new SkillPackageParseError("ZIP 内没有文件");
  }

  const files: SkillZipEntry[] = entries
    .filter(
      (entry) =>
        !entry.isDirectory &&
        !entry.entryName.startsWith("__MACOSX/") &&
        !entry.entryName.endsWith("/.DS_Store"),
    )
    .slice(0, MAX_ENTRIES)
    .map((entry) => ({
      name: entry.entryName,
      size: entry.header.size,
    }));

  const manifestEntry =
    findEntry(entries, (name) => /(^|\/)manifest\.json$/i.test(name)) ??
    findEntry(entries, (name) => /(^|\/)skill\.json$/i.test(name)) ??
    findEntry(entries, (name) => /(^|\/)package\.json$/i.test(name));
  const skillMdEntry = findEntry(entries, (name) => /(^|\/)SKILL\.md$/i.test(name));

  const manifest = manifestEntry ? parseManifest(entryText(manifestEntry) ?? "") : null;
  const markdown = skillMdEntry ? entryText(skillMdEntry) ?? "" : "";
  const frontmatter = parseSkillFrontmatter(markdown);

  const fallbackName = path
    .basename(fileName, path.extname(fileName))
    .replace(/^skill[-_]?/i, "")
    .trim();

  const name =
    text(manifest?.name) ||
    text(frontmatter.name) ||
    fallbackName ||
    "未命名 Skill";
  const version =
    text(manifest?.version) ||
    text(frontmatter.version) ||
    text((manifest as Record<string, unknown> | null)?.skillVersion) ||
    "1.0.0";
  const description =
    text(manifest?.description) ||
    text(frontmatter.description) ||
    "上传的 Skill 包（未发现 manifest.json / SKILL.md 描述）";

  return {
    name: name.slice(0, 120),
    version: version.slice(0, 40),
    description: description.slice(0, 500),
    manifestJson: JSON.stringify(
      {
        detected: { name, version, description },
        manifest,
        frontmatter,
        metadataFile: manifestEntry?.entryName ?? skillMdEntry?.entryName ?? null,
        files,
      },
      null,
      2,
    ),
    files,
    markdown,
  };
}

/** 数据库行 → 前端 DTO。 */
export function skillPackageToSummary(row: SkillPackage): SkillPackageSummary {
  const meta = skillTypeMeta(row.type as SkillType);
  return {
    id: row.id.toString(),
    type: row.type as SkillType,
    typeLabel: meta.label,
    name: row.isBuiltin ? `系统内置 · ${meta.shortLabel}` : row.name,
    version: row.version,
    description: row.description,
    fileName: row.fileName,
    fileUrl: row.filePath ? storageUrl(row.filePath) : null,
    fileSize: row.fileSize,
    isBuiltin: row.isBuiltin,
    isActive: row.isActive,
    uploadedByName: row.uploadedByName,
    createdAt: row.createdAt.toISOString(),
    activatedAt: row.activatedAt ? row.activatedAt.toISOString() : null,
    entryCount: parseJsonArray<SkillZipEntry>(row.filesJson).length,
    rulesText: row.rulesText,
    rulesModel: row.rulesModel,
    rulesParsedAt: row.rulesParsedAt ? row.rulesParsedAt.toISOString() : null,
    rulesError: row.rulesError,
  };
}
