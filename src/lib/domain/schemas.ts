import { z } from "zod";
import { MaskedPhoneSchema } from "./phone";
import {
  FollowUpTimestampSchema,
  NullableFollowUpTimestampSchema,
  UtcTimestampSchema,
  tryParseIstInputToUtc,
} from "./time";

export const LeadSourceSchema = z.enum([
  "website_form",
  "partner_referral",
  "inbound_missed_call",
  "social_campaign",
  "existing_customer",
  "branch_walk_in",
]);
export type LeadSource = z.infer<typeof LeadSourceSchema>;

export const LeadStatusSchema = z.enum([
  "new",
  "attempted",
  "contacted",
  "callback_scheduled",
  "interested",
  "not_interested",
]);
export type LeadStatus = z.infer<typeof LeadStatusSchema>;

export const InterestLevelSchema = z.enum(["hot", "warm", "cold"]);
export type InterestLevel = z.infer<typeof InterestLevelSchema>;

export const CallOutcomeSchema = z.enum([
  "answered",
  "no_answer",
  "call_back",
  "not_interested",
]);
export type CallOutcome = z.infer<typeof CallOutcomeSchema>;

export const RankingBucketSchema = z.enum([
  "actionable",
  "upcoming",
  "excluded",
]);
export type RankingBucket = z.infer<typeof RankingBucketSchema>;

export const RankingTierSchema = z.enum([
  "overdue_callback",
  "interested_lead",
  "new_lead",
  "follow_up_other",
]);
export type RankingTier = z.infer<typeof RankingTierSchema>;

export const CallbackTimingSchema = z.enum(["overdue", "due_now", "upcoming"]);

export const AiSourceModeSchema = z.enum(["gemini", "mock"]);
export type AiSourceMode = z.infer<typeof AiSourceModeSchema>;

export const AiRunStatusSchema = z.enum(["succeeded", "failed"]);
export type AiRunStatus = z.infer<typeof AiRunStatusSchema>;

export const AiReviewStatusSchema = z.enum([
  "pending",
  "accepted",
  "edited",
  "dismissed",
]);
export type AiReviewStatus = z.infer<typeof AiReviewStatusSchema>;

export const MAX_CALL_NOTES_LENGTH = 4000;
export const MAX_LOAN_AMOUNT_INR = 1_000_000_000;

/**
 * Lead record with strictly separated business concepts:
 * status, interestLevel, nextFollowUpAt, lastCallOutcome, and isOptedOut.
 */
export const LeadRecordSchema = z
  .object({
    id: z.uuid(),
    customerName: z.string().trim().min(2).max(120),
    phoneMasked: MaskedPhoneSchema,
    requestedAmountInr: z.number().int().positive().max(MAX_LOAN_AMOUNT_INR),
    source: LeadSourceSchema,
    status: LeadStatusSchema,
    interestLevel: InterestLevelSchema.nullable(),
    nextFollowUpAt: NullableFollowUpTimestampSchema,
    isOptedOut: z.boolean(),
    optedOutAt: UtcTimestampSchema.nullable(),
    optOutReason: z.string().trim().max(300).nullable(),
    lastContactedAt: UtcTimestampSchema.nullable(),
    lastCallOutcome: CallOutcomeSchema.nullable(),
    callAttemptCount: z.number().int().nonnegative(),
    createdAt: UtcTimestampSchema,
    updatedAt: UtcTimestampSchema,
  })
  .superRefine((lead, ctx) => {
    if (lead.status === "callback_scheduled" && lead.nextFollowUpAt === null) {
      ctx.addIssue({
        code: "custom",
        path: ["nextFollowUpAt"],
        message: "callback_scheduled status requires nextFollowUpAt.",
      });
    }
    if (lead.status === "not_interested") {
      if (lead.nextFollowUpAt !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["nextFollowUpAt"],
          message: "not_interested lead must not retain an active follow-up.",
        });
      }
      if (lead.interestLevel !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["interestLevel"],
          message:
            "not_interested lead must not retain an active interest level.",
        });
      }
    }
    if (lead.isOptedOut) {
      if (lead.optedOutAt === null) {
        ctx.addIssue({
          code: "custom",
          path: ["optedOutAt"],
          message: "Opted-out lead requires optedOutAt timestamp.",
        });
      }
      if (lead.nextFollowUpAt !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["nextFollowUpAt"],
          message: "Opted-out lead must not retain an active follow-up.",
        });
      }
    } else {
      if (lead.optedOutAt !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["optedOutAt"],
          message: "Active lead must not have optedOutAt set.",
        });
      }
      if (lead.optOutReason !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["optOutReason"],
          message: "Active lead must not have optOutReason set.",
        });
      }
    }
  });

