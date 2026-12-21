import type {
  AiReviewStatus,
  AiRunStatus,
  AiSourceMode,
  CallOutcome,
  InterestLevel,
  LeadSource,
  LeadStatus,
} from "@/lib/domain/schemas";
import { createStaticPreviewFixture } from "@/lib/domain/static-preview-leads";

export interface LeadSeedRow {
  seed_key: string;
  customer_name: string;
  masked_phone: string;
  requested_amount_inr: number;
  source: LeadSource;
  status: LeadStatus;
  interest_level: InterestLevel | null;
  next_follow_up_at: string | null;
  is_opted_out: boolean;
  opted_out_at: string | null;
  opt_out_reason: string | null;
  last_contacted_at: string | null;
  last_call_outcome: CallOutcome | null;
  call_attempt_count: number;
  created_at: string;
  updated_at: string;
}

export interface CallLogSeedRow {
  lead_seed_key: string;
  client_request_id: string;
  outcome: CallOutcome;
  notes: string;
  requested_follow_up_at: string | null;
  occurred_at: string;
  created_at: string;
}

export interface AiSuggestionSeedRow {
  call_client_request_id: string;
  attempt_number: number;
  source_mode: AiSourceMode;
  model_name: string | null;
  prompt_version: string;
  status: AiRunStatus;
  error_code: string | null;
  error_message: string | null;
  latency_ms: number | null;
  ai_summary: string | null;
  ai_interest_level: InterestLevel | null;
  ai_suggested_action: string | null;
  ai_suggested_follow_up_at: string | null;
  ai_follow_up_evidence: string | null;
  follow_up_dropped_ungrounded: boolean;
  follow_up_needs_manual_time: boolean;
  review_status: AiReviewStatus;
  reviewed_summary: string | null;
  reviewed_interest_level: InterestLevel | null;
  reviewed_next_action: string | null;
  reviewed_follow_up_at: string | null;
  was_edited: boolean;
  reviewed_at: string | null;
  created_at: string;
}

export interface SeedDataset {
  asOfUtc: string;
  leads: LeadSeedRow[];
  callLogs: CallLogSeedRow[];
  aiSuggestions: AiSuggestionSeedRow[];
}

export interface SeedDistribution {
  totalLeads: number;
  overdueCallbacks: number;
  upcomingCallbacks: number;
  interestedWithoutCallback: number;
  newLeads: number;
  otherActiveLeads: number;
  notInterestedLeads: number;
  optedOutLeads: number;
  callLogs: number;
  aiSuggestions: number;
}

/**
 * Derives the 35-lead, 21-call-log, 3-AI-suggestion database seed dataset from
 * the validated Phase 1/2 fixture factory so domain invariants stay unified.
 */
export function buildSeedDataset(nowUtc: Date): SeedDataset {
  const fixture = createStaticPreviewFixture(nowUtc);

  const leadSeedKeyById = new Map<string, string>();
  const leads: LeadSeedRow[] = fixture.leads.map((lead, index) => {
    const seedKey = `calldesk-lead-${String(index + 1).padStart(2, "0")}`;
    leadSeedKeyById.set(lead.id, seedKey);
    return {
      seed_key: seedKey,
      customer_name: lead.customerName,
      masked_phone: lead.phoneMasked,
      requested_amount_inr: lead.requestedAmountInr,
      source: lead.source,
      status: lead.status,
      interest_level: lead.interestLevel,
      next_follow_up_at: lead.nextFollowUpAt,
      is_opted_out: lead.isOptedOut,
      opted_out_at: lead.optedOutAt,
      opt_out_reason: lead.optOutReason,
      last_contacted_at: lead.lastContactedAt,
      last_call_outcome: lead.lastCallOutcome,
      call_attempt_count: lead.callAttemptCount,
      created_at: lead.createdAt,
      updated_at: lead.updatedAt,
    };
  });

  const callRequestIdByCallId = new Map<string, string>();
  const callLogs: CallLogSeedRow[] = fixture.callLogs.map((call) => {
    const leadSeedKey = leadSeedKeyById.get(call.leadId);
    if (!leadSeedKey) {
      throw new Error(`Missing lead seed_key for call log ${call.id}`);
    }
    callRequestIdByCallId.set(call.id, call.clientRequestId);
    return {
      lead_seed_key: leadSeedKey,
      client_request_id: call.clientRequestId,
      outcome: call.outcome,
      notes: call.notes,
      requested_follow_up_at: call.requestedFollowUpAt,
      occurred_at: call.occurredAt,
      created_at: call.createdAt,
    };
  });

  const aiSuggestions: AiSuggestionSeedRow[] = fixture.aiSuggestions.map(
    (suggestion) => {
      const callClientRequestId = callRequestIdByCallId.get(
        suggestion.callLogId,
      );
      if (!callClientRequestId) {
        throw new Error(
          `Missing call client_request_id for AI suggestion ${suggestion.id}`,
        );
      }
      return {
        call_client_request_id: callClientRequestId,
        attempt_number: suggestion.attemptNumber,
        source_mode: suggestion.sourceMode,
        model_name: suggestion.modelName,
        prompt_version: "seed-static-v1",
        status: suggestion.status,
        error_code: suggestion.errorCode,
        error_message: suggestion.errorMessage,
        latency_ms: suggestion.latencyMs,
        ai_summary: suggestion.aiSummary,
        ai_interest_level: suggestion.aiInterestLevel,
        ai_suggested_action: suggestion.aiSuggestedAction,
        ai_suggested_follow_up_at: suggestion.aiSuggestedFollowUpAt,
        ai_follow_up_evidence: suggestion.aiFollowUpSourcePhrase,
        follow_up_dropped_ungrounded: suggestion.followUpDroppedUngrounded,
        follow_up_needs_manual_time: suggestion.followUpNeedsManualTime,
        review_status: suggestion.reviewStatus,
        reviewed_summary: suggestion.reviewedSummary,
        reviewed_interest_level: suggestion.reviewedInterestLevel,
        reviewed_next_action: suggestion.reviewedNextAction,
        reviewed_follow_up_at: suggestion.reviewedFollowUpAt,
        was_edited: suggestion.wasEdited,
        reviewed_at: suggestion.reviewedAt,
        created_at: suggestion.createdAt,
      };
    },
  );

  return {
    asOfUtc: fixture.asOfUtc,
    leads,
    callLogs,
    aiSuggestions,
  };
}

