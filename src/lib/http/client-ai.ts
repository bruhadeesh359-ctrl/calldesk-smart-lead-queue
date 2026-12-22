import type {
  AiPreviewResponseDto,
  SaveAiReviewResponseDto,
} from "@/lib/ai/schemas";
import type { InterestLevel } from "@/lib/domain/schemas";
import {
  formatUtcToIstInputValue,
  tryParseIstInputToUtc,
} from "@/lib/domain/time";

export interface AiReviewDraft {
  preview: AiPreviewResponseDto;
  previewToken: string;
  summary: string;
  interestLevel: InterestLevel | null;
  nextAction: string;
  /** HTML datetime-local value in Asia/Kolkata (IST), or "" when unset. */
  followUpIst: string;
  /**
   * Preserves exact original UTC ISO string (including seconds/ms) when the
   * caller leaves the follow-up input untouched so approving without edits
   * never triggers a false `edited` status from minute truncation.
   */
  followUpTouched: boolean;
}

export function createAiReviewDraft(preview: AiPreviewResponseDto): AiReviewDraft {
  if (!preview.previewToken) {
    throw new Error("Preview response missing signed previewToken.");
  }
  const orig = preview.suggestion;
  return {
    preview,
    previewToken: preview.previewToken,
    summary: orig.summary,
    interestLevel:
      orig.interestLevel === "insufficient_evidence"
        ? null
        : orig.interestLevel,
    nextAction: orig.suggestedNextAction ?? "",
    followUpIst: orig.suggestedFollowUpAt
      ? formatUtcToIstInputValue(orig.suggestedFollowUpAt)
      : "",
    followUpTouched: false,
  };
}

export function resolveDraftFollowUpUtc(
  draft: AiReviewDraft,
): { ok: true; value: string | null } | { ok: false; message: string } {
  if (!draft.followUpTouched) {
    return {
      ok: true,
      value: draft.preview.suggestion.suggestedFollowUpAt
        ? new Date(
            Date.parse(draft.preview.suggestion.suggestedFollowUpAt),
          ).toISOString()
        : null,
    };
  }
  const trimmed = draft.followUpIst.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }
  const parsed = tryParseIstInputToUtc(trimmed);
  if (parsed === null) {
    return {
      ok: false,
      message: "Enter a valid IST follow-up date and time (or clear it).",
    };
  }
  return { ok: true, value: parsed };
}

export function computeDraftEditFlags(draft: AiReviewDraft): {
  summaryEdited: boolean;
  interestEdited: boolean;
  nextActionEdited: boolean;
  followUpEdited: boolean;
  anyEdited: boolean;
} {
  const orig = draft.preview.suggestion;
  const origInterest =
    orig.interestLevel === "insufficient_evidence" ? null : orig.interestLevel;
  const origAction = orig.suggestedNextAction ?? "";
  const origFollowUpUtc = orig.suggestedFollowUpAt
    ? new Date(Date.parse(orig.suggestedFollowUpAt)).toISOString()
    : null;

  const summaryEdited = draft.summary.trim() !== orig.summary;
  const interestEdited = draft.interestLevel !== origInterest;
  const nextActionEdited = draft.nextAction.trim() !== origAction;

  let followUpEdited = false;
  if (draft.followUpTouched) {
    const resolved = resolveDraftFollowUpUtc(draft);
    followUpEdited = !resolved.ok || resolved.value !== origFollowUpUtc;
  }

  return {
    summaryEdited,
    interestEdited,
    nextActionEdited,
    followUpEdited,
    anyEdited:
      summaryEdited || interestEdited || nextActionEdited || followUpEdited,
  };
}

export interface RequestAiPreviewResult {
  ok: boolean;
  unauthorized: boolean;
  retryable: boolean;
  errorMessage: string | null;
  preview?: AiPreviewResponseDto;
}

