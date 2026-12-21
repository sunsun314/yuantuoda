import { randomUUID } from "node:crypto";

import { requireManager } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { mapQuoteTemplate } from "@/lib/quote-template";
import {
  contentTypeFor,
  safeFileName,
  writeStorageFile,
  removeStorageFile,
} from "@/lib/storage";
import { writeLog } from "@/lib/actions/log";

export const runtime = "nodejs";

const MAX_TEMPLATE_SIZE = 25 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(["docx", "doc"]);

function errorResponse(message: string, status: number): Response {
  return Response.json({ ok: false, error: message }, { status });
}

/**
 * 上传报价文件模板：POST /api/quote-templates/upload
 * multipart/form-data: file, name, description, actorId
 */
export async function POST(request: Request): Promise<Response> {
  let storedKey: string | null = null;
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const actorId = formData.get("actorId");
    const rawName = String(formData.get("name") ?? "").trim();
    const rawDescription = String(formData.get("description") ?? "").trim();

    if (!(file instanceof File)) {
      return errorResponse("请选择要上传的报价模板文件", 400);
    }
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!ALLOWED_EXTENSIONS.has(extension)) {
      return errorResponse("报价模板只支持 .docx 或 .doc 格式", 400);
    }
    if (file.size === 0) {
      return errorResponse("模板文件为空", 400);
    }
    if (file.size > MAX_TEMPLATE_SIZE) {
      return errorResponse("模板文件不能超过 25MB", 413);
    }

    const fallbackName = file.name.replace(/\.(docx?|DOCX?)$/, "").trim();
    const name = (rawName || fallbackName || "报价模板").slice(0, 100);
    const description = rawDescription ? rawDescription.slice(0, 500) : null;

    const guard = await requireManager(actorId);
    if (!guard.ok) {
      return errorResponse(
        guard.error,
        guard.code === "UNAUTHENTICATED" ? 401 : guard.code === "FORBIDDEN" ? 403 : 400,
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const key = `quote-template/${Date.now()}-${randomUUID()}-${safeFileName(
      file.name,
      `template.${extension}`,
    )}`;
    const stored = await writeStorageFile(key, buffer, {
      contentType: file.type || contentTypeFor(file.name),
    });
    storedKey = stored.key;

    let row;
    try {
      row = await prisma.quoteTemplate.create({
        data: {
          name,
          description,
          fileName: file.name,
          filePath: stored.key,
          fileSize: stored.size,
          uploadedBy: guard.actor.id,
          uploadedByName: guard.actor.displayName,
        },
      });
    } catch (error) {
      await removeStorageFile(stored.key).catch(() => undefined);
      throw error;
    }

    await writeLog({
      userId: guard.actor.id,
      userName: guard.actor.displayName,
      action: "quote_template.upload",
      bizType: "SYSTEM",
      bizId: row.id,
      summary: `上传报价模板：${row.name}（${row.fileName}）`,
      after: {
        id: row.id,
        name: row.name,
        fileName: row.fileName,
        filePath: row.filePath,
        fileSize: row.fileSize,
      },
    });

    return Response.json({ ok: true, data: mapQuoteTemplate(row) });
  } catch (error) {
    if (storedKey) {
      await removeStorageFile(storedKey).catch(() => undefined);
    }
    console.error("[api/quote-templates/upload] 上传失败", error);
    return errorResponse("模板上传失败，请稍后重试", 500);
  }
}
