import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "bidops_session";

function sessionSecret(): string {
  const explicit = process.env.AUTH_SECRET?.trim();
  if (explicit) return explicit;
  return `bidops-internal-session:${process.env.DATABASE_URL ?? "local"}`;
}

function base64UrlToArrayBuffer(value: string): ArrayBuffer | null {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(
      normalized.length + ((4 - (normalized.length % 4)) % 4),
      "=",
    );
    const binary = atob(padded);
    const buffer = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return buffer;
  } catch {
    return null;
  }
}

async function verifySignedCookie(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payload, signature] = parts;
  const signatureBuffer = base64UrlToArrayBuffer(signature);
  const payloadBuffer = base64UrlToArrayBuffer(payload);
  if (!signatureBuffer || !payloadBuffer) return false;

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(sessionSecret()),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      signatureBuffer,
      new TextEncoder().encode(payload),
    );
    if (!valid) return false;
    const data = JSON.parse(new TextDecoder().decode(payloadBuffer)) as {
      uid?: unknown;
      exp?: unknown;
    };
    return (
      typeof data.uid === "number" &&
      Number.isInteger(data.uid) &&
      typeof data.exp === "number" &&
      data.exp > Date.now()
    );
  } catch {
    return false;
  }
}

/**
 * 1) 把当前路径传给根布局用于服务端登录态判断；
 * 2) 无有效会话 Cookie 时，页面跳登录，API / 文件访问返回 401；
 * 3) 用户是否被删除/停用由服务端会话查询数据库进一步校验。
 */
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/login") {
    const headers = new Headers(request.headers);
    headers.set("x-pathname", pathname);
    return NextResponse.next({ request: { headers } });
  }

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const authenticated = await verifySignedCookie(token);
  if (!authenticated) {
    if (
      pathname.startsWith("/api/") ||
      pathname.startsWith("/files/") ||
      pathname.startsWith("/preview/")
    ) {
      return new NextResponse("Unauthorized", { status: 401 });
    }
    return NextResponse.redirect(new URL("/login", request.url));
  }

  const headers = new Headers(request.headers);
  headers.set("x-pathname", pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
