import {
  MAX_CALL_NOTES_LENGTH,
  type CallOutcome,
  type InterestLevel,
  type LeadRecord,
  type LeadStatus,
} from "./schemas";
import {
  isValidUtcTimestamp,
  toUtcIsoString,
  type UtcTimestamp,
} from "./time";

export type TransitionErrorCode =
  | "LEAD_OPTED_OUT"
  | "LEAD_NOT_INTERESTED_REOPEN_REQUIRED"
  | "INVALID_NOTES"
  | "FOLLOW_UP_REQUIRED"
  | "FOLLOW_UP_NOT_ALLOWED"
  | "FOLLOW_UP_NOT_IN_FUTURE"
  | "INVALID_TIMESTAMP"
  | "AI_TARGET_INELIGIBLE";

export type TransitionResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: TransitionErrorCode; message: string };

export interface CallTransitionInput {
  outcome: CallOutcome;
  notes: string;
  followUpAtUtc: UtcTimestamp | null;
  reopenConfirmed?: boolean;
}

export interface CallTransitionOutput {
  lead: LeadRecord;
  callLogDraft: {
    leadId: string;
    outcome: CallOutcome;
    notes: string;
    requestedFollowUpAt: UtcTimestamp | null;
    occurredAt: UtcTimestamp;
  };
}

function validateFollowUp(
  followUpAtUtc: string | null,
  occurredAtMs: number,
  outcome: CallOutcome,
): TransitionResult<UtcTimestamp | null> {
  if (outcome === "not_interested") {
    if (followUpAtUtc !== null) {
      return {
        ok: false,
        code: "FOLLOW_UP_NOT_ALLOWED",
        message: "Follow-up cannot be scheduled when marking Not Interested.",
      };
    }
    return { ok: true, value: null };
  }

  if (followUpAtUtc === null) {
    if (outcome === "call_back") {
      return {
        ok: false,
        code: "FOLLOW_UP_REQUIRED",
        message: "Call back outcome requires a future follow-up date and time.",
      };
    }
    return { ok: true, value: null };
  }

  if (!isValidUtcTimestamp(followUpAtUtc)) {
    return {
      ok: false,
      code: "INVALID_TIMESTAMP",
      message: "Follow-up timestamp must be a valid UTC ISO string ending in Z.",
    };
  }

  const followUpMs = Date.parse(followUpAtUtc);
  if (followUpMs <= occurredAtMs) {
    return {
      ok: false,
      code: "FOLLOW_UP_NOT_IN_FUTURE",
      message: "Follow-up date and time must be strictly in the future.",
    };
  }

  return { ok: true, value: followUpAtUtc };
}

function computeNextStatus(
  currentStatus: LeadStatus,
  outcome: CallOutcome,
  nextFollowUpAt: UtcTimestamp | null,
): LeadStatus {
  if (outcome === "not_interested") {
    return "not_interested";
  }

  if (currentStatus === "interested") {
    return "interested";
  }

  if (outcome === "call_back") {
    return "callback_scheduled";
  }

  if (nextFollowUpAt !== null) {
    return "callback_scheduled";
  }

  if (outcome === "answered") {
    return "contacted";
  }

  // outcome === "no_answer" without a new follow-up:
  // preserve "contacted" if already reached; otherwise move to "attempted".
  return currentStatus === "contacted" ? "contacted" : "attempted";
}

/**
 * Pure transition for logging a completed call attempt.
 *
 * Key guarantees:
 * - Completed attempts consume any old overdue/fulfilled callback timestamp
 *   unless a new future follow-up is explicitly supplied.
 * - Opted-out leads reject call logging.
 * - not_interested leads cannot be silently reopened without reopenConfirmed.
 * - Input lead is never mutated.
 */
export function applyCallOutcomeTransition(
  lead: LeadRecord,
  input: CallTransitionInput,
  occurredAtUtc: Date,
): TransitionResult<CallTransitionOutput> {
  if (!(occurredAtUtc instanceof Date) || Number.isNaN(occurredAtUtc.getTime())) {
    return {
      ok: false,
      code: "INVALID_TIMESTAMP",
      message: "occurredAtUtc must be a valid Date.",
    };
  }

  if (lead.isOptedOut) {
    return {
      ok: false,
      code: "LEAD_OPTED_OUT",
      message: "Cannot log a call for an opted-out lead.",
    };
  }

  if (
    lead.status === "not_interested" &&
    input.outcome !== "not_interested" &&
    input.reopenConfirmed !== true
  ) {
    return {
      ok: false,
      code: "LEAD_NOT_INTERESTED_REOPEN_REQUIRED",
      message:
        "Not interested leads require explicit confirmation before reopening.",
    };
  }

  const trimmedNotes = input.notes.trim();
  if (input.outcome !== "no_answer" && trimmedNotes.length === 0) {
    return {
      ok: false,
      code: "INVALID_NOTES",
      message: "Call notes are required for this outcome.",
    };
  }
  if (input.notes.length > MAX_CALL_NOTES_LENGTH) {
    return {
      ok: false,
      code: "INVALID_NOTES",
      message: `Call notes must not exceed ${MAX_CALL_NOTES_LENGTH} characters.`,
    };
  }

  const occurredAtMs = occurredAtUtc.getTime();
  const followUpResult = validateFollowUp(
    input.followUpAtUtc,
    occurredAtMs,
    input.outcome,
  );
  if (!followUpResult.ok) {
    return followUpResult;
  }

  const occurredAtIso = toUtcIsoString(occurredAtUtc);
  const nextFollowUpAt = followUpResult.value;
  const nextStatus = computeNextStatus(
    lead.status,
    input.outcome,
    nextFollowUpAt,
  );
  const nextInterestLevel: InterestLevel | null =
    input.outcome === "not_interested" ? null : lead.interestLevel;

  const updatedLead: LeadRecord = {
    ...lead,
    status: nextStatus,
    interestLevel: nextInterestLevel,
    nextFollowUpAt,
    lastContactedAt: occurredAtIso,
    lastCallOutcome: input.outcome,
    callAttemptCount: lead.callAttemptCount + 1,
    updatedAt: occurredAtIso,
  };

  return {
    ok: true,
    value: {
      lead: updatedLead,
      callLogDraft: {
        leadId: lead.id,
        outcome: input.outcome,
        notes: input.notes,
        requestedFollowUpAt: nextFollowUpAt,
        occurredAt: occurredAtIso,
      },
    },
  };
}

