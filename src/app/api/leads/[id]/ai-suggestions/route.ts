import { z } from "zod";
import { verifyAiPreviewToken } from "@/lib/ai/preview-token";
import { SaveAiReviewInputSchema } from "@/lib/ai/schemas";
import { requireSession } from "@/lib/auth/session";
import {
  DatabaseRpcError,
  fetchAiSuggestionsForLead,
  saveReviewedAiSuggestionViaRpc,
} from "@/lib/db/queries";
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

const LeadIdSchema = z.uuid();

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = requireSession(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  const parsedId = LeadIdSchema.safeParse(id);
  if (!parsedId.success) {
    return jsonError(400, "INVALID_LEAD_ID", "Invalid lead identifier.");
  }

  try {
    const supabase = getSupabaseAdminClient();
    const suggestions = await fetchAiSuggestionsForLead(supabase, parsedId.data);
    if (suggestions === null) {
      return jsonError(404, "LEAD_NOT_FOUND", "Lead was not found.");
    }
    return jsonNoStore({
      leadId: parsedId.data,
      suggestions,
    });
  } catch {
    return jsonError(
      500,
      "DATABASE_ERROR",
      "Unable to load AI suggestions right now. Please retry.",
      { retryable: true },
    );
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const originCheck = validateSameOriginRequest(request);
  if (!originCheck.ok) {
    return originCheck.response;
  }

  const auth = requireSession(request);
  if (!auth.ok) {
    return auth.response;
  }

  const contentTypeCheck = requireJsonContentType(request);
  if (!contentTypeCheck.ok) {
    return contentTypeCheck.response;
  }

  const { id } = await context.params;
  const parsedId = LeadIdSchema.safeParse(id);
  if (!parsedId.success) {
    return jsonError(400, "INVALID_LEAD_ID", "Invalid lead identifier.");
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonError(400, "INVALID_JSON", "Invalid request payload.");
  }

  const parsedInput = SaveAiReviewInputSchema.safeParse(rawBody);
  if (!parsedInput.success) {
    const firstMessage =
      parsedInput.error.issues[0]?.message ?? "Invalid AI review payload.";
    return jsonError(400, "VALIDATION_ERROR", firstMessage, {
      fieldErrors: flattenZodFieldErrors(parsedInput.error.issues),
    });
  }

  let sessionSecret: string;
  try {
    sessionSecret = getAuthEnv().SESSION_SECRET;
  } catch {
    return jsonError(
      500,
      "AUTH_CONFIG_ERROR",
      "Authentication service is not configured.",
    );
  }

  const verifiedToken = verifyAiPreviewToken(parsedInput.data.previewToken, {
    sessionSecret,
    expectedSessionJti: auth.session.jti,
    expectedLeadId: parsedId.data,
  });
  if (!verifiedToken.ok) {
    return jsonError(
      verifiedToken.status,
      verifiedToken.code,
      verifiedToken.message,
      { retryable: false },
    );
  }

  try {
    const supabase = getSupabaseAdminClient();
    const saved = await saveReviewedAiSuggestionViaRpc(
      supabase,
      verifiedToken.payload,
      parsedInput.data,
    );
    return jsonNoStore(saved, saved.idempotentReplay ? 200 : 201);
  } catch (error) {
    if (error instanceof DatabaseRpcError) {
      return jsonError(error.status, error.code, error.message, {
        retryable: error.retryable,
      });
    }
    return jsonError(
      500,
      "DATABASE_ERROR",
      "Unable to save AI review right now. Your edits have been preserved — please retry.",
      { retryable: true },
    );
  }
}