export async function requestAiPreview(
  leadId: string,
  callLogId?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<RequestAiPreviewResult> {
  let response: Response;
  try {
    response = await fetchImpl(
      `/api/leads/${encodeURIComponent(leadId)}/ai-suggestions/preview`,
      {
        method: "POST",
        headers: callLogId ? { "Content-Type": "application/json" } : undefined,
        body: callLogId ? JSON.stringify({ callLogId }) : undefined,
      },
    );
  } catch {
    return {
      ok: false,
      unauthorized: false,
      retryable: true,
      errorMessage:
        "Network error while generating AI suggestion. Please retry.",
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
    };
  }

  if (!response.ok) {
    const errObj =
      body && typeof body === "object" && "error" in body
        ? (body as { error?: { message?: string; retryable?: boolean } }).error
        : undefined;
    return {
      ok: false,
      unauthorized: false,
      retryable: errObj?.retryable ?? response.status >= 500,
      errorMessage:
        errObj?.message ??
        "Unable to generate AI suggestion right now. Please retry.",
    };
  }

  const dto = body as AiPreviewResponseDto;
  if (!dto?.previewToken || !dto?.suggestion) {
    return {
      ok: false,
      unauthorized: false,
      retryable: true,
      errorMessage: "Unexpected AI preview response. Please retry.",
    };
  }

  return {
    ok: true,
    unauthorized: false,
    retryable: false,
    errorMessage: null,
    preview: dto,
  };
}

export interface SubmitAiReviewResult {
  ok: boolean;
  unauthorized: boolean;
  retryable: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  /** Always preserves caller edits + previewToken on ANY failure. */
  preservedDraft: AiReviewDraft | null;
  saved?: SaveAiReviewResponseDto;
}

export async function submitAiReview(
  leadId: string,
  draft: AiReviewDraft,
  action: "approve" | "dismiss",
  fetchImpl: typeof fetch = fetch,
): Promise<SubmitAiReviewResult> {
  let payload: Record<string, unknown>;

  if (action === "dismiss") {
    payload = {
      previewToken: draft.previewToken,
      action: "dismiss",
      reviewedSummary: null,
      reviewedInterestLevel: null,
      reviewedNextAction: null,
      reviewedFollowUpAt: null,
    };
  } else {
    const summaryTrimmed = draft.summary.trim();
    if (summaryTrimmed.length === 0) {
      return {
        ok: false,
        unauthorized: false,
        retryable: false,
        errorCode: "VALIDATION_ERROR",
        errorMessage: "Reviewed summary is required before approving.",
        preservedDraft: draft,
      };
    }

    const followUp = resolveDraftFollowUpUtc(draft);
    if (!followUp.ok) {
      return {
        ok: false,
        unauthorized: false,
        retryable: false,
        errorCode: "INVALID_FOLLOW_UP",
        errorMessage: followUp.message,
        preservedDraft: draft,
      };
    }

    const actionTrimmed = draft.nextAction.trim();
    payload = {
      previewToken: draft.previewToken,
      action: "approve",
      reviewedSummary: summaryTrimmed,
      reviewedInterestLevel: draft.interestLevel,
      reviewedNextAction: actionTrimmed.length > 0 ? actionTrimmed : null,
      reviewedFollowUpAt: followUp.value,
    };
  }

  let response: Response;
  try {
    response = await fetchImpl(
      `/api/leads/${encodeURIComponent(leadId)}/ai-suggestions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
  } catch {
    return {
      ok: false,
      unauthorized: false,
      retryable: true,
      errorCode: "NETWORK_ERROR",
      errorMessage:
        "Network error while saving AI review. Your edits and preview token are preserved — please retry.",
      preservedDraft: draft,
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
      errorCode: "UNAUTHORIZED",
      errorMessage: "Your session has expired. Redirecting to sign in...",
      preservedDraft: draft,
    };
  }

  if (!response.ok) {
    const errObj =
      body && typeof body === "object" && "error" in body
        ? (body as {
            error?: { code?: string; message?: string; retryable?: boolean };
          }).error
        : undefined;
    return {
      ok: false,
      unauthorized: false,
      retryable: errObj?.retryable ?? response.status >= 500,
      errorCode: errObj?.code ?? "SAVE_FAILED",
      errorMessage:
        errObj?.message ??
        "Unable to save AI review right now. Your edits are preserved — please retry.",
      preservedDraft: draft,
    };
  }

  return {
    ok: true,
    unauthorized: false,
    retryable: false,
    errorCode: null,
    errorMessage: null,
    preservedDraft: null,
    saved: body as SaveAiReviewResponseDto,
  };
}
