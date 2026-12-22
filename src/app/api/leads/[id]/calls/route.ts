import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { DatabaseRpcError, logCallViaRpc } from "@/lib/db/queries";
import { getSupabaseAdminClient } from "@/lib/db/supabase";
import { LogCallInputSchema } from "@/lib/domain/schemas";
import { parseIstInputToUtc } from "@/lib/domain/time";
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

  const parsedInput = LogCallInputSchema.safeParse(rawBody);
  if (!parsedInput.success) {
    const firstMessage =
      parsedInput.error.issues[0]?.message ?? "Invalid call log input.";
    return jsonError(400, "VALIDATION_ERROR", firstMessage, {
      fieldErrors: flattenZodFieldErrors(parsedInput.error.issues),
    });
  }

  let requestedFollowUpAtUtc: string | null = null;
  if (
    parsedInput.data.followUpAtIst !== undefined &&
    parsedInput.data.followUpAtIst !== null
  ) {
    try {
      requestedFollowUpAtUtc = parseIstInputToUtc(
        parsedInput.data.followUpAtIst,
      );
    } catch {
      return jsonError(
        400,
        "INVALID_FOLLOW_UP",
        "Enter a valid IST date and time (YYYY-MM-DDTHH:mm).",
      );
    }
    // Defer the strictly-future check to PostgreSQL `log_call_and_update_lead`
    // so idempotent replays are resolved BEFORE checking clock_timestamp().
  }

  try {
    const client = getSupabaseAdminClient();
    const result = await logCallViaRpc(client, {
      leadId: parsedId.data,
      clientRequestId: parsedInput.data.clientRequestId,
      outcome: parsedInput.data.outcome,
      notes: parsedInput.data.notes,
      requestedFollowUpAtUtc,
      reopenConfirmed: parsedInput.data.reopenConfirmed ?? false,
    });

    return jsonNoStore(result, result.idempotentReplay ? 200 : 201);
  } catch (error) {
    if (error instanceof DatabaseRpcError) {
      return jsonError(error.status, error.code, error.message, {
        retryable: error.retryable,
      });
    }
    return jsonError(
      500,
      "DATABASE_ERROR",
      "Unable to save call right now. Your notes have been preserved — please retry.",
      { retryable: true },
    );
  }
}
