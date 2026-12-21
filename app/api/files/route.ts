import { getSessionUser } from "@/lib/auth-session";
import {
  isAllowedFile,
  normalizeStorageKey,
  STORAGE_CATEGORIES,
  StorageError,
  storageUrl,
  uniqueStorageKey,
  writeStorageFile,
} from "@/lib/storage";

export const runtime = "nodejs";

function errorResponse(message: string, status: number): Response {
  return Response.json({ ok: false, error: message }, { status });
}

/** 团队共享文件上传：POST /api/files（multipart/form-data: file, category）。 */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await getSessionUser();
    if (!user) return errorResponse("请先登录", 401);
    const formData = await request.formData();
    const file = formData.get("file");
    const categoryValue = String(formData.get("category") ?? "other");

    if (!(file instanceof File)) {
      return errorResponse("请选择要上传的文件", 400);
    }
    if (!STORAGE_CATEGORIES.includes(categoryValue as (typeof STORAGE_CATEGORIES)[number])) {
      return errorResponse("文件分类不合法", 400);
    }
    if (!isAllowedFile(file.name)) {
      return errorResponse("不支持的文件类型", 400);
    }

    const key = uniqueStorageKey(`team/${categoryValue}`, file.name);
    const stored = await writeStorageFile(key, new Uint8Array(await file.arrayBuffer()), {
      contentType: file.type || undefined,
    });

    return Response.json({
      ok: true,
      data: {
        key: stored.key,
        name: file.name,
        url: stored.url,
        size: stored.size,
        contentType: stored.contentType,
      },
    });
  } catch (error) {
    if (error instanceof StorageError) {
      const status = error.code === "TOO_LARGE" ? 413 : 400;
      return errorResponse(error.message, status);
    }
    console.error("[api/files] 上传失败", error);
    return errorResponse("文件上传失败，请稍后重试", 500);
  }
}

/** 已上传文件列表：GET /api/files?prefix=team/quote */
export async function GET(request: Request): Promise<Response> {
  try {
    const user = await getSessionUser();
    if (!user) return errorResponse("请先登录", 401);
    const url = new URL(request.url);
    const rawPrefix = url.searchParams.get("prefix") ?? "team";
    const prefix = normalizeStorageKey(rawPrefix);
    const top = prefix.split("/")[0];
    if (top !== "team" && top !== "demo" && top !== "crecgec" && top !== "crccep" && top !== "generated") {
      return errorResponse("只允许查看业务文件目录", 400);
    }
    // 列表由本地目录扫描完成，键本身仍由存储层统一校验。
    const { listStorageFiles } = await import("@/lib/storage");
    const files = await listStorageFiles(prefix);
    return Response.json({
      ok: true,
      data: files.map((item) => ({ ...item, url: storageUrl(item.key) })),
    });
  } catch (error) {
    if (error instanceof StorageError) return errorResponse(error.message, 400);
    console.error("[api/files] 列目录失败", error);
    return errorResponse("文件列表加载失败", 500);
  }
}
