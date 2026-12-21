import { describe, expect, it } from "vitest";
import {
  AiSuggestionSchema,
  CallLogSchema,
  GeminiSuggestionPayloadSchema,
  LeadRecordSchema,
  LogCallInputSchema,
  ReviewAiSuggestionInputSchema,
  type LeadRecord,
} from "@/lib/domain/schemas";

const BASE_LEAD: LeadRecord = {
  id: "11111111-1111-4111-8111-111111111101",
  customerName: "Priya Nair",
  phoneMasked: "+91 XXXXX 0101",
  requestedAmountInr: 800000,
  source: "website_form",
  status: "callback_scheduled",
  interestLevel: "warm",
  nextFollowUpAt: "2026-12-22T10:30:00.000Z",
  isOptedOut: false,
  optedOutAt: null,
  optOutReason: null,
  lastContactedAt: "2026-12-21T10:00:00.000Z",
  lastCallOutcome: "call_back",
  callAttemptCount: 1,
  createdAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-21T10:00:00.000Z",
};

describe("LeadRecordSchema invariants", () => {
  it("accepts a valid lead with synthetic masked phone and separate concepts", () => {
    expect(LeadRecordSchema.safeParse(BASE_LEAD).success).toBe(true);
  });

  it("rejects real/complete phone numbers", () => {
    expect(
      LeadRecordSchema.safeParse({ ...BASE_LEAD, phoneMasked: "+919876543210" })
        .success,
    ).toBe(false);
  });

  it("requires nextFollowUpAt for callback_scheduled leads", () => {
    expect(
      LeadRecordSchema.safeParse({ ...BASE_LEAD, nextFollowUpAt: null })
        .success,
    ).toBe(false);
  });

  it("forbids active follow-up or interest level on not_interested leads", () => {
    expect(
      LeadRecordSchema.safeParse({
        ...BASE_LEAD,
        status: "not_interested",
        nextFollowUpAt: null,
        interestLevel: "hot",
      }).success,
    ).toBe(false);
    expect(
      LeadRecordSchema.safeParse({
        ...BASE_LEAD,
        status: "not_interested",
        nextFollowUpAt: "2026-12-22T10:30:00.000Z",
        interestLevel: null,
      }).success,
    ).toBe(false);
    expect(
      LeadRecordSchema.safeParse({
        ...BASE_LEAD,
        status: "not_interested",
        nextFollowUpAt: null,
        interestLevel: null,
      }).success,
    ).toBe(true);
  });

  it("enforces opt-out timestamp and cleared follow-up consistency", () => {
    expect(
      LeadRecordSchema.safeParse({
        ...BASE_LEAD,
        status: "contacted",
        isOptedOut: true,
        optedOutAt: null,
        nextFollowUpAt: null,
      }).success,
    ).toBe(false);
    expect(
      LeadRecordSchema.safeParse({
        ...BASE_LEAD,
        status: "interested",
        isOptedOut: true,
        optedOutAt: "2026-12-21T12:00:00.000Z",
        nextFollowUpAt: "2026-12-22T10:30:00.000Z",
      }).success,
    ).toBe(false);
    expect(
      LeadRecordSchema.safeParse({
        ...BASE_LEAD,
        optedOutAt: "2026-12-21T12:00:00.000Z",
      }).success,
    ).toBe(false);
  });
});

