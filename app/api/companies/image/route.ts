import { randomUUID } from "node:crypto";

import { requireManager } from "@/lib/authz";
import {
  contentTypeFor,
  safeFileName,
  writeStorageFile,
} from "@/lib/storage";

export const runtime = "nodejs";

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "svg"]);

const KINDS = {
  seal: { prefix: "company-seal", label: "公司公章" },
  business_license: { prefix: "company-license", label: "营业执照" },
  bank_account: { prefix: "company-bank-account", label: "公司银行账户" },
} as const;

type ImageKind = keyof typeof KINDS;

function errorResponse(message: string, status: number): Response {
  return Response.json({ ok: false, error: message }, { status });
}

/**
 * 上传公司图片：公章 / 营业执照 / 银行账户。
 * POST /api/companies/image
 * multipart/form-data: file, actorId, kind
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const actorId = formData.get("actorId");
    const rawKind = String(formData.get("kind") ?? "seal").trim() as ImageKind;
    const kind = rawKind in KINDS ? rawKind : null;

    if (!kind) {
      return errorResponse("图片类型不合法", 400);
    }
    const meta = KINDS[kind];

    if (!(file instanceof File)) {
      return errorResponse(`请选择要上传的${meta.label}图片`, 400);
    }
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!ALLOWED_EXTENSIONS.has(extension)) {
      return errorResponse(`${meta.label}只支持 PNG / JPG / WEBP / SVG 格式`, 400);
    }
    if (file.size === 0) {
      return errorResponse(`${meta.label}图片为空`, 400);
    }
    if (file.size > MAX_IMAGE_SIZE) {
      return errorResponse(`${meta.label}图片不能超过 5MB`, 413);
    }

    const guard = await requireManager(actorId);
    if (!guard.ok) {
      return errorResponse(guard.error, guard.code === "UNAUTHENTICATED" ? 401 : guard.code === "FORBIDDEN" ? 403 : 400);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const key = `${meta.prefix}/${Date.now()}-${randomUUID()}-${safeFileName(
      file.name,
      `${kind}.${extension}`,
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
    console.error("[api/companies/image] 上传失败", error);
    return errorResponse("图片上传失败，请稍后重试", 500);
  }
}
