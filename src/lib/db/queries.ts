import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rankLeads } from "@/lib/domain/ranking";
import {
  AiSuggestionSchema,
  CallLogSchema,
  LeadRecordSchema,
  type AiSuggestion,
  type CallLog,
  type CallOutcome,
  type LeadRecord,
} from "@/lib/domain/schemas";
import {
  getIstDateKey,
  isSameIstDay,
  parseIstInputToUtc,
} from "@/lib/domain/time";
import { applyOptOutTransition } from "@/lib/domain/transitions";
import type {
  AiPreviewTokenPayload,
} from "@/lib/ai/preview-token";
import type {
  SaveAiReviewInput,
  SaveAiReviewResponseDto,
} from "@/lib/ai/schemas";
import type {
  LeadDetailDto,
  LogCallResponseDto,
  WorkspaceSnapshotDto,
} from "./dto";

export const LEAD_SELECT_COLUMNS = [
  "id",
  "customer_name",
  "masked_phone",
  "requested_amount_inr",
  "source",
  "status",
  "interest_level",
  "next_follow_up_at",
  "is_opted_out",
  "opted_out_at",
  "opt_out_reason",
  "last_contacted_at",
  "last_call_outcome",
  "call_attempt_count",
  "created_at",
  "updated_at",
].join(", ");

export const CALL_LOG_SELECT_COLUMNS = [
  "id",
  "lead_id",
  "client_request_id",
  "outcome",
  "notes",
  "requested_follow_up_at",
  "occurred_at",
  "created_at",
].join(", ");

export const AI_SUGGESTION_SELECT_COLUMNS = [
  "id",
  "call_log_id",
  "lead_id",
  "attempt_number",
  "source_mode",
  "model_name",
  "prompt_version",
  "status",
  "error_code",
  "error_message",
  "latency_ms",
  "ai_summary",
  "ai_interest_level",
  "ai_interest_insufficient",
  "ai_interest_evidence",
  "ai_suggested_action",
  "ai_suggested_follow_up_at",
  "ai_follow_up_evidence",
  "ai_reasoning",
  "follow_up_dropped_ungrounded",
  "follow_up_needs_manual_time",
  "review_status",
  "reviewed_summary",
  "reviewed_interest_level",
  "reviewed_next_action",
  "reviewed_follow_up_at",
  "was_edited",
  "reviewed_at",
  "created_at",
].join(", ");

interface RawLeadRow {
  id: string;
  customer_name: string;
  masked_phone: string;
  requested_amount_inr: number | string;
  source: string;
  status: string;
  interest_level: string | null;
  next_follow_up_at: string | null;
  is_opted_out: boolean;
  opted_out_at: string | null;
  opt_out_reason: string | null;
  last_contacted_at: string | null;
  last_call_outcome: string | null;
  call_attempt_count: number;
  created_at: string;
  updated_at: string;
}

interface RawCallLogRow {
  id: string;
  lead_id: string;
  client_request_id: string;
  outcome: string;
  notes: string;
  requested_follow_up_at: string | null;
  occurred_at: string;
  created_at: string;
}

interface RawAiSuggestionRow {
  id: string;
  call_log_id: string;
  lead_id: string;
  attempt_number: number;
  source_mode: string;
  model_name: string | null;
  prompt_version: string;
  status: string;
  error_code: string | null;
  error_message: string | null;
  latency_ms: number | null;
  ai_summary: string | null;
  ai_interest_level: string | null;
  ai_interest_insufficient?: boolean;
  ai_interest_evidence?: string | null;
  ai_suggested_action: string | null;
  ai_suggested_follow_up_at: string | null;
  ai_follow_up_evidence: string | null;
  ai_reasoning?: string | null;
  follow_up_dropped_ungrounded: boolean;
  follow_up_needs_manual_time: boolean;
  review_status: string;
  reviewed_summary: string | null;
  reviewed_interest_level: string | null;
  reviewed_next_action: string | null;
  reviewed_follow_up_at: string | null;
  was_edited: boolean;
  reviewed_at: string | null;
  created_at: string;
}

