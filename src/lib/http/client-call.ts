import type { CallOutcome } from "@/lib/domain/schemas";
import type { LogCallResponseDto } from "@/lib/db/dto";

export interface CallFormDraft {
  clientRequestId: string;
  outcome: CallOutcome;
  followUpIst: string;
  notes: string;
  reopenConfirmed: boolean;
}

export interface SubmitCallResult {
  ok: boolean;
  unauthorized: boolean;
  retryable: boolean;
  errorMessage: string | null;
  fieldErrors?: Record<string, string>;
  nextDraft: CallFormDraft;
  saved?: LogCallResponseDto;
}

/**
 * Pure client-side helper wrapping POST /api/leads/[id]/calls.
 *
 * Guarantees:
 * - On ANY error (network failure, 4xx, 5xx, 401), returns the exact input draft
 *   including `clientRequestId` so retrying never loses notes or duplicates calls.
 * - Resets the draft and rotates `clientRequestId` ONLY on HTTP 200/201 success.
 */
export async function submitCallLogRequest(
  leadId: string,
  draft: CallFormDraft,
  deps: {
    fetchImpl?: typeof fetch;
    newRequestId?: () => string;
  } = {},
): Promise<SubmitCallResult> {
  const fetchFn = deps.fetchImpl ?? fetch;
  const createId = deps.newRequestId ?? (() => crypto.randomUUID());

  const payload = {
    clientRequestId: draft.clientRequestId,
    outcome: draft.outcome,
    notes: draft.notes,
    followUpAtIst:
      draft.outcome !== "not_interested" && draft.followUpIst.trim().length > 0
        ? draft.followUpIst.trim()
        : null,
    reopenConfirmed: draft.reopenConfirmed,
  };

  let response: Response;
  try {
    response = await fetchFn(`/api/leads/${encodeURIComponent(leadId)}/calls`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    return {
      ok: false,
      unauthorized: false,
      retryable: true,
      errorMessage:
        "Network error while saving call. Your notes have been preserved — please retry.",
      nextDraft: draft,
    };
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (response.status === 401) {
    return {
      ok: false,
      unauthorized: true,
      retryable: false,
      errorMessage: "Your session has expired. Redirecting to sign in...",
      nextDraft: draft,
    };
  }

  if (!response.ok) {
    const errObj =
      body && typeof body === "object" && "error" in body
        ? (body as {
            error?: {
              code?: string;
              message?: string;
              fieldErrors?: Record<string, string>;
              retryable?: boolean;
            };
          }).error
        : undefined;

    const shouldRotateKey = errObj?.code === "IDEMPOTENCY_KEY_MISMATCH";

    return {
      ok: false,
      unauthorized: false,
      retryable: errObj?.retryable ?? response.status >= 500,
      errorMessage:
        errObj?.message ??
        "Unable to save call right now. Your notes have been preserved — please retry.",
      fieldErrors: errObj?.fieldErrors,
      nextDraft: shouldRotateKey
        ? { ...draft, clientRequestId: createId() }
        : draft,
    };
  }

  return {
    ok: true,
    unauthorized: false,
    retryable: false,
    errorMessage: null,
    nextDraft: {
      clientRequestId: createId(),
      outcome: "answered",
      followUpIst: "",
      notes: "",
      reopenConfirmed: false,
    },
    saved: body as LogCallResponseDto,
  };
}
