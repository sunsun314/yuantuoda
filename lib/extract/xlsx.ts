/** Excel（.xls / .xlsx）链路：读取每个工作表为二维表。 */
import { readFile } from "node:fs/promises";
import path from "node:path";

import * as XLSX from "xlsx";

import type { RawFile, RawTable } from "./types";

export async function extractXlsxPath(
  filePath: string,
  name: string,
): Promise<RawFile> {
  const extension = path.extname(name).toLowerCase();
  const warnings: string[] = [];
  try {
    const workbook = XLSX.read(await readFile(filePath), { type: "buffer" });
    const tables: RawTable[] = [];
    const textParts: string[] = [];
    for (const sheetName of workbook.SheetNames.slice(0, 30)) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const rows = XLSX.utils
        .sheet_to_json<unknown[]>(sheet, {
          header: 1,
          defval: "",
          raw: false,
          blankrows: false,
        })
        .map((row) =>
          Array.isArray(row)
            ? row.map((item) => String(item ?? "").trim())
            : [],
        );
      if (!rows.some((row) => row.some((cell) => cell !== ""))) continue;
      tables.push({
        rows,
        sourceFile: name,
        tableIndex: tables.length,
        page: null,
      });
      textParts.push(
        `工作表：${sheetName}\n${XLSX.utils.sheet_to_csv(sheet, { FS: "\t" })}`,
      );
    }
    if (tables.length === 0) warnings.push("Excel 中没有可读取的工作表");
    return {
      name,
      type: extension.replace(".", "") || "xlsx",
      pages: workbook.SheetNames.length,
      text: textParts.join("\n\n"),
      tables,
      warnings,
    };
  } catch (error) {
    return {
      name,
      type: extension.replace(".", "") || "xlsx",
      pages: 0,
      text: "",
      tables: [],
      warnings,
      error: `Excel 解析失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