function normalizeUtcIso(value: string): string {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new Error("Invalid timestamp returned from database.");
  }
  return new Date(ms).toISOString();
}

function normalizeNullableUtcIso(value: string | null): string | null {
  return value === null ? null : normalizeUtcIso(value);
}

export function mapLeadRow(row: RawLeadRow): LeadRecord {
  const amount =
    typeof row.requested_amount_inr === "string"
      ? Number(row.requested_amount_inr)
      : row.requested_amount_inr;

  return LeadRecordSchema.parse({
    id: row.id,
    customerName: row.customer_name,
    phoneMasked: row.masked_phone,
    requestedAmountInr: amount,
    source: row.source,
    status: row.status,
    interestLevel: row.interest_level,
    nextFollowUpAt: normalizeNullableUtcIso(row.next_follow_up_at),
    isOptedOut: row.is_opted_out,
    optedOutAt: normalizeNullableUtcIso(row.opted_out_at),
    optOutReason: row.opt_out_reason,
    lastContactedAt: normalizeNullableUtcIso(row.last_contacted_at),
    lastCallOutcome: row.last_call_outcome,
    callAttemptCount: row.call_attempt_count,
    createdAt: normalizeUtcIso(row.created_at),
    updatedAt: normalizeUtcIso(row.updated_at),
  });
}

export function mapCallLogRow(row: RawCallLogRow): CallLog {
  return CallLogSchema.parse({
    id: row.id,
    leadId: row.lead_id,
    clientRequestId: row.client_request_id,
    outcome: row.outcome,
    notes: row.notes,
    requestedFollowUpAt: normalizeNullableUtcIso(row.requested_follow_up_at),
    occurredAt: normalizeUtcIso(row.occurred_at),
    createdAt: normalizeUtcIso(row.created_at),
  });
}

export function mapAiSuggestionRow(row: RawAiSuggestionRow): AiSuggestion {
  return AiSuggestionSchema.parse({
    id: row.id,
    callLogId: row.call_log_id,
    leadId: row.lead_id,
    attemptNumber: row.attempt_number,
    sourceMode: row.source_mode,
    modelName: row.model_name,
    promptVersion: row.prompt_version,
    status: row.status,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    latencyMs: row.latency_ms,
    aiSummary: row.ai_summary,
    aiInterestLevel: row.ai_interest_level,
    aiInterestInsufficient: row.ai_interest_insufficient ?? false,
    aiInterestEvidence: row.ai_interest_evidence ?? null,
    aiSuggestedAction: row.ai_suggested_action,
    aiSuggestedFollowUpAt: normalizeNullableUtcIso(
      row.ai_suggested_follow_up_at,
    ),
    aiFollowUpSourcePhrase: row.ai_follow_up_evidence,
    aiReasoning: row.ai_reasoning ?? null,
    followUpDroppedUngrounded: row.follow_up_dropped_ungrounded,
    followUpNeedsManualTime: row.follow_up_needs_manual_time,
    reviewStatus: row.review_status,
    reviewedSummary: row.reviewed_summary,
    reviewedInterestLevel: row.reviewed_interest_level,
    reviewedNextAction: row.reviewed_next_action,
    reviewedFollowUpAt: normalizeNullableUtcIso(row.reviewed_follow_up_at),
    wasEdited: row.was_edited,
    reviewedAt: normalizeNullableUtcIso(row.reviewed_at),
    createdAt: normalizeUtcIso(row.created_at),
  });
}

function getIstDayBoundsUtc(nowUtc: Date): { startUtc: string; endUtc: string } {
  const istKey = getIstDateKey(nowUtc);
  const startUtc = parseIstInputToUtc(`${istKey}T00:00`);
  const endUtc = new Date(
    Date.parse(startUtc) + 24 * 60 * 60 * 1000,
  ).toISOString();
  return { startUtc, endUtc };
}