export function summarizeSeedDataset(dataset: SeedDataset): SeedDistribution {
  const nowMs = Date.parse(dataset.asOfUtc);
  let overdueCallbacks = 0;
  let upcomingCallbacks = 0;
  let interestedWithoutCallback = 0;
  let newLeads = 0;
  let otherActiveLeads = 0;
  let notInterestedLeads = 0;
  let optedOutLeads = 0;

  for (const lead of dataset.leads) {
    if (lead.is_opted_out) {
      optedOutLeads += 1;
      continue;
    }
    if (lead.status === "not_interested") {
      notInterestedLeads += 1;
      continue;
    }
    if (lead.next_follow_up_at !== null) {
      if (Date.parse(lead.next_follow_up_at) <= nowMs) {
        overdueCallbacks += 1;
      } else {
        upcomingCallbacks += 1;
      }
      continue;
    }
    if (
      lead.status === "interested" ||
      lead.interest_level === "hot" ||
      lead.interest_level === "warm"
    ) {
      interestedWithoutCallback += 1;
      continue;
    }
    if (lead.status === "new" && lead.interest_level === null) {
      newLeads += 1;
      continue;
    }
    otherActiveLeads += 1;
  }

  return {
    totalLeads: dataset.leads.length,
    overdueCallbacks,
    upcomingCallbacks,
    interestedWithoutCallback,
    newLeads,
    otherActiveLeads,
    notInterestedLeads,
    optedOutLeads,
    callLogs: dataset.callLogs.length,
    aiSuggestions: dataset.aiSuggestions.length,
  };
}

export interface SeedQueryError {
  message: string;
}

export interface SeedStoreAdapter {
  upsertLeadsIgnoreDuplicates(
    rows: LeadSeedRow[],
  ): Promise<{ error: SeedQueryError | null }>;
  fetchLeadIdsBySeedKeys(
    seedKeys: string[],
  ): Promise<{
    data: Array<{ id: string; seed_key: string }> | null;
    error: SeedQueryError | null;
  }>;
  upsertCallLogsIgnoreDuplicates(
    rows: Array<Omit<CallLogSeedRow, "lead_seed_key"> & { lead_id: string }>,
  ): Promise<{ error: SeedQueryError | null }>;
  fetchCallLogRefsByRequestIds(
    requestIds: string[],
  ): Promise<{
    data: Array<{
      id: string;
      lead_id: string;
      client_request_id: string;
    }> | null;
    error: SeedQueryError | null;
  }>;
  upsertAiSuggestionsIgnoreDuplicates(
    rows: Array<
      Omit<AiSuggestionSeedRow, "call_client_request_id"> & {
        call_log_id: string;
        lead_id: string;
      }
    >,
  ): Promise<{ error: SeedQueryError | null }>;
}

export interface SeedResult {
  leadsAttempted: number;
  leadsResolved: number;
  callLogsAttempted: number;
  callLogsResolved: number;
  aiSuggestionsAttempted: number;
}