export type LeadRecord = z.infer<typeof LeadRecordSchema>;

export const CallLogSchema = z
  .object({
    id: z.uuid(),
    leadId: z.uuid(),
    clientRequestId: z.uuid(),
    outcome: CallOutcomeSchema,
    notes: z.string().max(MAX_CALL_NOTES_LENGTH),
    requestedFollowUpAt: NullableFollowUpTimestampSchema,
    occurredAt: UtcTimestampSchema,
    createdAt: UtcTimestampSchema,
  })
  .superRefine((call, ctx) => {
    if (call.outcome !== "no_answer" && call.notes.trim().length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["notes"],
        message: "Call notes are required for this outcome.",
      });
    }
    if (call.outcome === "call_back") {
      if (call.requestedFollowUpAt === null) {
        ctx.addIssue({
          code: "custom",
          path: ["requestedFollowUpAt"],
          message: "Call back outcome requires a follow-up date/time.",
        });
      } else if (
        Date.parse(call.requestedFollowUpAt) <= Date.parse(call.occurredAt)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["requestedFollowUpAt"],
          message: "Call back follow-up must be strictly in the future.",
        });
      }
    }
    if (
      call.outcome === "not_interested" &&
      call.requestedFollowUpAt !== null
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["requestedFollowUpAt"],
        message: "Not interested outcome must not schedule a follow-up.",
      });
    }
  });

export type CallLog = z.infer<typeof CallLogSchema>;

/**
 * Caller-facing call logging request payload.
 * followUpAtIst is interpreted strictly in Asia/Kolkata (+05:30).
 */
export const LogCallInputSchema = z
  .object({
    clientRequestId: z.uuid(),
    outcome: CallOutcomeSchema,
    notes: z.string().max(MAX_CALL_NOTES_LENGTH).default(""),
    followUpAtIst: z.string().trim().min(1).nullable().optional(),
    reopenConfirmed: z.boolean().optional(),
  })
  .superRefine((input, ctx) => {
    if (input.outcome !== "no_answer" && input.notes.trim().length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["notes"],
        message: "Please enter call notes for this outcome.",
      });
    }
    const hasFollowUp =
      input.followUpAtIst !== undefined && input.followUpAtIst !== null;
    if (input.outcome === "call_back" && !hasFollowUp) {
      ctx.addIssue({
        code: "custom",
        path: ["followUpAtIst"],
        message: "Follow-up date and time are required for Call back.",
      });
    }
    if (input.outcome === "not_interested" && hasFollowUp) {
      ctx.addIssue({
        code: "custom",
        path: ["followUpAtIst"],
        message: "Follow-up cannot be scheduled for Not interested.",
      });
    }
    if (hasFollowUp && tryParseIstInputToUtc(input.followUpAtIst!) === null) {
      ctx.addIssue({
        code: "custom",
        path: ["followUpAtIst"],
        message: "Enter a valid IST date and time (YYYY-MM-DDTHH:mm).",
      });
    }
  });

export type LogCallInput = z.infer<typeof LogCallInputSchema>;

/**
 * Structured output schema expected from Gemini / explicit mock adapter.
 * Does not include official lead status or opt-out fields.
 */
export const GeminiSuggestionPayloadSchema = z
  .object({
    summary: z.string().trim().min(5).max(180),
    interest_level: InterestLevelSchema,
    suggested_next_action: z.string().trim().min(5).max(200),
    suggested_follow_up_at: z.iso.datetime({ offset: true }).nullable(),
    follow_up_source_phrase: z.string().trim().min(1).max(200).nullable(),
  })
  .superRefine((data, ctx) => {
    if (
      data.suggested_follow_up_at !== null &&
      data.follow_up_source_phrase === null
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["follow_up_source_phrase"],
        message: "Source phrase is required when a follow-up timestamp is set.",
      });
    }
  });

export type GeminiSuggestionPayload = z.infer<
  typeof GeminiSuggestionPayloadSchema
>;

