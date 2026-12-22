import * as XLSX from "xlsx";

import { resolveActor, writeLog } from "@/lib/actions/log";
import { getSessionUser } from "@/lib/auth-session";
import { REGION_OPTIONS } from "@/lib/dictionaries";
import { listCategoryOptions } from "@/lib/category-dict";
import { prisma } from "@/lib/db";
import { stringifyJson } from "@/lib/json";
import type { SupplierImportResult, SupplierType } from "@/lib/types";

export const runtime = "nodejs";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_ROWS = 5000;

const HEADER_MAP: Record<string, string> = {
  供应商全称: "name",
  供应商名称: "name",
  所属省: "province",
  省份: "province",
  城市: "city",
  联系人: "contactName",
  联系电话: "contactPhone",
  电话: "contactPhone",
  一级品类: "primaryCategory",
  主营产品: "mainProducts",
  "贸易商/厂家": "supplierTypeRaw",
  供应商类型: "supplierTypeRaw",
  可供应品类简述: "supplyCategorySummary",
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : String(value ?? "").trim();
}

function normalizeHeader(value: string): string {
  return value.replace(/^\uFEFF/, "").replace(/\s+/g, "").trim();
}

function parseSupplierType(raw: string): SupplierType {
  if (/厂|制造|生产/.test(raw)) return "MANUFACTURER";
  if (/贸易|经销|代理/.test(raw)) return "TRADER";
  return "OTHER";
}

function resolveRegion(
  province: string,
  city: string,
): { code: string; name: string } | null {
  if (!province && !city) return null;
  const cityMatches = city
    ? REGION_OPTIONS.filter((item) => item.name.includes(city))
    : [];
  const match =
    cityMatches.find((item) => !item.code.endsWith("0000")) ??
    cityMatches[0] ??
    (province
      ? REGION_OPTIONS.find((item) => item.name.includes(province))
      : undefined);
  return match ? { code: match.code, name: match.name } : null;
}

function resolveCategory(
  raw: string,
  categories: Array<{ code: string; name: string }>,
): { code: string; name: string } | null {
  if (!raw) return null;
  const match = categories.find(
    (item) => item.name.includes(raw) || raw.includes(item.name),
  );
  return match ? { code: match.code, name: match.name } : null;
}

function nextSupplierCode(codes: Array<string | null>): string {
  let max = 0;
  for (const code of codes) {
    const matched = /^SUP-(\d+)$/.exec(code ?? "");
    if (matched) max = Math.max(max, Number(matched[1]));
  }
  return `SUP-${String(max + 1).padStart(3, "0")}`;
}

function errorResponse(message: string, status: number): Response {
  return Response.json({ ok: false, error: message }, { status });
}

/** Excel 批量导入供应商：POST /api/suppliers/import（file, actorId） */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await getSessionUser();
    if (!user) return errorResponse("请先登录", 401);
    const formData = await request.formData();
    const file = formData.get("file");
    const actorId = formData.get("actorId");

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
    if (!headerKeys.has("供应商全称") && !headerKeys.has("供应商名称")) {
      return errorResponse("Excel 缺少「供应商全称」列", 400);
    }

    const names = rows
      .map((row) => {
        const mapped: Record<string, string> = {};
        for (const [rawKey, value] of Object.entries(row)) {
          const key = HEADER_MAP[normalizeHeader(rawKey)];
          if (key) mapped[key] = text(value);
        }
        return mapped;
      })
      .filter((row) => row.name);

    const categoryOptions = await listCategoryOptions();
    const existingRows = await prisma.supplier.findMany({
      where: { name: { in: names.map((row) => row.name) } },
      select: { name: true },
    });
    const existingNames = new Set(existingRows.map((row) => row.name));

    const codeRows = await prisma.supplier.findMany({
      where: { supplierCode: { startsWith: "SUP-" } },
      select: { supplierCode: true },
    });
    let nextCode = nextSupplierCode(codeRows.map((row) => row.supplierCode));

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const errors: string[] = [];
    const seen = new Set<string>();

    for (const [index, row] of names.entries()) {
      const name = row.name.trim();
      if (!name) continue;
      if (seen.has(name)) {
        skipped += 1;
        if (errors.length < 50) errors.push(`第 ${index + 1} 行：供应商名称重复，已跳过`);
        continue;
      }
      seen.add(name);

      const province = row.province || null;
      const city = row.city || null;
      const region = resolveRegion(province ?? "", city ?? "");
      const category = resolveCategory(row.primaryCategory ?? "", categoryOptions);
      const supplierType = parseSupplierType(row.supplierTypeRaw ?? "");

      const imported = {
        supplierType,
        province,
        city,
        contactName: row.contactName || null,
        contactPhone: row.contactPhone || null,
        primaryCategory: row.primaryCategory || null,
        mainProducts: row.mainProducts || null,
        supplyCategorySummary: row.supplyCategorySummary || null,
        regionCode: region?.code ?? null,
        regions: stringifyJson(region ? [region.code] : []),
        categories: stringifyJson(category ? [category] : []),
        updatedAt: new Date(),
      };

      try {
        if (existingNames.has(name)) {
          await prisma.supplier.update({ where: { name }, data: imported });
          updated += 1;
        } else {
          await prisma.supplier.create({
            data: {
              supplierCode: nextCode,
              name,
              shortName: null,
              creditCode: null,
              address: null,
              wechat: null,
              capacity: null,
              moq: null,
              paymentTerms: null,
              photos: "[]",
              quoteCount: 0,
              dealCount: 0,
              rating: null,
              blacklisted: false,
              status: "ACTIVE",
              remark: null,
              ...imported,
            },
          });
          nextCode = nextSupplierCode([nextCode]);
          created += 1;
        }
      } catch (error) {
        skipped += 1;
        if (errors.length < 50) {
          errors.push(
            `第 ${index + 1} 行（${name}）：${error instanceof Error ? error.message.slice(0, 120) : "写入失败"}`,
          );
        }
      }
    }

    try {
      const actor = await resolveActor(actorId);
      await writeLog({
        userId: actor.id,
        userName: actor.name,
        action: "supplier.import",
        bizType: "SUPPLIER",
        bizId: null,
        summary: `Excel 批量导入供应商：新增 ${created}，更新 ${updated}，跳过 ${skipped}`,
        after: {
          fileName: file.name,
          rows: rows.length,
          created,
          updated,
          skipped,
        },
      });
    } catch (error) {
      console.warn("[api/suppliers/import] 写操作日志失败", error);
    }

    const data: SupplierImportResult = { created, updated, skipped, errors };
    return Response.json({ ok: true, data });
  } catch (error) {
    console.error("[api/suppliers/import] 导入失败", error);
    return errorResponse("供应商导入失败，请稍后重试", 500);
  }
}
