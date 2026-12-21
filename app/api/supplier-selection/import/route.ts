import { createHash } from "node:crypto";

import * as XLSX from "xlsx";

import { getSessionUser } from "@/lib/auth-session";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_ROWS = 5000;
const CHUNK_SIZE = 200;

const HEADER_MAP: Record<string, "type" | "market" | "location" | "mainProducts"> =
  {
    类型: "type",
    市场: "market",
    所在地: "location",
    主营产品: "mainProducts",
  };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : String(value ?? "").trim();
}

function normalizeHeader(value: string): string {
  return value.replace(/^\uFEFF/, "").replace(/\s+/g, "").trim();
}

function rowKey(row: {
  type: string;
  market: string;
  location: string;
  mainProducts: string;
}): string {
  return createHash("sha256")
    .update(
      [row.type, row.market, row.location, row.mainProducts].join("\u0001"),
    )
    .digest("hex")
    .slice(0, 32);
}

function errorResponse(message: string, status: number): Response {
  return Response.json({ ok: false, error: message }, { status });
}

/** Excel 导入供应商选择依据：POST /api/supplier-selection/import */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await getSessionUser();
    if (!user) return errorResponse("请先登录", 401);
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return errorResponse("请选择要导入的 Excel 文件", 400);
    }
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
      return errorResponse("只支持 .xlsx / .xls / .csv 文件", 400);
    }
    if (file.size === 0) return errorResponse("Excel 文件为空", 400);
    if (file.size > MAX_FILE_SIZE) {
      return errorResponse("文件不能超过 10MB", 413);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(buffer, { type: "buffer" });
    } catch {
      return errorResponse("Excel 解析失败，请检查文件是否完整", 400);
    }

    const sheetName = workbook.SheetNames[0];
    const sheet = sheetName ? workbook.Sheets[sheetName] : null;
    if (!sheet) return errorResponse("Excel 中没有工作表", 400);

    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: "",
      raw: false,
    });
    if (rows.length === 0) return errorResponse("Excel 中没有数据行", 400);
    if (rows.length > MAX_ROWS) {
      return errorResponse(`单次最多导入 ${MAX_ROWS} 行`, 413);
    }

    const headerKeys = new Set(
      Object.keys(rows[0] ?? {}).map((key) => normalizeHeader(key)),
    );
    const missingHeaders = Object.keys(HEADER_MAP).filter(
      (header) => !headerKeys.has(header),
    );
    if (missingHeaders.length > 0) {
      return errorResponse(
        `Excel 缺少列：${missingHeaders.join("、")}`,
        400,
      );
    }

    const mapped = rows.map((row) => {
      const result = {
        type: "",
        market: "",
        location: "",
        mainProducts: "",
      };
      for (const [rawKey, value] of Object.entries(row)) {
        const key = HEADER_MAP[normalizeHeader(rawKey)];
        if (key) result[key] = text(value);
      }
      return {
        ...result,
        rowKey: rowKey(result),
      };
    });

    const unique = new Map<string, (typeof mapped)[number]>();
    let blank = 0;
    for (const row of mapped) {
      if (!row.type && !row.market && !row.location && !row.mainProducts) {
        blank += 1;
        continue;
      }
      unique.set(row.rowKey, row);
    }

    if (unique.size === 0) {
      return errorResponse("Excel 中没有有效数据行", 400);
    }

    const values = [...unique.values()];
    const existing = await prisma.supplierSelectionBasis.findMany({
      where: { rowKey: { in: values.map((row) => row.rowKey) } },
      select: { rowKey: true },
    });
    const existingKeys = new Set(existing.map((row) => row.rowKey));

    let imported = 0;
    for (let index = 0; index < values.length; index += CHUNK_SIZE) {
      const chunk = values.slice(index, index + CHUNK_SIZE);
      await prisma.$transaction(
        chunk.map((row) =>
          prisma.supplierSelectionBasis.upsert({
            where: { rowKey: row.rowKey },
            create: {
              rowKey: row.rowKey,
              type: row.type,
              market: row.market,
              location: row.location,
              mainProducts: row.mainProducts,
            },
            update: {
              type: row.type,
              market: row.market,
              location: row.location,
              mainProducts: row.mainProducts,
              updatedAt: new Date(),
            },
          }),
        ),
      );
      imported += chunk.length;
    }

    const created = values.filter((row) => !existingKeys.has(row.rowKey)).length;
    const updated = imported - created;
    return Response.json({
      ok: true,
      data: {
        total: mapped.length,
        imported,
        created,
        updated,
        blank,
        skipped: mapped.length - blank - unique.size,
      },
    });
  } catch (error) {
    console.error("[supplier-selection/import] 导入失败", error);
    return errorResponse("导入失败，请检查 Excel 内容后重试", 500);
  }
}