/**
 * Persisted AI suggestion separating immutable original AI output from
 * caller-reviewed / edited values.
 */
export const AiSuggestionSchema = z
  .object({
    id: z.uuid(),
    callLogId: z.uuid(),
    leadId: z.uuid(),
    attemptNumber: z.number().int().min(1),
    sourceMode: AiSourceModeSchema,
    modelName: z.string().trim().min(1).nullable(),
    promptVersion: z.string().trim().min(1),
    status: AiRunStatusSchema,
    errorCode: z.string().trim().min(1).nullable(),
    errorMessage: z.string().max(400).nullable(),
    latencyMs: z.number().int().nonnegative().nullable(),

    aiSummary: z.string().max(240).nullable(),
    aiInterestLevel: InterestLevelSchema.nullable(),
    aiInterestInsufficient: z.boolean().default(false),
    aiInterestEvidence: z.string().max(240).nullable().default(null),
    aiSuggestedAction: z.string().max(280).nullable(),
    aiSuggestedFollowUpAt: NullableFollowUpTimestampSchema,
    aiFollowUpSourcePhrase: z.string().max(240).nullable(),
    aiReasoning: z.string().max(320).nullable().default(null),
    followUpDroppedUngrounded: z.boolean(),
    followUpNeedsManualTime: z.boolean(),

    reviewStatus: AiReviewStatusSchema,
    reviewedSummary: z.string().max(240).nullable(),
    reviewedInterestLevel: InterestLevelSchema.nullable(),
    reviewedNextAction: z.string().max(280).nullable(),
    reviewedFollowUpAt: NullableFollowUpTimestampSchema,
    wasEdited: z.boolean(),
    reviewedAt: UtcTimestampSchema.nullable(),
    createdAt: UtcTimestampSchema,
  })
  .superRefine((s, ctx) => {
    if (s.status === "succeeded") {
      const interestValid =
        (s.aiInterestLevel !== null && !s.aiInterestInsufficient) ||
        (s.aiInterestLevel === null &&
          s.aiInterestInsufficient &&
          s.aiInterestEvidence === null);
      if (
        s.errorCode !== null ||
        s.errorMessage !== null ||
        s.aiSummary === null ||
        !interestValid
      ) {
        ctx.addIssue({
          code: "custom",
          message:
            "Succeeded AI suggestion requires summary, valid interest/insufficient flag, and null error fields.",
        });
      }
    } else if (
      s.errorCode === null ||
      s.aiSummary !== null ||
      s.aiInterestLevel !== null ||
      s.aiInterestInsufficient ||
      s.aiInterestEvidence !== null ||
      s.aiSuggestedAction !== null ||
      s.aiSuggestedFollowUpAt !== null ||
      s.aiFollowUpSourcePhrase !== null ||
      s.aiReasoning !== null ||
      s.followUpDroppedUngrounded ||
      s.followUpNeedsManualTime
    ) {
      ctx.addIssue({
        code: "custom",
        message:
          "Failed AI suggestion must contain errorCode, no AI fields, and false grounding flags.",
      });
    }

    if (
      s.aiSuggestedFollowUpAt !== null &&
      s.aiFollowUpSourcePhrase === null
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["aiFollowUpSourcePhrase"],
        message: "aiSuggestedFollowUpAt requires aiFollowUpSourcePhrase.",
      });
    }

    if (
      s.followUpNeedsManualTime &&
      (s.status !== "succeeded" ||
        s.aiSuggestedFollowUpAt !== null ||
        s.aiFollowUpSourcePhrase === null)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["followUpNeedsManualTime"],
        message:
          "followUpNeedsManualTime requires succeeded status, null timestamp, and supporting evidence.",
      });
    }

    if (
      s.followUpDroppedUngrounded &&
      (s.status !== "succeeded" ||
        s.aiSuggestedFollowUpAt !== null ||
        s.aiFollowUpSourcePhrase !== null)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["followUpDroppedUngrounded"],
        message:
          "followUpDroppedUngrounded requires succeeded status, null timestamp, and null evidence.",
      });
    }

    if (s.reviewStatus === "pending") {
      if (
        s.reviewedSummary !== null ||
        s.reviewedInterestLevel !== null ||
        s.reviewedNextAction !== null ||
        s.reviewedFollowUpAt !== null ||
        s.reviewedAt !== null ||
        s.wasEdited
      ) {
        ctx.addIssue({
          code: "custom",
          message:
            "Pending suggestion must have null reviewed fields, null reviewedAt, and wasEdited=false.",
        });
      }
    } else if (s.reviewStatus === "dismissed") {
      if (
        s.status !== "succeeded" ||
        s.reviewedSummary !== null ||
        s.reviewedInterestLevel !== null ||
        s.reviewedNextAction !== null ||
        s.reviewedFollowUpAt !== null ||
        s.reviewedAt === null ||
        s.wasEdited
      ) {
        ctx.addIssue({
          code: "custom",
          message:
            "Dismissed suggestion requires succeeded status, null reviewed fields, reviewedAt, and wasEdited=false.",
        });
      }
    } else if (s.reviewStatus === "accepted") {
      const exactMatch =
        s.reviewedSummary === s.aiSummary &&
        s.reviewedInterestLevel === s.aiInterestLevel &&
        s.reviewedNextAction === s.aiSuggestedAction &&
        s.reviewedFollowUpAt === s.aiSuggestedFollowUpAt;
      if (
        s.status !== "succeeded" ||
        s.reviewedSummary === null ||
        !exactMatch ||
        s.reviewedAt === null ||
        s.wasEdited
      ) {
        ctx.addIssue({
          code: "custom",
          message:
            "Accepted suggestion must match original AI fields verbatim with wasEdited=false.",
        });
      }
    } else {
      const hasAnyDiff =
        s.reviewedSummary !== s.aiSummary ||
        s.reviewedInterestLevel !== s.aiInterestLevel ||
        s.reviewedNextAction !== s.aiSuggestedAction ||
        s.reviewedFollowUpAt !== s.aiSuggestedFollowUpAt;
      if (
        s.status !== "succeeded" ||
        s.reviewedSummary === null ||
        !hasAnyDiff ||
        s.reviewedAt === null ||
        !s.wasEdited
      ) {
        ctx.addIssue({
          code: "custom",
          message:
            "Edited suggestion requires at least one modified field, reviewedSummary, reviewedAt, and wasEdited=true.",
        });
      }
    }
  });

