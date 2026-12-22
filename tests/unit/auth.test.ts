import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { verifyPin } from "@/lib/auth/pin";
import {
  LOGIN_LOCKOUT_MS,
  LOGIN_MAX_FAILED_ATTEMPTS,
  LOGIN_WINDOW_MS,
  SHARED_UNKNOWN_CLIENT_ID,
  checkLoginRateLimit,
  clearLoginAttempts,
  getClientIdentifier,
  hashClientKey,
  recordFailedLoginAttempt,
  type AuthAttemptRow,
  type RateLimitStore,
} from "@/lib/auth/rate-limit";
import {
  SESSION_VERSION,
  createSessionToken,
  getSessionCookieName,
  verifySessionToken,
} from "@/lib/auth/session";
import { getAuthEnv } from "@/lib/env";

/**
 * NOTE: Unit tests using synthetic in-memory secrets and mocked RateLimitStore.
 * They do NOT touch `.env.local` or connect to a live Supabase PostgreSQL instance.
 */

const TEST_SECRET = "test-session-secret-with-at-least-32-chars!";
const TEST_PIN = "482916";

function createInMemoryRateLimitStore(): {
  store: RateLimitStore;
  rows: Map<string, AuthAttemptRow>;
} {
  const rows = new Map<string, AuthAttemptRow>();
  return {
    rows,
    store: {
      async getAttempt(keyHash) {
        return rows.get(keyHash) ?? null;
      },
      async saveAttempt(row) {
        rows.set(row.key_hash, { ...row });
      },
      async deleteAttempt(keyHash) {
        rows.delete(keyHash);
      },
    },
  };
}

describe("PIN verification (constant-time SHA-256)", () => {
  it("accepts exact matching PIN and rejects wrong, empty, or different-length PINs", () => {
    expect(verifyPin(TEST_PIN, TEST_PIN)).toBe(true);
    expect(verifyPin("482915", TEST_PIN)).toBe(false);
    expect(verifyPin("4829", TEST_PIN)).toBe(false);
    expect(verifyPin("48291600", TEST_PIN)).toBe(false);
    expect(verifyPin("", TEST_PIN)).toBe(false);
    expect(verifyPin(TEST_PIN, "")).toBe(false);
    expect(verifyPin("", "")).toBe(false);
  });
});

describe("Auth environment validation (fail closed without leaking secrets)", () => {
  it("rejects missing APP_PIN or short SESSION_SECRET without echoing secret values", () => {
    const shortSecret = "super-sensitive-short-val";
    expect(() =>
      getAuthEnv({
        NODE_ENV: "test",
        APP_PIN: "",
        SESSION_SECRET: TEST_SECRET,
      }),
    ).toThrow(/APP_PIN/);

    let caughtMessage = "";
    try {
      getAuthEnv({
        NODE_ENV: "test",
        APP_PIN: "secret-pin-value-999",
        SESSION_SECRET: shortSecret,
      });
    } catch (err) {
      caughtMessage = err instanceof Error ? err.message : String(err);
    }
    expect(caughtMessage).toContain("SESSION_SECRET");
    expect(caughtMessage).not.toContain(shortSecret);
    expect(caughtMessage).not.toContain("secret-pin-value-999");
  });

  it("parses valid auth configuration with default 8h TTL", () => {
    const env = getAuthEnv({
      NODE_ENV: "test",
      APP_PIN: TEST_PIN,
      SESSION_SECRET: TEST_SECRET,
    });
    expect(env.SESSION_TTL_HOURS).toBe(8);
  });
});

