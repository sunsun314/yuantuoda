import { randomUUID } from "node:crypto";

import { requireManager } from "@/lib/authz";
import {
  contentTypeFor,
  safeFileName,
  writeStorageFile,
} from "@/lib/storage";

export const runtime = "nodejs";

const MAX_SEAL_SIZE = 5 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "svg"]);

function errorResponse(message: string, status: number): Response {
  return Response.json({ ok: false, error: message }, { status });
}

/**
 * 上传公司公章图片：POST /api/companies/seal
 * multipart/form-data: file, actorId
 * 只接受图片，最大 5MB；返回存储键与访问 URL。
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const actorId = formData.get("actorId");

    if (!(file instanceof File)) {
      return errorResponse("请选择要上传的公章图片", 400);
    }
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!ALLOWED_EXTENSIONS.has(extension)) {
      return errorResponse("公章只支持 PNG / JPG / WEBP / SVG 格式", 400);
    }
    if (file.size === 0) {
      return errorResponse("公章图片为空", 400);
    }
    if (file.size > MAX_SEAL_SIZE) {
      return errorResponse("公章图片不能超过 5MB", 413);
    }

    const guard = await requireManager(actorId);
    if (!guard.ok) {
      return errorResponse(guard.error, guard.code === "UNAUTHENTICATED" ? 401 : guard.code === "FORBIDDEN" ? 403 : 400);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const key = `company-seal/${Date.now()}-${randomUUID()}-${safeFileName(
      file.name,
      `seal.${extension}`,
    )}`;
    const stored = await writeStorageFile(key, buffer, {
      contentType: file.type || contentTypeFor(file.name),
    });

    return Response.json({
      ok: true,
      data: {
        path: stored.key,
        url: stored.url,
        name: file.name,
        size: stored.size,
      },
    });
  } catch (error) {
    console.error("[api/companies/seal] 上传失败", error);
    return errorResponse("公章上传失败，请稍后重试", 500);
  }
}
