import { NextResponse, type NextRequest } from "next/server";
import { getSessionFromRequest } from "@/lib/auth/session";
import { jsonError } from "@/lib/http/errors";

const PUBLIC_PATHS = new Set([
  "/login",
  "/api/health",
  "/api/auth/login",
  "/api/auth/logout",
]);

/**
 * Next.js 16 Proxy guard (always Node.js runtime; do not export `runtime`).
 * Redirects unauthenticated HTML requests to `/login` and returns 401 JSON for
 * protected `/api/*` paths. Every protected route handler and page ALSO verifies
 * the session independently for defense in depth.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    pathname.startsWith("/_next/") ||
    pathname === "/favicon.ico"
  ) {
    return NextResponse.next();
  }

  let session = null;
  let configFailed = false;
  try {
    session = getSessionFromRequest(request);
  } catch {
    configFailed = true;
  }

  if (pathname === "/login") {
    if (!configFailed && session) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  if (PUBLIC_PATHS.has(pathname)) {
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/")) {
    if (configFailed) {
      return jsonError(
        500,
        "AUTH_CONFIG_ERROR",
        "Authentication service is not configured.",
      );
    }
    if (!session) {
      return jsonError(
        401,
        "UNAUTHORIZED",
        "Authentication required. Please sign in with your workspace PIN.",
      );
    }
    return NextResponse.next();
  }

  if (configFailed || !session) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