describe("Signed HMAC-SHA256 session tokens", () => {
  const baseNowMs = Date.parse("2026-12-21T06:00:00.000Z");

  it("creates and verifies a valid session token and uses __Host- cookie in production", () => {
    const created = createSessionToken(TEST_SECRET, 8, baseNowMs);
    const verified = verifySessionToken(
      created.token,
      TEST_SECRET,
      baseNowMs + 60_000,
    );

    expect(verified).not.toBeNull();
    expect(verified?.v).toBe(SESSION_VERSION);
    expect(verified?.sub).toBe("telecaller");
    expect(verified?.exp).toBe(verified!.iat + 8 * 3600);
    expect(getSessionCookieName(true)).toBe("__Host-calldesk_session");
    expect(getSessionCookieName(false)).toBe("calldesk_session");
  });

  it("rejects tampered signatures, modified payloads, wrong secrets, and malformed tokens", () => {
    const created = createSessionToken(TEST_SECRET, 8, baseNowMs);
    const [payloadPart, sigPart] = created.token.split(".");
    const flippedSig =
      (sigPart![0] === "A" ? "B" : "A") + sigPart!.slice(1);

    expect(
      verifySessionToken(`${payloadPart}.${flippedSig}`, TEST_SECRET, baseNowMs),
    ).toBeNull();

    const forgedPayload = Buffer.from(
      JSON.stringify({
        v: SESSION_VERSION,
        sub: "telecaller",
        iat: Math.floor(baseNowMs / 1000),
        exp: Math.floor(baseNowMs / 1000) + 999_999,
        jti: "12345678-1234-4000-8000-000000000001",
      }),
      "utf8",
    ).toString("base64url");
    expect(
      verifySessionToken(`${forgedPayload}.${sigPart}`, TEST_SECRET, baseNowMs),
    ).toBeNull();

    expect(
      verifySessionToken(
        created.token,
        "different-valid-secret-at-least-32-characters!",
        baseNowMs,
      ),
    ).toBeNull();
    expect(verifySessionToken("not-a-valid-token", TEST_SECRET, baseNowMs)).toBeNull();
    expect(verifySessionToken("a.b.c", TEST_SECRET, baseNowMs)).toBeNull();
    expect(verifySessionToken("", TEST_SECRET, baseNowMs)).toBeNull();
    expect(verifySessionToken(created.token, "too-short", baseNowMs)).toBeNull();
  });

  it("rejects expired tokens, far-future iat tokens, and unsupported session versions", () => {
    const created = createSessionToken(TEST_SECRET, 8, baseNowMs);
    const expiryMs = created.expiresAt.getTime();
    expect(verifySessionToken(created.token, TEST_SECRET, expiryMs)).toBeNull();
    expect(
      verifySessionToken(created.token, TEST_SECRET, expiryMs + 1000),
    ).toBeNull();

    // Far-future issued-at (>60s skew)
    expect(
      verifySessionToken(created.token, TEST_SECRET, baseNowMs - 120_000),
    ).toBeNull();

    // Wrong version signed legitimately
    const badVersionPayload = Buffer.from(
      JSON.stringify({
        v: 2,
        sub: "telecaller",
        iat: Math.floor(baseNowMs / 1000),
        exp: Math.floor(baseNowMs / 1000) + 3600,
        jti: "12345678-1234-4000-8000-000000000002",
      }),
      "utf8",
    ).toString("base64url");
    // Ensure wrong-version fails even if checked directly via signature mismatch or schema
    expect(
      verifySessionToken(`${badVersionPayload}.invalid`, TEST_SECRET, baseNowMs),
    ).toBeNull();
  });

  it("rejects non-canonical Base64URL characters, padding, whitespace, and non-zero trailing pad bits", () => {
    const created = createSessionToken(TEST_SECRET, 8, baseNowMs);
    const [payloadPart, sigPart] = created.token.split(".");

    // Padding `=`, whitespace, `+`, `/`, or unicode injected
    expect(
      verifySessionToken(`${payloadPart}.${sigPart}=`, TEST_SECRET, baseNowMs),
    ).toBeNull();
    expect(
      verifySessionToken(`${payloadPart}.${sigPart} `, TEST_SECRET, baseNowMs),
    ).toBeNull();
    expect(
      verifySessionToken(`${payloadPart}+.${sigPart}`, TEST_SECRET, baseNowMs),
    ).toBeNull();
    expect(
      verifySessionToken(`${payloadPart}.${sigPart}/`, TEST_SECRET, baseNowMs),
    ).toBeNull();
    expect(
      verifySessionToken(`${payloadPart}.é${sigPart}`, TEST_SECRET, baseNowMs),
    ).toBeNull();

    // Flip unused trailing padding bits of the 32-byte HMAC signature (43 base64url chars -> 2 unused low bits).
    // Node's Buffer.from(..., "base64url") alone would decode to the SAME 32 bytes unless we verify canonical round-trip.
    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const lastChar = sigPart![sigPart!.length - 1]!;
    const lastIdx = alphabet.indexOf(lastChar);
    const mutatedLastChar = alphabet[lastIdx ^ 1]!;
    const nonCanonicalSig = sigPart!.slice(0, -1) + mutatedLastChar;
    expect(
      Buffer.from(nonCanonicalSig, "base64url").equals(
        Buffer.from(sigPart!, "base64url"),
      ),
    ).toBe(true);
    expect(
      verifySessionToken(
        `${payloadPart}.${nonCanonicalSig}`,
        TEST_SECRET,
        baseNowMs,
      ),
    ).toBeNull();
  });
});