export type AiSuggestion = z.infer<typeof AiSuggestionSchema>;

/**
 * Caller review payload. Intentionally omits `status` and `isOptedOut` so AI
 * suggestions can never modify official lead status.
 */
export const ReviewAiSuggestionInputSchema = z
  .object({
    action: z.enum(["accept", "edit", "dismiss"]),
    reviewedSummary: z.string().trim().min(5).max(240).optional(),
    reviewedInterestLevel: InterestLevelSchema.optional(),
    reviewedNextAction: z.string().trim().min(5).max(280).optional(),
    reviewedFollowUpAt: FollowUpTimestampSchema.nullable().optional(),
    applyInterestLevelToLead: z.boolean().default(false),
    applyFollowUpToLead: z.boolean().default(false),
  })
  .superRefine((input, ctx) => {
    if (input.action === "accept" || input.action === "edit") {
      if (!input.reviewedSummary) {
        ctx.addIssue({
          code: "custom",
          path: ["reviewedSummary"],
          message: "Reviewed summary is required.",
        });
      }
      if (!input.reviewedInterestLevel) {
        ctx.addIssue({
          code: "custom",
          path: ["reviewedInterestLevel"],
          message: "Reviewed interest level is required.",
        });
      }
      if (!input.reviewedNextAction) {
        ctx.addIssue({
          code: "custom",
          path: ["reviewedNextAction"],
          message: "Reviewed next action is required.",
        });
      }
    }
  });

export type ReviewAiSuggestionInput = z.infer<
  typeof ReviewAiSuggestionInputSchema
>;

export const RankedLeadSchema = z.object({
  lead: LeadRecordSchema,
  bucket: RankingBucketSchema,
  tier: RankingTierSchema.nullable(),
  rankPosition: z.number().int().positive().nullable(),
  callbackTiming: CallbackTimingSchema.nullable(),
  primaryReason: z.string().min(1),
  secondarySignals: z.array(z.string().min(1)),
  exclusionReason: z.string().min(1).nullable(),
});

export type RankedLead = z.infer<typeof RankedLeadSchema>;

export interface RankedLeadQueue {
  asOfUtc: string;
  actionable: RankedLead[];
  upcoming: RankedLead[];
  excluded: RankedLead[];
}