/**
 * Idempotent seed execution using ON CONFLICT ... DO NOTHING semantics.
 * Never overwrites existing seeded or user-created records when re-run.
 */
export async function runSeed(
  store: SeedStoreAdapter,
  dataset: SeedDataset,
): Promise<SeedResult> {
  const leadInsert = await store.upsertLeadsIgnoreDuplicates(dataset.leads);
  if (leadInsert.error) {
    throw new Error(`Failed to seed leads: ${leadInsert.error.message}`);
  }

  const seedKeys = dataset.leads.map((lead) => lead.seed_key);
  const fetchedLeads = await store.fetchLeadIdsBySeedKeys(seedKeys);
  if (fetchedLeads.error || !fetchedLeads.data) {
    throw new Error(
      `Failed to resolve seeded leads: ${fetchedLeads.error?.message ?? "no rows returned"}`,
    );
  }

  const leadIdBySeedKey = new Map<string, string>();
  for (const row of fetchedLeads.data) {
    leadIdBySeedKey.set(row.seed_key, row.id);
  }

  const callRows = dataset.callLogs.map((call) => {
    const leadId = leadIdBySeedKey.get(call.lead_seed_key);
    if (!leadId) {
      throw new Error(
        `Seed integrity error: missing lead_id for seed_key "${call.lead_seed_key}"`,
      );
    }
    return {
      lead_id: leadId,
      client_request_id: call.client_request_id,
      outcome: call.outcome,
      notes: call.notes,
      requested_follow_up_at: call.requested_follow_up_at,
      occurred_at: call.occurred_at,
      created_at: call.created_at,
    };
  });

  const callInsert = await store.upsertCallLogsIgnoreDuplicates(callRows);
  if (callInsert.error) {
    throw new Error(`Failed to seed call logs: ${callInsert.error.message}`);
  }

  const requestIds = callRows.map((row) => row.client_request_id);
  const fetchedCalls = await store.fetchCallLogRefsByRequestIds(requestIds);
  if (fetchedCalls.error || !fetchedCalls.data) {
    throw new Error(
      `Failed to resolve seeded call logs: ${fetchedCalls.error?.message ?? "no rows returned"}`,
    );
  }

  const callRefByRequestId = new Map<
    string,
    { id: string; lead_id: string }
  >();
  for (const row of fetchedCalls.data) {
    callRefByRequestId.set(row.client_request_id, {
      id: row.id,
      lead_id: row.lead_id,
    });
  }

  const aiRows = dataset.aiSuggestions.map((suggestion) => {
    const callRef = callRefByRequestId.get(suggestion.call_client_request_id);
    if (!callRef) {
      throw new Error(
        `Seed integrity error: missing call_log_id for request "${suggestion.call_client_request_id}"`,
      );
    }
    return {
      call_log_id: callRef.id,
      lead_id: callRef.lead_id,
      attempt_number: suggestion.attempt_number,
      source_mode: suggestion.source_mode,
      model_name: suggestion.model_name,
      prompt_version: suggestion.prompt_version,
      status: suggestion.status,
      error_code: suggestion.error_code,
      error_message: suggestion.error_message,
      latency_ms: suggestion.latency_ms,
      ai_summary: suggestion.ai_summary,
      ai_interest_level: suggestion.ai_interest_level,
      ai_suggested_action: suggestion.ai_suggested_action,
      ai_suggested_follow_up_at: suggestion.ai_suggested_follow_up_at,
      ai_follow_up_evidence: suggestion.ai_follow_up_evidence,
      follow_up_dropped_ungrounded: suggestion.follow_up_dropped_ungrounded,
      follow_up_needs_manual_time: suggestion.follow_up_needs_manual_time,
      review_status: suggestion.review_status,
      reviewed_summary: suggestion.reviewed_summary,
      reviewed_interest_level: suggestion.reviewed_interest_level,
      reviewed_next_action: suggestion.reviewed_next_action,
      reviewed_follow_up_at: suggestion.reviewed_follow_up_at,
      was_edited: suggestion.was_edited,
      reviewed_at: suggestion.reviewed_at,
      created_at: suggestion.created_at,
    };
  });

  const aiInsert = await store.upsertAiSuggestionsIgnoreDuplicates(aiRows);
  if (aiInsert.error) {
    throw new Error(
      `Failed to seed AI suggestions: ${aiInsert.error.message}`,
    );
  }

  return {
    leadsAttempted: dataset.leads.length,
    leadsResolved: leadIdBySeedKey.size,
    callLogsAttempted: callRows.length,
    callLogsResolved: callRefByRequestId.size,
    aiSuggestionsAttempted: aiRows.length,
  };
}
