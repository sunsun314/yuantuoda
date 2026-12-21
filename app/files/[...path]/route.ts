import { getSessionUser } from "@/lib/auth-session";
import { contentTypeFor, keyFromSegments, readStorageFile } from "@/lib/storage";

export const runtime = "nodejs";

/** 团队共享文件读取入口：/files/<storage-key> */
export async function GET(
  _request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  try {
    const user = await getSessionUser();
    if (!user) return new Response("Unauthorized", { status: 401 });
    const { path: segments } = await context.params;
    const key = keyFromSegments(segments);
    if (!key) return new Response("Forbidden", { status: 403 });

    const data = await readStorageFile(key);
    const name = key.split("/").pop() ?? "file";

    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": contentTypeFor(name),
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Content-Length": String(data.length),
        "Cache-Control": "private, max-age=0, must-revalidate",
      },
    });
  } catch {
    return new Response("Not Found", { status: 404 });
  }
}
