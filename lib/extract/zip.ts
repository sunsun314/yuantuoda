/**
 * ZIP 链路：安全解压后按内嵌文件类型路由到 DOC/DOCX 或 PDF 链路。
 *
 * 限制：最多 100 个文件、解压后 100MB、只处理一层 ZIP。
 * 文件名：兼容未标记 UTF-8 的 GBK 条目（见 zip-name.ts）。
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import AdmZip from "adm-zip";

import { extractDocxPath } from "./docx";
import { extractPdfPath } from "./pdf";
import { extractXlsxPath } from "./xlsx";
import type { RawFile } from "./types";
import { decodeZipEntryName } from "./zip-name";

const MAX_ENTRIES = 100;
const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;

function safeName(value: string): string {
  return path
    .basename(value.replace(/\\/g, "/"))
    .replace(/[^\w.\-()\u4e00-\u9fa5]+/g, "_")
    .slice(0, 120);
}

function entryDisplayName(entry: AdmZip.IZipEntry): string {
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

export async function extractZipPath(
  filePath: string,
  name: string,
): Promise<RawFile[]> {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "bidops-zip-"));
  const results: RawFile[] = [];
  try {
    const zip = new AdmZip(filePath);
    const entries = zip.getEntries();
    if (entries.length > MAX_ENTRIES) {
      return [
        {
          name,
          type: "zip",
          pages: 0,
          text: "",
          tables: [],
          warnings: [],
          error: `ZIP 条目数 ${entries.length} 超过上限 ${MAX_ENTRIES}`,
        },
      ];
    }

    let totalBytes = 0;
    const usedNames = new Set<string>();
    for (const entry of entries) {
      if (entry.isDirectory) continue;
      const entryName = entryDisplayName(entry);
      const extension = path.extname(entryName).toLowerCase();
      if (![".doc", ".docx", ".pdf", ".xls", ".xlsx"].includes(extension)) continue;

      const data = entry.getData();
      totalBytes += data.length;
      if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
        results.push({
          name: `${name}/${entryName}`,
          type: "zip",
          pages: 0,
          text: "",
          tables: [],
          warnings: [],
          error: "ZIP 解压后体积超过 100MB，已停止处理剩余文件",
        });
        break;
      }

      const base = safeName(entryName) || `file${results.length + 1}${extension}`;
      let target = path.join(tempDir, base);
      let counter = 1;
      while (usedNames.has(target)) {
        const parsed = path.parse(base);
        target = path.join(
          tempDir,
          `${parsed.name}-${counter}${parsed.ext || extension}`,
        );
        counter += 1;
      }
      usedNames.add(target);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, data);

      const innerName = `${name}/${entryName}`;
      try {
        if (extension === ".pdf") {
          results.push(await extractPdfPath(target, innerName));
        } else if (extension === ".xls" || extension === ".xlsx") {
          results.push(await extractXlsxPath(target, innerName));
        } else {
          results.push(await extractDocxPath(target, innerName));
        }
      } catch (error) {
        results.push({
          name: innerName,
          type: extension.replace(".", ""),
          pages: 0,
          text: "",
          tables: [],
          warnings: [],
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    if (results.length === 0) {
      results.push({
        name,
        type: "zip",
        pages: 0,
        text: "",
        tables: [],
        warnings: [],
        error: "ZIP 中没有可解析的 DOC/DOCX/PDF 文件",
      });
    }
    return results;
  } catch (error) {
    return [
      {
        name,
        type: "zip",
        pages: 0,
        text: "",
        tables: [],
        warnings: [],
        error: `ZIP 解析失败：${error instanceof Error ? error.message : String(error)}`,
      },
    ];
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