function statusAfterClearingCallback(lead: LeadRecord): LeadStatus {
  if (lead.status !== "callback_scheduled") {
    return lead.status;
  }
  if (lead.lastCallOutcome === "no_answer") {
    return "attempted";
  }
  if (
    lead.lastCallOutcome === "answered" ||
    lead.lastCallOutcome === "call_back"
  ) {
    return "contacted";
  }
  return "new";
}

/**
 * Pure opt-out toggle. Opting out clears any active callback and moves a
 * callback_scheduled lead to its underlying contact status so invariants hold.
 */
export function applyOptOutTransition(
  lead: LeadRecord,
  isOptedOut: boolean,
  reason: string | null,
  atUtc: Date,
): TransitionResult<LeadRecord> {
  if (!(atUtc instanceof Date) || Number.isNaN(atUtc.getTime())) {
    return {
      ok: false,
      code: "INVALID_TIMESTAMP",
      message: "atUtc must be a valid Date.",
    };
  }
  const atIso = toUtcIsoString(atUtc);

  if (isOptedOut) {
    const trimmedReason = reason === null ? null : reason.trim();
    return {
      ok: true,
      value: {
        ...lead,
        status: statusAfterClearingCallback(lead),
        isOptedOut: true,
        optedOutAt: atIso,
        optOutReason:
          trimmedReason !== null && trimmedReason.length > 0
            ? trimmedReason.slice(0, 300)
            : null,
        nextFollowUpAt: null,
        updatedAt: atIso,
      },
    };
  }

  return {
    ok: true,
    value: {
      ...lead,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      updatedAt: atIso,
    },
  };
}

export interface AiReviewApplicationOptions {
  applyInterestLevel: boolean;
  applyFollowUp: boolean;
}

export interface ReviewedAiFields {
  interestLevel: InterestLevel;
  followUpAtUtc: UtcTimestamp | null;
}

/**
 * Applies ONLY explicitly opted-in, caller-reviewed AI values to a lead.
 *
 * Strictly guarantees that AI approval NEVER modifies `lead.status` or
 * `lead.isOptedOut`.
 */
export function applyReviewedAiToLead(
  lead: LeadRecord,
  reviewed: ReviewedAiFields,
  options: AiReviewApplicationOptions,
  nowUtc: Date,
): TransitionResult<LeadRecord> {
  if (!(nowUtc instanceof Date) || Number.isNaN(nowUtc.getTime())) {
    return {
      ok: false,
      code: "INVALID_TIMESTAMP",
      message: "nowUtc must be a valid Date.",
    };
  }

  if (!options.applyInterestLevel && !options.applyFollowUp) {
    return { ok: true, value: lead };
  }

  if (lead.isOptedOut || lead.status === "not_interested") {
    return {
      ok: false,
      code: "AI_TARGET_INELIGIBLE",
      message:
        "Cannot apply AI suggestions to an opted-out or not interested lead.",
    };
  }

  let nextFollowUpAt = lead.nextFollowUpAt;
  if (options.applyFollowUp) {
    if (reviewed.followUpAtUtc === null) {
      return {
        ok: false,
        code: "FOLLOW_UP_REQUIRED",
        message: "Select a future follow-up date and time before applying.",
      };
    }
    if (!isValidUtcTimestamp(reviewed.followUpAtUtc)) {
      return {
        ok: false,
        code: "INVALID_TIMESTAMP",
        message: "Follow-up timestamp must be a valid UTC ISO string ending in Z.",
      };
    }
    if (Date.parse(reviewed.followUpAtUtc) <= nowUtc.getTime()) {
      return {
        ok: false,
        code: "FOLLOW_UP_NOT_IN_FUTURE",
        message: "Follow-up date and time must be strictly in the future.",
      };
    }
    nextFollowUpAt = reviewed.followUpAtUtc;
  }

  return {
    ok: true,
    value: {
      ...lead,
      interestLevel: options.applyInterestLevel
        ? reviewed.interestLevel
        : lead.interestLevel,
      nextFollowUpAt,
      updatedAt: toUtcIsoString(nowUtc),
    },
  };
}
