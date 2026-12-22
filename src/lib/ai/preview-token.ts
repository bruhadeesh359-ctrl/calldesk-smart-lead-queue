import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { AiSourceModeSchema } from "@/lib/domain/schemas";
import {
  AiAnalysisOutputSchema,
  type AiPreviewResponseDto,
} from "./schemas";

export const PREVIEW_TOKEN_VERSION = 1;
export const PREVIEW_TOKEN_TTL_SECONDS = 30 * 60;

const MAX_CLOCK_SKEW_SECONDS = 60;
const CANONICAL_BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const PREVIEW_KEY_DOMAIN = "calldesk-ai-preview-signing-key-v1";

const PreviewTokenPayloadSchema = z
  .object({
    v: z.literal(PREVIEW_TOKEN_VERSION),
    jti: z.uuid(),
    sessionJti: z.string().min(8).max(128),
    leadId: z.uuid(),
    callLogId: z.uuid(),
    iat: z.number().int().positive(),
    exp: z.number().int().positive(),
    sourceMode: AiSourceModeSchema,
    modelName: z.string().trim().min(1).nullable(),
    promptVersion: z.string().trim().min(1),
    latencyMs: z.number().int().nonnegative(),
    suggestion: AiAnalysisOutputSchema,
    grounding: z
      .object({
        followUpDroppedUngrounded: z.boolean(),
        followUpNeedsManualTime: z.boolean(),
      })
      .strict(),
  })
  .strict();

export type AiPreviewTokenPayload = z.infer<typeof PreviewTokenPayloadSchema>;

/**
 * Derives a domain-separated signing key from `SESSION_SECRET` so AI preview
 * tokens can never be confused with session cookies.
 */
function derivePreviewSigningKey(sessionSecret: string): Buffer {
  return createHmac("sha256", sessionSecret)
    .update(PREVIEW_KEY_DOMAIN, "utf8")
    .digest();
}

function signSegment(encodedPayload: string, sessionSecret: string): Buffer {
  return createHmac("sha256", derivePreviewSigningKey(sessionSecret))
    .update(encodedPayload, "utf8")
    .digest();
}

export function createAiPreviewToken(
  params: {
    sessionJti: string;
    preview: Omit<AiPreviewResponseDto, "previewToken" | "previewExpiresAt">;
  },
  sessionSecret: string,
  nowMs: number = Date.now(),
  ttlSeconds: number = PREVIEW_TOKEN_TTL_SECONDS,
): { token: string; previewJti: string; expiresAt: string } {
  if (!sessionSecret || sessionSecret.length < 32) {
    throw new Error("SESSION_SECRET must be at least 32 characters.");
  }

  const iat = Math.floor(nowMs / 1000);
  const exp = iat + Math.max(60, Math.min(3600, Math.trunc(ttlSeconds)));
  const previewJti = randomUUID();

  const payload = PreviewTokenPayloadSchema.parse({
    v: PREVIEW_TOKEN_VERSION,
    jti: previewJti,
    sessionJti: params.sessionJti,
    leadId: params.preview.leadId,
    callLogId: params.preview.callLogId,
    iat,
    exp,
    sourceMode: params.preview.sourceMode,
    modelName: params.preview.modelName,
    promptVersion: params.preview.promptVersion,
    latencyMs: params.preview.latencyMs,
    suggestion: params.preview.suggestion,
    grounding: {
      followUpDroppedUngrounded:
        params.preview.grounding.followUpDroppedReason === "UNGROUNDED_EVIDENCE",
      followUpNeedsManualTime: params.preview.grounding.followUpNeedsManualTime,
    },
  });

  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = signSegment(encodedPayload, sessionSecret).toString(
    "base64url",
  );

  return {
    token: `${encodedPayload}.${signature}`,
    previewJti,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export type VerifyPreviewTokenResult =
  | { ok: true; payload: AiPreviewTokenPayload }
  | {
      ok: false;
      code:
        | "PREVIEW_TOKEN_INVALID"
        | "PREVIEW_TOKEN_EXPIRED"
        | "PREVIEW_TOKEN_WRONG_SESSION"
        | "PREVIEW_TOKEN_WRONG_LEAD";
      status: number;
      message: string;
    };

/**
 * Verifies canonical Base64URL encoding, HMAC-SHA256 signature (timing-safe),
 * expiry, authenticated session binding, and target lead binding.
 */
export function verifyAiPreviewToken(
  token: string | undefined | null,
  options: {
    sessionSecret: string;
    expectedSessionJti: string;
    expectedLeadId: string;
    nowMs?: number;
  },
): VerifyPreviewTokenResult {
  const invalid = (): VerifyPreviewTokenResult => ({
    ok: false,
    code: "PREVIEW_TOKEN_INVALID",
    status: 400,
    message:
      "AI preview token is invalid or modified. Generate a fresh suggestion to continue.",
  });

  if (
    !token ||
    !options.sessionSecret ||
    options.sessionSecret.length < 32
  ) {
    return invalid();
  }

  const parts = token.split(".");
  if (parts.length !== 2) {
    return invalid();
  }

  const encodedPayload = parts[0];
  const encodedSignature = parts[1];
  if (
    !encodedPayload ||
    !encodedSignature ||
    !CANONICAL_BASE64URL_PATTERN.test(encodedPayload) ||
    !CANONICAL_BASE64URL_PATTERN.test(encodedSignature)
  ) {
    return invalid();
  }

  let providedSig: Buffer;
  let payloadBuf: Buffer;
  try {
    providedSig = Buffer.from(encodedSignature, "base64url");
    payloadBuf = Buffer.from(encodedPayload, "base64url");
  } catch {
    return invalid();
  }

  if (
    providedSig.toString("base64url") !== encodedSignature ||
    payloadBuf.toString("base64url") !== encodedPayload
  ) {
    return invalid();
  }

  const expectedSig = signSegment(encodedPayload, options.sessionSecret);
  if (
    providedSig.length !== expectedSig.length ||
    !timingSafeEqual(providedSig, expectedSig)
  ) {
    return invalid();
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(payloadBuf.toString("utf8"));
  } catch {
    return invalid();
  }

  const parsed = PreviewTokenPayloadSchema.safeParse(rawJson);
  if (!parsed.success) {
    return invalid();
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (parsed.data.exp <= parsed.data.iat || parsed.data.iat > nowSec + MAX_CLOCK_SKEW_SECONDS) {
    return invalid();
  }

  if (parsed.data.exp <= nowSec) {
    return {
      ok: false,
      code: "PREVIEW_TOKEN_EXPIRED",
      status: 400,
      message:
        "This AI preview expired (30-minute limit). Copy any edits you want to keep and generate a new suggestion.",
    };
  }

  if (parsed.data.sessionJti !== options.expectedSessionJti) {
    return {
      ok: false,
      code: "PREVIEW_TOKEN_WRONG_SESSION",
      status: 403,
      message:
        "This AI preview belongs to a different sign-in session. Generate a fresh suggestion.",
    };
  }

  if (parsed.data.leadId !== options.expectedLeadId) {
    return {
      ok: false,
      code: "PREVIEW_TOKEN_WRONG_LEAD",
      status: 403,
      message:
        "This AI preview does not belong to the selected lead.",
    };
  }

  return { ok: true, payload: parsed.data };
}
