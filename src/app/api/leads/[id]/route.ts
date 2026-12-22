import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import {
  DatabaseRpcError,
  fetchLeadDetail,
  updateLeadOptOut,
} from "@/lib/db/queries";
import { getSupabaseAdminClient } from "@/lib/db/supabase";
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

const UpdateOptOutSchema = z.object({
  isOptedOut: z.boolean(),
  optOutReason: z.string().trim().max(300).nullable().optional(),
});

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
    const client = getSupabaseAdminClient();
    const detail = await fetchLeadDetail(client, parsedId.data, new Date());
    if (!detail) {
      return jsonError(404, "LEAD_NOT_FOUND", "Lead was not found.");
    }
    return jsonNoStore(detail);
  } catch {
    return jsonError(
      500,
      "DATABASE_ERROR",
      "Unable to load lead details right now. Please retry.",
      { retryable: true },
    );
  }
}

export async function PATCH(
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

  const parsedBody = UpdateOptOutSchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return jsonError(
      400,
      "VALIDATION_ERROR",
      "Invalid opt-out update payload.",
      { fieldErrors: flattenZodFieldErrors(parsedBody.error.issues) },
    );
  }

  try {
    const client = getSupabaseAdminClient();
    const updated = await updateLeadOptOut(
      client,
      parsedId.data,
      parsedBody.data.isOptedOut,
      parsedBody.data.isOptedOut
        ? (parsedBody.data.optOutReason ?? "Opted out by telecaller")
        : null,
      new Date(),
    );

    if (!updated) {
      return jsonError(404, "LEAD_NOT_FOUND", "Lead was not found.");
    }

    return jsonNoStore({ lead: updated });
  } catch (error) {
    if (error instanceof DatabaseRpcError) {
      return jsonError(error.status, error.code, error.message, {
        retryable: error.retryable,
      });
    }
    return jsonError(
      500,
      "DATABASE_ERROR",
      "Unable to update contact preference right now. Please retry.",
      { retryable: true },
    );
  }
}