export async function fetchAllLeads(
  client: SupabaseClient,
): Promise<LeadRecord[]> {
  const { data, error } = await client
    .from("leads")
    .select(LEAD_SELECT_COLUMNS)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });

  if (error) {
    throw new Error(`Failed to fetch leads (${error.code ?? "DB_ERROR"}).`);
  }

  return ((data ?? []) as unknown as RawLeadRow[]).map(mapLeadRow);
}

export async function fetchWorkspaceSnapshot(
  client: SupabaseClient,
  nowUtc: Date,
): Promise<WorkspaceSnapshotDto> {
  const { startUtc, endUtc } = getIstDayBoundsUtc(nowUtc);

  const [leads, todayCallsResult] = await Promise.all([
    fetchAllLeads(client),
    client
      .from("call_logs")
      .select("id", { count: "exact", head: true })
      .gte("occurred_at", startUtc)
      .lt("occurred_at", endUtc),
  ]);

  if (todayCallsResult.error) {
    throw new Error(
      `Failed to count calls logged today (${todayCallsResult.error.code ?? "DB_ERROR"}).`,
    );
  }

  const queue = rankLeads(leads, nowUtc);
  const overdueCallbacks = queue.actionable.filter(
    (item) => item.tier === "overdue_callback",
  ).length;
  const dueLaterToday = queue.upcoming.filter(
    (item) =>
      item.lead.nextFollowUpAt !== null &&
      isSameIstDay(item.lead.nextFollowUpAt, queue.asOfUtc),
  ).length;

  return {
    asOfUtc: queue.asOfUtc,
    summary: {
      overdueCallbacks,
      dueLaterToday,
      actionableLeads: queue.actionable.length,
      callsLoggedToday: todayCallsResult.count ?? 0,
      excludedLeads: queue.excluded.length,
    },
    queue,
    leads,
  };
}

export async function fetchLeadDetail(
  client: SupabaseClient,
  leadId: string,
  nowUtc: Date,
): Promise<LeadDetailDto | null> {
  const [leads, callLogsResult, aiResult] = await Promise.all([
    fetchAllLeads(client),
    client
      .from("call_logs")
      .select(CALL_LOG_SELECT_COLUMNS)
      .eq("lead_id", leadId)
      .order("occurred_at", { ascending: false })
      .order("created_at", { ascending: false }),
    client
      .from("ai_suggestions")
      .select(AI_SUGGESTION_SELECT_COLUMNS)
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .order("attempt_number", { ascending: false }),
  ]);

  if (callLogsResult.error) {
    throw new Error(
      `Failed to fetch call history (${callLogsResult.error.code ?? "DB_ERROR"}).`,
    );
  }
  if (aiResult.error) {
    throw new Error(
      `Failed to fetch AI suggestions (${aiResult.error.code ?? "DB_ERROR"}).`,
    );
  }

  const queue = rankLeads(leads, nowUtc);
  const allRanked = [...queue.actionable, ...queue.upcoming, ...queue.excluded];
  const rankedLead = allRanked.find((item) => item.lead.id === leadId) ?? null;

  if (!rankedLead) {
    return null;
  }

  const callLogs = (
    (callLogsResult.data ?? []) as unknown as RawCallLogRow[]
  ).map(mapCallLogRow);
  const aiSuggestions = (
    (aiResult.data ?? []) as unknown as RawAiSuggestionRow[]
  ).map(mapAiSuggestionRow);

  return {
    asOfUtc: queue.asOfUtc,
    rankedLead,
    callLogs,
    aiSuggestions,
  };
}

