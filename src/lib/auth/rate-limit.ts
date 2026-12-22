import "server-only";
import { createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export const LOGIN_MAX_FAILED_ATTEMPTS = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

export interface AuthAttemptRow {
  key_hash: string;
  failed_count: number;
  window_start: string;
  locked_until: string | null;
}

export interface RateLimitStore {
  getAttempt(keyHash: string): Promise<AuthAttemptRow | null>;
  saveAttempt(row: AuthAttemptRow): Promise<void>;
  deleteAttempt(keyHash: string): Promise<void>;
}

export const SHARED_UNKNOWN_CLIENT_ID = "shared-unknown-client";

/**
 * Extracts a client identifier using ONLY a trusted platform proxy header.
 *
 * - On Vercel (`VERCEL` env set), trusts `x-vercel-forwarded-for` (first entry)
 *   and then `x-real-ip`, both of which are set by Vercel's edge network.
 * - Intentionally ignores generic `x-forwarded-for` so client-supplied headers
 *   cannot bypass rate limiting.
 * - Outside Vercel (e.g., local development or unconfigured reverse proxies),
 *   falls back to a single shared bucket rather than trusting spoofable headers.
 *
 * Raw IP addresses are never stored or logged; callers must pass the result
 * through `hashClientKey()`.
 */
export function getClientIdentifier(
  request: Request,
  options: { isVercel?: boolean } = {},
): string {
  const isVercel = options.isVercel ?? Boolean(process.env.VERCEL);
  if (!isVercel) {
    return SHARED_UNKNOWN_CLIENT_ID;
  }

  const vercelForwarded = request.headers.get("x-vercel-forwarded-for");
  if (vercelForwarded) {
    const first = vercelForwarded.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  return SHARED_UNKNOWN_CLIENT_ID;
}

/**
 * Produces a 64-char lowercase hex HMAC-SHA256 digest compatible with
 * `auth_attempts_key_hash_sha256` so raw client IPs are never persisted.
 */
export function hashClientKey(clientId: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(`login-attempt:${clientId}`, "utf8")
    .digest("hex");
}

export type RateLimitCheckResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number; reason: "locked" }
  | { allowed: false; reason: "unavailable" };

export async function checkLoginRateLimit(
  store: RateLimitStore,
  keyHash: string,
  nowMs: number = Date.now(),
): Promise<RateLimitCheckResult> {
  let row: AuthAttemptRow | null;
  try {
    row = await store.getAttempt(keyHash);
  } catch {
    return { allowed: false, reason: "unavailable" };
  }

  if (!row || !row.locked_until) {
    return { allowed: true };
  }

  const lockedUntilMs = Date.parse(row.locked_until);
  if (Number.isNaN(lockedUntilMs) || lockedUntilMs <= nowMs) {
    return { allowed: true };
  }

  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((lockedUntilMs - nowMs) / 1000),
  );
  return { allowed: false, retryAfterSeconds, reason: "locked" };
}

export async function recordFailedLoginAttempt(
  store: RateLimitStore,
  keyHash: string,
  nowMs: number = Date.now(),
): Promise<{ locked: boolean; retryAfterSeconds: number }> {
  const existing = await store.getAttempt(keyHash);
  const nowIso = new Date(nowMs).toISOString();

  const windowStartMs = existing ? Date.parse(existing.window_start) : NaN;
  const windowExpired =
    !existing ||
    Number.isNaN(windowStartMs) ||
    nowMs - windowStartMs >= LOGIN_WINDOW_MS ||
    (existing.locked_until !== null && Date.parse(existing.locked_until) <= nowMs);

  const nextCount = windowExpired ? 1 : existing.failed_count + 1;
  const nextWindowStart = windowExpired ? nowIso : existing.window_start;
  const shouldLock = nextCount >= LOGIN_MAX_FAILED_ATTEMPTS;
  const lockedUntilIso = shouldLock
    ? new Date(nowMs + LOGIN_LOCKOUT_MS).toISOString()
    : null;

  await store.saveAttempt({
    key_hash: keyHash,
    failed_count: nextCount,
    window_start: nextWindowStart,
    locked_until: lockedUntilIso,
  });

  return {
    locked: shouldLock,
    retryAfterSeconds: shouldLock ? Math.ceil(LOGIN_LOCKOUT_MS / 1000) : 0,
  };
}

export async function clearLoginAttempts(
  store: RateLimitStore,
  keyHash: string,
): Promise<void> {
  await store.deleteAttempt(keyHash);
}

export function createSupabaseRateLimitStore(
  client: SupabaseClient,
): RateLimitStore {
  return {
    async getAttempt(keyHash) {
      const { data, error } = await client
        .from("auth_attempts")
        .select("key_hash, failed_count, window_start, locked_until")
        .eq("key_hash", keyHash)
        .maybeSingle();
      if (error) {
        throw new Error(`auth_attempts read failed: ${error.code ?? "DB_ERROR"}`);
      }
      return data as AuthAttemptRow | null;
    },
    async saveAttempt(row) {
      const { error } = await client
        .from("auth_attempts")
        .upsert(row, { onConflict: "key_hash" });
      if (error) {
        throw new Error(`auth_attempts write failed: ${error.code ?? "DB_ERROR"}`);
      }
    },
    async deleteAttempt(keyHash) {
      const { error } = await client
        .from("auth_attempts")
        .delete()
        .eq("key_hash", keyHash);
      if (error) {
        throw new Error(`auth_attempts delete failed: ${error.code ?? "DB_ERROR"}`);
      }
    },
  };
}