describe("CallLogSchema and LogCallInputSchema", () => {
  const baseCall = {
    id: "22222222-2222-4222-8222-222222222201",
    leadId: BASE_LEAD.id,
    clientRequestId: "33333333-3333-4333-8333-333333333301",
    occurredAt: "2026-12-21T15:30:00.000Z",
    createdAt: "2026-12-21T15:30:00.000Z",
  };

  it("allows blank notes only for no_answer", () => {
    expect(
      CallLogSchema.safeParse({
        ...baseCall,
        outcome: "no_answer",
        notes: "",
        requestedFollowUpAt: null,
      }).success,
    ).toBe(true);

    expect(
      CallLogSchema.safeParse({
        ...baseCall,
        outcome: "answered",
        notes: "   ",
        requestedFollowUpAt: null,
      }).success,
    ).toBe(false);

    expect(
      CallLogSchema.safeParse({
        ...baseCall,
        outcome: "not_interested",
        notes: "",
        requestedFollowUpAt: null,
      }).success,
    ).toBe(false);
  });

  it("enforces future follow-up on call_back and rejects unknown outcomes", () => {
    expect(
      CallLogSchema.safeParse({
        ...baseCall,
        outcome: "call_back",
        notes: "Asked for call back tomorrow",
        requestedFollowUpAt: null,
      }).success,
    ).toBe(false);

    expect(
      CallLogSchema.safeParse({
        ...baseCall,
        outcome: "call_back",
        notes: "Asked for call back",
        requestedFollowUpAt: "2026-12-21T15:30:00.000Z",
      }).success,
    ).toBe(false);

    expect(
      CallLogSchema.safeParse({
        ...baseCall,
        outcome: "call_back",
        notes: "Call back tomorrow at 4 PM IST",
        requestedFollowUpAt: "2026-12-22T10:30:00.000Z",
      }).success,
    ).toBe(true);

    expect(
      CallLogSchema.safeParse({
        ...baseCall,
        outcome: "voicemail",
        notes: "Invalid outcome",
        requestedFollowUpAt: null,
      }).success,
    ).toBe(false);
  });

  it("validates IST follow-up format in LogCallInputSchema", () => {
    expect(
      LogCallInputSchema.safeParse({
        clientRequestId: baseCall.clientRequestId,
        outcome: "call_back",
        notes: "Please call tomorrow 4 PM",
        followUpAtIst: "2026-12-22T16:00",
      }).success,
    ).toBe(true);

    expect(
      LogCallInputSchema.safeParse({
        clientRequestId: baseCall.clientRequestId,
        outcome: "call_back",
        notes: "Please call tomorrow 4 PM",
        followUpAtIst: "2026-12-22T10:30:00Z",
      }).success,
    ).toBe(false);

    expect(
      LogCallInputSchema.safeParse({
        clientRequestId: baseCall.clientRequestId,
        outcome: "not_interested",
        notes: "Already took a loan elsewhere",
        followUpAtIst: "2026-12-22T16:00",
      }).success,
    ).toBe(false);
  });
});

