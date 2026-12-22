import { z } from "zod";
import { AiServiceError } from "@/lib/ai/gemini-client";
import { createAiPreviewToken } from "@/lib/ai/preview-token";
import { generateCallSuggestionPreview } from "@/lib/ai/service";
import { requireSession } from "@/lib/auth/session";
import { getSupabaseAdminClient } from "@/lib/db/supabase";
import { CallOutcomeSchema, InterestLevelSchema } from "@/lib/domain/schemas";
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

const PreviewRequestBodySchema = z
  .object({
    callLogId: z.uuid().optional(),
  })
  .strict();

function normalizeUtcIso(value: string): string {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new Error("Invalid timestamp from database.");
  }
  return new Date(ms).toISOString();
}

/**
 * Generates a grounded, non-persisted AI analysis preview for a lead's call log.
 * Always retrieves call context server-side (never trusts client-supplied notes)
 * and never modifies official lead status or persists AI rows in Phase 4A.
 */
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

  const { id } = await context.params;
  const parsedId = LeadIdSchema.safeParse(id);
  if (!parsedId.success) {
    return jsonError(400, "INVALID_LEAD_ID", "Invalid lead identifier.");
  }

  let requestedCallLogId: string | undefined;
  const rawBodyText = await request.text();
  if (rawBodyText.trim().length > 0) {
    const contentTypeCheck = requireJsonContentType(request);
    if (!contentTypeCheck.ok) {
      return contentTypeCheck.response;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBodyText);
    } catch {
      return jsonError(400, "INVALID_JSON", "Invalid request payload.");
    }

    const parsedBody = PreviewRequestBodySchema.safeParse(parsedJson);
    if (!parsedBody.success) {
      return jsonError(
        400,
        "VALIDATION_ERROR",
        "Invalid preview request payload. Only optional callLogId is accepted.",
        { fieldErrors: flattenZodFieldErrors(parsedBody.error.issues) },
      );
    }
    requestedCallLogId = parsedBody.data.callLogId;
  }

  try {
    const supabase = getSupabaseAdminClient();

    // Data-minimized reads: fetch only fields required for context & grounding.
    const { data: leadRow, error: leadError } = await supabase
      .from("leads")
      .select("id, interest_level")
      .eq("id", parsedId.data)
      .maybeSingle();

    if (leadError) {
      return jsonError(
        500,
        "DATABASE_ERROR",
        "Unable to load lead context right now. Please retry.",
        { retryable: true },
      );
    }
    if (!leadRow) {
      return jsonError(404, "LEAD_NOT_FOUND", "Lead was not found.");
    }

    let callQuery = supabase
      .from("call_logs")
      .select("id, lead_id, outcome, notes, occurred_at")
      .eq("lead_id", parsedId.data);

    if (requestedCallLogId) {
      callQuery = callQuery.eq("id", requestedCallLogId);
    } else {
      callQuery = callQuery
        .order("occurred_at", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(1);
    }

    const { data: callRows, error: callError } = await callQuery;
    if (callError) {
      return jsonError(
        500,
        "DATABASE_ERROR",
        "Unable to load call context right now. Please retry.",
        { retryable: true },
      );
    }

    const targetCall = Array.isArray(callRows) ? callRows[0] : null;
    if (!targetCall) {
      return jsonError(
        404,
        "AI_NO_CALL_HISTORY",
        "No call history exists for this lead to analyze.",
      );
    }

    if (typeof targetCall.notes !== "string" || targetCall.notes.trim().length === 0) {
      return jsonError(
        400,
        "AI_EMPTY_NOTES",
        "AI analysis is unavailable when the call notes are empty.",
      );
    }

    const currentInterestLevel = InterestLevelSchema.nullable().parse(
      leadRow.interest_level,
    );
    const outcome = CallOutcomeSchema.parse(targetCall.outcome);
    const callOccurredAtUtc = normalizeUtcIso(String(targetCall.occurred_at));

    const preview = await generateCallSuggestionPreview(
      {
        leadId: parsedId.data,
        callLogId: String(targetCall.id),
      },
      {
        outcome,
        notes: targetCall.notes,
        callOccurredAtUtc,
        currentInterestLevel,
      },
    );

    const { SESSION_SECRET } = getAuthEnv();
    const signed = createAiPreviewToken(
      {
        sessionJti: auth.session.jti,
        preview,
      },
      SESSION_SECRET,
    );

    return jsonNoStore(
      {
        ...preview,
        previewToken: signed.token,
        previewExpiresAt: signed.expiresAt,
      },
      200,
    );
  } catch (error) {
    if (error instanceof AiServiceError) {
      return jsonError(error.httpStatus, error.code, error.message, {
        retryable: error.retryable,
      });
    }
    return jsonError(
      500,
      "AI_PREVIEW_ERROR",
      "Unable to generate AI suggestion right now. Please retry.",
      { retryable: true },
    );
  }
}
