import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthEnv } from "@/lib/env";
import { jsonError } from "@/lib/http/errors";

export const SESSION_VERSION = 1;
export const SESSION_SUBJECT = "telecaller";

const MAX_CLOCK_SKEW_SECONDS = 60;
const CANONICAL_BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

const SessionPayloadSchema = z.object({
  v: z.literal(SESSION_VERSION),
  sub: z.literal(SESSION_SUBJECT),
  iat: z.number().int().positive(),
  exp: z.number().int().positive(),
  jti: z.string().min(8).max(128),
});

export type SessionPayload = z.infer<typeof SessionPayloadSchema>;

export function isProductionCookie(): boolean {
  return process.env.NODE_ENV === "production";
}

export function getSessionCookieName(
  isProd: boolean = isProductionCookie(),
): string {
  return isProd ? "__Host-calldesk_session" : "calldesk_session";
}

function signEncodedPayload(encodedPayload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(encodedPayload, "utf8").digest();
}

export interface CreatedSession {
  token: string;
  payload: SessionPayload;
  maxAgeSeconds: number;
  expiresAt: Date;
}

export function createSessionToken(
  secret: string,
  ttlHours: number,
  nowMs: number = Date.now(),
): CreatedSession {
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET must be at least 32 characters.");
  }
  const safeTtlHours = Math.min(24, Math.max(1, Math.trunc(ttlHours)));
  const iat = Math.floor(nowMs / 1000);
  const maxAgeSeconds = safeTtlHours * 3600;
  const exp = iat + maxAgeSeconds;

  const payload: SessionPayload = {
    v: SESSION_VERSION,
    sub: SESSION_SUBJECT,
    iat,
    exp,
    jti: randomUUID(),
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = signEncodedPayload(encodedPayload, secret).toString(
    "base64url",
  );

  return {
    token: `${encodedPayload}.${signature}`,
    payload,
    maxAgeSeconds,
    expiresAt: new Date(exp * 1000),
  };
}

/**
 * Verifies an HMAC-SHA256 signed session token using constant-time comparison.
 * Returns null for tampered signatures, expired tokens, malformed inputs, or
 * unsupported session versions.
 */
export function verifySessionToken(
  token: string | undefined | null,
  secret: string,
  nowMs: number = Date.now(),
): SessionPayload | null {
  if (!token || !secret || secret.length < 32) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 2) {
    return null;
  }
  const encodedPayload = parts[0];
  const encodedSignature = parts[1];
  if (
    !encodedPayload ||
    !encodedSignature ||
    !CANONICAL_BASE64URL_PATTERN.test(encodedPayload) ||
    !CANONICAL_BASE64URL_PATTERN.test(encodedSignature)
  ) {
    return null;
  }

  let providedSig: Buffer;
  let payloadBuffer: Buffer;
  try {
    providedSig = Buffer.from(encodedSignature, "base64url");
    payloadBuffer = Buffer.from(encodedPayload, "base64url");
  } catch {
    return null;
  }
  if (
    providedSig.toString("base64url") !== encodedSignature ||
    payloadBuffer.toString("base64url") !== encodedPayload
  ) {
    return null;
  }
  const expectedSig = signEncodedPayload(encodedPayload, secret);
  if (
    providedSig.length !== expectedSig.length ||
    !timingSafeEqual(providedSig, expectedSig)
  ) {
    return null;
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(payloadBuffer.toString("utf8"));
  } catch {
    return null;
  }

  const parsed = SessionPayloadSchema.safeParse(rawJson);
  if (!parsed.success) {
    return null;
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (parsed.data.exp <= nowSec) {
    return null;
  }
  if (parsed.data.iat > nowSec + MAX_CLOCK_SKEW_SECONDS) {
    return null;
  }
  if (parsed.data.exp <= parsed.data.iat) {
    return null;
  }

  return parsed.data;
}

function readCookieFromHeader(
  cookieHeader: string | null,
  cookieName: string,
): string | undefined {
  if (!cookieHeader) return undefined;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = pair.slice(0, eqIndex).trim();
    if (name === cookieName) {
      return pair.slice(eqIndex + 1).trim();
    }
  }
  return undefined;
}

export function getSessionFromRequest(
  request: Request,
  nowMs: number = Date.now(),
): SessionPayload | null {
  const { SESSION_SECRET } = getAuthEnv();
  const token = readCookieFromHeader(
    request.headers.get("cookie"),
    getSessionCookieName(),
  );
  return verifySessionToken(token, SESSION_SECRET, nowMs);
}

export async function getSessionFromCookies(
  nowMs: number = Date.now(),
): Promise<SessionPayload | null> {
  const { SESSION_SECRET } = getAuthEnv();
  const cookieStore = await cookies();
  const token = cookieStore.get(getSessionCookieName())?.value;
  return verifySessionToken(token, SESSION_SECRET, nowMs);
}

export function setSessionCookie(
  response: NextResponse,
  token: string,
  maxAgeSeconds: number,
  expiresAt: Date,
  isProd: boolean = isProductionCookie(),
): void {
  response.cookies.set({
    name: getSessionCookieName(isProd),
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: maxAgeSeconds,
    expires: expiresAt,
  });
}

export function clearSessionCookie(
  response: NextResponse,
  isProd: boolean = isProductionCookie(),
): void {
  response.cookies.set({
    name: getSessionCookieName(isProd),
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
}

/**
 * Defense-in-depth route guard. Fails closed with 500 if auth env is missing
 * and 401 when the session cookie is missing, invalid, or expired.
 */
export function requireSession(
  request: Request,
): { ok: true; session: SessionPayload } | { ok: false; response: NextResponse } {
  let session: SessionPayload | null;
  try {
    session = getSessionFromRequest(request);
  } catch {
    return {
      ok: false,
      response: jsonError(
        500,
        "AUTH_CONFIG_ERROR",
        "Authentication service is not configured.",
      ),
    };
  }

  if (!session) {
    return {
      ok: false,
      response: jsonError(
        401,
        "UNAUTHORIZED",
        "Authentication required. Please sign in with your workspace PIN.",
      ),
    };
  }

  return { ok: true, session };
}
