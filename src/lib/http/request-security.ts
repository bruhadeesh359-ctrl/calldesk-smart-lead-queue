import type { NextResponse } from "next/server";
import { jsonError } from "./errors";

const ALLOWED_FETCH_SITES = new Set(["same-origin", "none"]);

function resolveExpectedOrigin(request: Request): {
  origin: string;
  protocol: string;
  host: string;
} | null {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }

  const isVercel = Boolean(process.env.VERCEL);
  const forwardedProto = request.headers.get("x-forwarded-proto")?.trim().toLowerCase();
  const protocol =
    isVercel || forwardedProto === "https" ? "https:" : url.protocol;
  const hostHeader = request.headers.get("host")?.trim().toLowerCase();
  const host = hostHeader && hostHeader.length > 0 ? hostHeader : url.host.toLowerCase();

  return {
    origin: `${protocol}//${host}`,
    protocol,
    host,
  };
}

/**
 * Validates same-origin CSRF protections for cookie-authenticated mutations.
 *
 * - Rejects disallowed `Sec-Fetch-Site` values (only `same-origin` or `none`
 *   are accepted when present).
 * - When `Origin` is present, requires an exact scheme + host match against the
 *   application origin (rejects `null`, malformed URLs, HTTP downgrades, and
 *   cross-origin/subdomain origins).
 * - Leaves requests with neither header permitted for non-browser CLI/API clients
 *   (still protected by session cookie authentication).
 */
export function validateSameOriginRequest(
  request: Request,
): { ok: true } | { ok: false; response: NextResponse } {
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite && !ALLOWED_FETCH_SITES.has(fetchSite)) {
    return {
      ok: false,
      response: jsonError(
        403,
        "FORBIDDEN_ORIGIN",
        "Request origin is not permitted.",
      ),
    };
  }

  const originRaw = request.headers.get("origin");
  if (originRaw !== null) {
    const originHeader = originRaw.trim();
    if (originHeader === "" || originHeader === "null") {
      return {
        ok: false,
        response: jsonError(
          403,
          "FORBIDDEN_ORIGIN",
          "Request origin is not permitted.",
        ),
      };
    }

    let originUrl: URL;
    try {
      originUrl = new URL(originHeader);
    } catch {
      return {
        ok: false,
        response: jsonError(
          403,
          "FORBIDDEN_ORIGIN",
          "Request origin is not permitted.",
        ),
      };
    }

    const expected = resolveExpectedOrigin(request);
    if (
      !expected ||
      (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") ||
      originUrl.origin.toLowerCase() !== expected.origin
    ) {
      return {
        ok: false,
        response: jsonError(
          403,
          "FORBIDDEN_ORIGIN",
          "Request origin is not permitted.",
        ),
      };
    }
  }

  return { ok: true };
}

/**
 * Enforces `Content-Type: application/json` (ignoring parameters like charset)
 * on JSON mutation endpoints so simple cross-origin form/text requests fail closed.
 */
export function requireJsonContentType(
  request: Request,
): { ok: true } | { ok: false; response: NextResponse } {
  const contentType = request.headers.get("content-type");
  const mediaType = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";

  if (mediaType !== "application/json") {
    return {
      ok: false,
      response: jsonError(
        415,
        "UNSUPPORTED_MEDIA_TYPE",
        "Expected application/json request body.",
      ),
    };
  }

  return { ok: true };
}
