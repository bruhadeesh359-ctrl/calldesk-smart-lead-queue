import { z } from "zod";
import { verifyPin } from "@/lib/auth/pin";
import {
  checkLoginRateLimit,
  clearLoginAttempts,
  createSupabaseRateLimitStore,
  getClientIdentifier,
  hashClientKey,
  recordFailedLoginAttempt,
} from "@/lib/auth/rate-limit";
import {
  createSessionToken,
  setSessionCookie,
} from "@/lib/auth/session";
import { getSupabaseAdminClient } from "@/lib/db/supabase";
import { getAuthEnv } from "@/lib/env";
import {
  flattenZodFieldErrors,
  jsonError,
  jsonNoStore,
} from "@/lib/http/errors";
import {
  requireJsonContentType,
  validateSameOriginRequest,
} from "@/lib/http/request-security";

const LoginBodySchema = z.object({
  pin: z.string().min(1, "Enter your workspace PIN.").max(128),
});

export async function POST(request: Request) {
  const originCheck = validateSameOriginRequest(request);
  if (!originCheck.ok) {
    return originCheck.response;
  }

  const contentTypeCheck = requireJsonContentType(request);
  if (!contentTypeCheck.ok) {
    return contentTypeCheck.response;
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonError(400, "INVALID_JSON", "Invalid request payload.");
  }

  const parsed = LoginBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonError(400, "VALIDATION_ERROR", "Enter your workspace PIN.", {
      fieldErrors: flattenZodFieldErrors(parsed.error.issues),
    });
  }

  let authEnv: ReturnType<typeof getAuthEnv>;
  try {
    authEnv = getAuthEnv();
  } catch {
    return jsonError(
      500,
      "AUTH_CONFIG_ERROR",
      "Authentication service is not configured.",
    );
  }

  let store: ReturnType<typeof createSupabaseRateLimitStore>;
  try {
    store = createSupabaseRateLimitStore(getSupabaseAdminClient());
  } catch {
    return jsonError(
      503,
      "SERVICE_UNAVAILABLE",
      "Unable to verify sign-in right now. Please try again shortly.",
      { retryable: true },
    );
  }

  const clientKeyHash = hashClientKey(
    getClientIdentifier(request),
    authEnv.SESSION_SECRET,
  );

  const limitCheck = await checkLoginRateLimit(store, clientKeyHash);
  if (!limitCheck.allowed) {
    if (limitCheck.reason === "unavailable") {
      return jsonError(
        503,
        "RATE_LIMIT_UNAVAILABLE",
        "Unable to verify sign-in right now. Please try again shortly.",
        { retryable: true },
      );
    }
    return jsonError(
      429,
      "TOO_MANY_ATTEMPTS",
      `Too many incorrect PIN attempts. Please wait ${Math.ceil(limitCheck.retryAfterSeconds / 60)} minute(s) before trying again.`,
      {
        headers: { "Retry-After": String(limitCheck.retryAfterSeconds) },
        retryable: true,
      },
    );
  }

  const isPinValid = verifyPin(parsed.data.pin, authEnv.APP_PIN);
  if (!isPinValid) {
    try {
      const attemptResult = await recordFailedLoginAttempt(
        store,
        clientKeyHash,
      );
      if (attemptResult.locked) {
        return jsonError(
          429,
          "TOO_MANY_ATTEMPTS",
          `Too many incorrect PIN attempts. Please wait ${Math.ceil(attemptResult.retryAfterSeconds / 60)} minute(s) before trying again.`,
          {
            headers: {
              "Retry-After": String(attemptResult.retryAfterSeconds),
            },
            retryable: true,
          },
        );
      }
    } catch {
      return jsonError(
        503,
        "RATE_LIMIT_UNAVAILABLE",
        "Unable to verify sign-in right now. Please try again shortly.",
        { retryable: true },
      );
    }

    return jsonError(
      401,
      "INVALID_PIN",
      "Incorrect PIN. Please check your PIN and try again.",
    );
  }

  try {
    await clearLoginAttempts(store, clientKeyHash);
  } catch {
    return jsonError(
      503,
      "RATE_LIMIT_UNAVAILABLE",
      "Unable to complete sign-in right now. Please try again shortly.",
      { retryable: true },
    );
  }

  const session = createSessionToken(
    authEnv.SESSION_SECRET,
    authEnv.SESSION_TTL_HOURS,
  );
  const response = jsonNoStore({
    authenticated: true,
    expiresAt: session.expiresAt.toISOString(),
  });
  setSessionCookie(
    response,
    session.token,
    session.maxAgeSeconds,
    session.expiresAt,
  );
  return response;
}