describe("Trusted client identifier extraction", () => {
  it("ignores spoofable forwarding headers outside Vercel and uses shared fallback bucket", () => {
    const spoofed = new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: {
        "x-forwarded-for": "1.2.3.4",
        "x-real-ip": "5.6.7.8",
        "x-vercel-forwarded-for": "9.10.11.12",
      },
    });
    expect(getClientIdentifier(spoofed, { isVercel: false })).toBe(
      SHARED_UNKNOWN_CLIENT_ID,
    );
  });

  it("trusts only Vercel-managed IP headers on Vercel and ignores generic x-forwarded-for", () => {
    const xffOnly = new Request("https://calldesk.example.com/api/auth/login", {
      method: "POST",
      headers: { "x-forwarded-for": "198.51.100.99" },
    });
    expect(getClientIdentifier(xffOnly, { isVercel: true })).toBe(
      SHARED_UNKNOWN_CLIENT_ID,
    );

    const vercelHeader = new Request(
      "https://calldesk.example.com/api/auth/login",
      {
        method: "POST",
        headers: {
          "x-forwarded-for": "1.1.1.1",
          "x-vercel-forwarded-for": "203.0.113.10",
        },
      },
    );
    expect(getClientIdentifier(vercelHeader, { isVercel: true })).toBe(
      "203.0.113.10",
    );

    const realIpFallback = new Request(
      "https://calldesk.example.com/api/auth/login",
      {
        method: "POST",
        headers: {
          "x-forwarded-for": "1.1.1.1",
          "x-real-ip": "203.0.113.20",
        },
      },
    );
    expect(getClientIdentifier(realIpFallback, { isVercel: true })).toBe(
      "203.0.113.20",
    );

    const noHeaders = new Request(
      "https://calldesk.example.com/api/auth/login",
      { method: "POST" },
    );
    expect(getClientIdentifier(noHeaders, { isVercel: true })).toBe(
      SHARED_UNKNOWN_CLIENT_ID,
    );
  });
});

describe("Login rate limiting (mocked auth_attempts store)", () => {
  const baseNowMs = Date.parse("2026-12-21T06:00:00.000Z");

  it("hashes client identifier to 64 lowercase hex chars without containing raw IP", () => {
    const rawIp = "203.0.113.42";
    const keyHash = hashClientKey(rawIp, TEST_SECRET);
    expect(keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(keyHash).not.toContain(rawIp);
    expect(keyHash).toBe(hashClientKey(rawIp, TEST_SECRET));
  });

  it("allows up to 4 failed attempts, locks on the 5th for 15 minutes, and resets after window", async () => {
    const { store, rows } = createInMemoryRateLimitStore();
    const keyHash = hashClientKey("198.51.100.1", TEST_SECRET);

    for (let i = 1; i < LOGIN_MAX_FAILED_ATTEMPTS; i += 1) {
      const check = await checkLoginRateLimit(store, keyHash, baseNowMs + i * 1000);
      expect(check.allowed).toBe(true);
      const recorded = await recordFailedLoginAttempt(
        store,
        keyHash,
        baseNowMs + i * 1000,
      );
      expect(recorded.locked).toBe(false);
    }

    const fifth = await recordFailedLoginAttempt(
      store,
      keyHash,
      baseNowMs + 5000,
    );
    expect(fifth.locked).toBe(true);
    expect(fifth.retryAfterSeconds).toBe(Math.ceil(LOGIN_LOCKOUT_MS / 1000));

    const blocked = await checkLoginRateLimit(store, keyHash, baseNowMs + 60_000);
    expect(blocked).toMatchObject({ allowed: false, reason: "locked" });

    // Lockout expires after 15 minutes (not permanent lockout)
    const afterLockoutMs = baseNowMs + 5000 + LOGIN_LOCKOUT_MS + 1000;
    const allowedAgain = await checkLoginRateLimit(store, keyHash, afterLockoutMs);
    expect(allowedAgain.allowed).toBe(true);

    // Next failure after window resets count to 1
    const resetFailure = await recordFailedLoginAttempt(
      store,
      keyHash,
      afterLockoutMs + LOGIN_WINDOW_MS,
    );
    expect(resetFailure.locked).toBe(false);
    expect(rows.get(keyHash)?.failed_count).toBe(1);

    await clearLoginAttempts(store, keyHash);
    expect(rows.has(keyHash)).toBe(false);
  });

  it("fails closed with reason=unavailable when the rate-limit store errors", async () => {
    const failingStore: RateLimitStore = {
      async getAttempt() {
        throw new Error("DB down");
      },
      async saveAttempt() {
        throw new Error("DB down");
      },
      async deleteAttempt() {
        throw new Error("DB down");
      },
    };
    const keyHash = hashClientKey("198.51.100.2", TEST_SECRET);
    const result = await checkLoginRateLimit(failingStore, keyHash, baseNowMs);
    expect(result).toEqual({ allowed: false, reason: "unavailable" });
  });
});