export class DatabaseRpcError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(
    status: number,
    code: string,
    message: string,
    retryable = false,
  ) {
    super(message);
    this.name = "DatabaseRpcError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

function mapRpcError(error: {
  code?: string;
  message?: string;
}): DatabaseRpcError {
  const message = error.message ?? "";
  const pgCode = error.code ?? "";

  if (pgCode === "P0002" || message.includes("LEAD_NOT_FOUND")) {
    return new DatabaseRpcError(404, "LEAD_NOT_FOUND", "Lead was not found.");
  }
  if (message.includes("LEAD_OPTED_OUT")) {
    return new DatabaseRpcError(
      409,
      "LEAD_OPTED_OUT",
      "Cannot log a call for an opted-out lead.",
    );
  }
  if (message.includes("LEAD_NOT_INTERESTED_REOPEN_REQUIRED")) {
    return new DatabaseRpcError(
      409,
      "LEAD_NOT_INTERESTED_REOPEN_REQUIRED",
      "Confirm reopening this Not Interested lead before logging a new call.",
    );
  }
  if (message.includes("IDEMPOTENCY_KEY_MISMATCH")) {
    return new DatabaseRpcError(
      409,
      "IDEMPOTENCY_KEY_MISMATCH",
      "This request identifier was already used for a different call payload. Please submit again.",
    );
  }
  if (message.includes("FOLLOW_UP_NOT_IN_FUTURE")) {
    return new DatabaseRpcError(
      400,
      "FOLLOW_UP_NOT_IN_FUTURE",
      "Follow-up date and time must be strictly in the future.",
    );
  }
  if (message.includes("FOLLOW_UP_REQUIRED")) {
    return new DatabaseRpcError(
      400,
      "FOLLOW_UP_REQUIRED",
      "Follow-up date and time are required for Call back.",
    );
  }
  if (message.includes("FOLLOW_UP_NOT_ALLOWED")) {
    return new DatabaseRpcError(
      400,
      "FOLLOW_UP_NOT_ALLOWED",
      "Follow-up cannot be scheduled when marking Not Interested.",
    );
  }
  if (message.includes("INVALID_NOTES")) {
    return new DatabaseRpcError(
      400,
      "INVALID_NOTES",
      "Please enter valid call notes for this outcome.",
    );
  }
  if (
    pgCode === "22023" ||
    message.includes("INVALID_LEAD_ID") ||
    message.includes("INVALID_REQUEST_ID") ||
    message.includes("INVALID_OUTCOME")
  ) {
    return new DatabaseRpcError(
      400,
      "INVALID_CALL_INPUT",
      "Invalid call details submitted. Please review your entry and retry.",
    );
  }

  return new DatabaseRpcError(
    500,
    "DATABASE_ERROR",
    "Unable to save call right now. Your notes have been preserved — please retry.",
    true,
  );
}

export interface LogCallRpcParams {
  leadId: string;
  clientRequestId: string;
  outcome: CallOutcome;
  notes: string;
  requestedFollowUpAtUtc: string | null;
  reopenConfirmed: boolean;
}

/**
 * Invokes `public.log_call_and_update_lead` with the exact 6-parameter contract.
 * `occurred_at` is assigned server-side inside PostgreSQL after locking the row.
 */
export async function logCallViaRpc(
  client: SupabaseClient,
  params: LogCallRpcParams,
): Promise<LogCallResponseDto> {
  const { data, error } = await client.rpc("log_call_and_update_lead", {
    p_lead_id: params.leadId,
    p_client_request_id: params.clientRequestId,
    p_outcome: params.outcome,
    p_notes: params.notes,
    p_requested_follow_up_at: params.requestedFollowUpAtUtc,
    p_reopen_confirmed: params.reopenConfirmed,
  });

  if (error) {
    throw mapRpcError(error);
  }

  if (
    !data ||
    typeof data !== "object" ||
    !("call_log" in data) ||
    !("lead" in data) ||
    !("idempotent_replay" in data)
  ) {
    throw new DatabaseRpcError(
      500,
      "INVALID_RPC_RESPONSE",
      "Unexpected response while saving call. Your notes are preserved — please retry.",
      true,
    );
  }

  const payload = data as {
    idempotent_replay: boolean;
    call_log: RawCallLogRow;
    lead: RawLeadRow;
  };

  return {
    idempotentReplay: Boolean(payload.idempotent_replay),
    callLog: mapCallLogRow(payload.call_log),
    lead: mapLeadRow(payload.lead),
  };
}

export async function updateLeadOptOut(
  client: SupabaseClient,
  leadId: string,
  isOptedOut: boolean,
  optOutReason: string | null,
  nowUtc: Date,
): Promise<LeadRecord | null> {
  const { data: existingRow, error: readError } = await client
    .from("leads")
    .select(LEAD_SELECT_COLUMNS)
    .eq("id", leadId)
    .maybeSingle();

  if (readError) {
    throw new Error(
      `Failed to load lead for opt-out update (${readError.code ?? "DB_ERROR"}).`,
    );
  }
  if (!existingRow) {
    return null;
  }

  const existingLead = mapLeadRow(existingRow as unknown as RawLeadRow);
  const transition = applyOptOutTransition(
    existingLead,
    isOptedOut,
    optOutReason,
    nowUtc,
  );
  if (!transition.ok) {
    throw new DatabaseRpcError(400, transition.code, transition.message);
  }

  const next = transition.value;
  const { data: updatedRow, error: updateError } = await client
    .from("leads")
    .update({
      status: next.status,
      is_opted_out: next.isOptedOut,
      opted_out_at: next.optedOutAt,
      opt_out_reason: next.optOutReason,
      next_follow_up_at: next.nextFollowUpAt,
    })
    .eq("id", leadId)
    .select(LEAD_SELECT_COLUMNS)
    .single();

  if (updateError) {
    throw new Error(
      `Failed to update lead opt-out status (${updateError.code ?? "DB_ERROR"}).`,
    );
  }

  return mapLeadRow(updatedRow as unknown as RawLeadRow);
}

export async function fetchAiSuggestionsForLead(
  client: SupabaseClient,
  leadId: string,
): Promise<AiSuggestion[] | null> {
  const { data: leadRow, error: leadError } = await client
    .from("leads")
    .select("id")
    .eq("id", leadId)
    .maybeSingle();

  if (leadError) {
    throw new Error(
      `Failed to verify lead (${leadError.code ?? "DB_ERROR"}).`,
    );
  }
  if (!leadRow) {
    return null;
  }

  const { data, error } = await client
    .from("ai_suggestions")
    .select(AI_SUGGESTION_SELECT_COLUMNS)
    .eq("lead_id", leadId)
    .order("created_at", { ascending: false })
    .order("attempt_number", { ascending: false });

  if (error) {
    throw new Error(
      `Failed to fetch AI suggestions (${error.code ?? "DB_ERROR"}).`,
    );
  }

  return ((data ?? []) as unknown as RawAiSuggestionRow[]).map(
    mapAiSuggestionRow,
  );
}

function mapAiReviewRpcError(error: {
  code?: string;
  message?: string;
}): DatabaseRpcError {
  const message = error.message ?? "";
  const pgCode = error.code ?? "";

  if (message.includes("IDEMPOTENCY_KEY_MISMATCH")) {
    return new DatabaseRpcError(
      409,
      "IDEMPOTENCY_KEY_MISMATCH",
      "This AI preview was already saved with a different review decision or edited content.",
      false,
    );
  }
  if (
    pgCode === "P0002" ||
    message.includes("LEAD_NOT_FOUND") ||
    message.includes("CALL_LOG_NOT_FOUND")
  ) {
    return new DatabaseRpcError(
      404,
      message.includes("CALL_LOG_NOT_FOUND")
        ? "CALL_LOG_NOT_FOUND"
        : "LEAD_NOT_FOUND",
      message.includes("CALL_LOG_NOT_FOUND")
        ? "Selected call log does not belong to this lead."
        : "Lead was not found.",
      false,
    );
  }
  if (
    pgCode === "22023" ||
    message.includes("INVALID_REVIEW_") ||
    message.includes("INVALID_DISMISS_") ||
    message.includes("INVALID_PREVIEW_") ||
    message.includes("ai_suggestions_")
  ) {
    return new DatabaseRpcError(
      400,
      "INVALID_AI_REVIEW",
      "Reviewed AI values failed validation. Please check your edits and retry.",
      false,
    );
  }

  return new DatabaseRpcError(
    500,
    "DATABASE_ERROR",
    "Unable to save AI review right now. Your edits have been preserved — please retry.",
    true,
  );
}

/**
 * Persists a human-reviewed AI suggestion atomically via migration 0002's
 * `public.save_reviewed_ai_suggestion` RPC (exact 22-parameter contract).
 *
 * Original AI fields come EXCLUSIVELY from `tokenPayload` (server-verified HMAC token).
 * `was_edited` and `accepted`/`edited` status are derived inside PostgreSQL.
 */
export async function saveReviewedAiSuggestionViaRpc(
  client: SupabaseClient,
  tokenPayload: AiPreviewTokenPayload,
  review: SaveAiReviewInput,
): Promise<SaveAiReviewResponseDto> {
  const orig = tokenPayload.suggestion;
  const isInsufficient = orig.interestLevel === "insufficient_evidence";
  const normalizedOriginalFollowUp = orig.suggestedFollowUpAt
    ? new Date(Date.parse(orig.suggestedFollowUpAt)).toISOString()
    : null;
  const normalizedReviewedFollowUp =
    review.action === "dismiss" || review.reviewedFollowUpAt === null
      ? null
      : new Date(Date.parse(review.reviewedFollowUpAt)).toISOString();

  const { data, error } = await client.rpc("save_reviewed_ai_suggestion", {
    p_lead_id: tokenPayload.leadId,
    p_call_log_id: tokenPayload.callLogId,
    p_preview_jti: tokenPayload.jti,
    p_source_mode: tokenPayload.sourceMode,
    p_model_name: tokenPayload.modelName,
    p_prompt_version: tokenPayload.promptVersion,
    p_latency_ms: tokenPayload.latencyMs,
    p_ai_summary: orig.summary,
    p_ai_interest_level: isInsufficient ? null : orig.interestLevel,
    p_ai_interest_insufficient: isInsufficient,
    p_ai_interest_evidence: isInsufficient ? null : orig.interestEvidence,
    p_ai_suggested_action: orig.suggestedNextAction,
    p_ai_suggested_follow_up_at: normalizedOriginalFollowUp,
    p_ai_follow_up_evidence: orig.followUpEvidence,
    p_ai_reasoning: orig.reasoning,
    p_follow_up_dropped_ungrounded:
      tokenPayload.grounding.followUpDroppedUngrounded,
    p_follow_up_needs_manual_time:
      tokenPayload.grounding.followUpNeedsManualTime,
    p_review_action: review.action === "dismiss" ? "dismissed" : "accepted",
    p_reviewed_summary:
      review.action === "dismiss" ? null : review.reviewedSummary,
    p_reviewed_interest_level:
      review.action === "dismiss" ? null : review.reviewedInterestLevel,
    p_reviewed_next_action:
      review.action === "dismiss" ? null : review.reviewedNextAction,
    p_reviewed_follow_up_at: normalizedReviewedFollowUp,
  });

  if (error) {
    throw mapAiReviewRpcError(error);
  }

  if (
    !data ||
    typeof data !== "object" ||
    !("idempotent_replay" in data) ||
    !("ai_suggestion" in data)
  ) {
    throw new DatabaseRpcError(
      500,
      "INVALID_RPC_RESPONSE",
      "Unexpected response while saving AI review. Your edits are preserved — please retry.",
      true,
    );
  }

  const envelope = data as {
    idempotent_replay: boolean;
    ai_suggestion: RawAiSuggestionRow;
  };

  return {
    idempotentReplay: Boolean(envelope.idempotent_replay),
    suggestion: mapAiSuggestionRow(envelope.ai_suggestion),
  };
}