describe("AI suggestion schemas and status isolation", () => {
  it("validates structured Gemini payload and allows source phrase without timestamp", () => {
    expect(
      GeminiSuggestionPayloadSchema.safeParse({
        summary: "Customer wants 8L business loan after reviewing GST statement.",
        interest_level: "hot",
        suggested_next_action: "Call back with checklist tomorrow afternoon.",
        suggested_follow_up_at: null,
        follow_up_source_phrase: "tomorrow morning",
      }).success,
    ).toBe(true);

    expect(
      GeminiSuggestionPayloadSchema.safeParse({
        summary: "Customer wants 8L business loan.",
        interest_level: "warm",
        suggested_next_action: "Share document requirements.",
        suggested_follow_up_at: "2026-12-22T10:30:00Z",
        follow_up_source_phrase: null,
      }).success,
    ).toBe(false);
  });

  it("enforces immutable succeeded/failed and pending/edited invariants on AiSuggestionSchema", () => {
    const baseSuggestion = {
      id: "44444444-4444-4444-8444-444444444401",
      callLogId: "22222222-2222-4222-8222-222222222201",
      leadId: BASE_LEAD.id,
      attemptNumber: 1,
      sourceMode: "mock" as const,
      modelName: null,
      promptVersion: "v1.1.0",
      status: "succeeded" as const,
      errorCode: null,
      errorMessage: null,
      latencyMs: 120,
      aiSummary: "Interested in ₹8L loan; reviewing documents.",
      aiInterestLevel: "warm" as const,
      aiSuggestedAction: "Follow up after GST review.",
      aiSuggestedFollowUpAt: "2026-12-22T10:30:00.000Z",
      aiFollowUpSourcePhrase: "tomorrow at 4 PM IST",
      followUpDroppedUngrounded: false,
      followUpNeedsManualTime: false,
      reviewStatus: "edited" as const,
      reviewedSummary: "Interested in ₹8L business loan; GST review pending.",
      reviewedInterestLevel: "hot" as const,
      reviewedNextAction: "Call tomorrow at 4 PM IST with checklist.",
      reviewedFollowUpAt: "2026-12-22T10:30:00.000Z",
      wasEdited: true,
      reviewedAt: "2026-12-21T15:35:00.000Z",
      createdAt: "2026-12-21T15:31:00.000Z",
    };

    expect(AiSuggestionSchema.safeParse(baseSuggestion).success).toBe(true);
    expect(
      AiSuggestionSchema.safeParse({
        ...baseSuggestion,
        errorMessage: "Stale error text must be null on succeeded run",
      }).success,
    ).toBe(false);
    expect(
      AiSuggestionSchema.safeParse({
        ...baseSuggestion,
        status: "failed",
        errorCode: "QUOTA_EXCEEDED",
      }).success,
    ).toBe(false);
    expect(
      AiSuggestionSchema.safeParse({
        ...baseSuggestion,
        status: "failed",
        errorCode: "QUOTA_EXCEEDED",
        aiSummary: null,
        aiInterestLevel: null,
        aiSuggestedAction: null,
        aiSuggestedFollowUpAt: null,
        aiFollowUpSourcePhrase: null,
        reviewStatus: "pending",
        reviewedSummary: null,
        reviewedInterestLevel: null,
        reviewedNextAction: null,
        reviewedFollowUpAt: null,
        wasEdited: false,
        reviewedAt: null,
      }).success,
    ).toBe(true);

    // Failed run cannot be dismissed, accepted, edited, or carry grounding flags.
    const validFailed = {
      ...baseSuggestion,
      status: "failed" as const,
      errorCode: "QUOTA_EXCEEDED",
      aiSummary: null,
      aiInterestLevel: null,
      aiSuggestedAction: null,
      aiSuggestedFollowUpAt: null,
      aiFollowUpSourcePhrase: null,
      followUpDroppedUngrounded: false,
      followUpNeedsManualTime: false,
      reviewStatus: "pending" as const,
      reviewedSummary: null,
      reviewedInterestLevel: null,
      reviewedNextAction: null,
      reviewedFollowUpAt: null,
      wasEdited: false,
      reviewedAt: null,
    };
    expect(
      AiSuggestionSchema.safeParse({
        ...validFailed,
        reviewStatus: "dismissed",
        reviewedAt: "2026-12-21T15:35:00.000Z",
      }).success,
    ).toBe(false);
    expect(
      AiSuggestionSchema.safeParse({
        ...validFailed,
        followUpDroppedUngrounded: true,
      }).success,
    ).toBe(false);

    // followUpNeedsManualTime requires null timestamp + evidence.
    expect(
      AiSuggestionSchema.safeParse({
        ...baseSuggestion,
        aiSuggestedFollowUpAt: null,
        aiFollowUpSourcePhrase: "tomorrow morning",
        followUpNeedsManualTime: true,
      }).success,
    ).toBe(true);
    expect(
      AiSuggestionSchema.safeParse({
        ...baseSuggestion,
        aiSuggestedFollowUpAt: null,
        aiFollowUpSourcePhrase: null,
        followUpNeedsManualTime: true,
      }).success,
    ).toBe(false);

    // followUpDroppedUngrounded requires null timestamp + null evidence.
    expect(
      AiSuggestionSchema.safeParse({
        ...baseSuggestion,
        aiSuggestedFollowUpAt: null,
        aiFollowUpSourcePhrase: null,
        followUpDroppedUngrounded: true,
      }).success,
    ).toBe(true);
    expect(
      AiSuggestionSchema.safeParse({
        ...baseSuggestion,
        aiSuggestedFollowUpAt: null,
        aiFollowUpSourcePhrase: "hallucinated phrase",
        followUpDroppedUngrounded: true,
      }).success,
    ).toBe(false);

    // Dismissed succeeded suggestion requires reviewedAt and wasEdited=false.
    expect(
      AiSuggestionSchema.safeParse({
        ...baseSuggestion,
        reviewStatus: "dismissed",
        reviewedSummary: null,
        reviewedInterestLevel: null,
        reviewedNextAction: null,
        reviewedFollowUpAt: null,
        reviewedAt: "2026-12-21T15:35:00.000Z",
        wasEdited: false,
      }).success,
    ).toBe(true);
    expect(
      AiSuggestionSchema.safeParse({
        ...baseSuggestion,
        reviewStatus: "dismissed",
        reviewedSummary: null,
        reviewedInterestLevel: null,
        reviewedNextAction: null,
        reviewedFollowUpAt: null,
        reviewedAt: null,
        wasEdited: false,
      }).success,
    ).toBe(false);

    // Edited must have wasEdited=true; accepted must have wasEdited=false.
    expect(
      AiSuggestionSchema.safeParse({
        ...baseSuggestion,
        reviewStatus: "edited",
        wasEdited: false,
      }).success,
    ).toBe(false);
    expect(
      AiSuggestionSchema.safeParse({
        ...baseSuggestion,
        reviewStatus: "accepted",
        wasEdited: true,
      }).success,
    ).toBe(false);
  });

  it("excludes lead status and opt-out fields from ReviewAiSuggestionInputSchema", () => {
    const parsed = ReviewAiSuggestionInputSchema.parse({
      action: "edit",
      reviewedSummary: "Edited factual summary",
      reviewedInterestLevel: "hot",
      reviewedNextAction: "Send checklist and confirm callback",
      reviewedFollowUpAt: "2026-12-22T10:30:00.000Z",
      status: "interested",
      isOptedOut: false,
    });
    expect("status" in parsed).toBe(false);
    expect("isOptedOut" in parsed).toBe(false);
    expect(parsed.applyInterestLevelToLead).toBe(false);
    expect(parsed.applyFollowUpToLead).toBe(false);
  });
});
