import { z } from "zod";
import {
  AiSourceModeSchema,
  CallOutcomeSchema,
  InterestLevelSchema,
  MAX_CALL_NOTES_LENGTH,
  type AiSuggestion,
} from "@/lib/domain/schemas";
import { UtcTimestampSchema } from "@/lib/domain/time";

export const CALLDESK_AI_PROMPT_VERSION = "calldesk-note-analysis-v1";

export const AiInterestClassificationSchema = z.enum([
  "hot",
  "warm",
  "cold",
  "insufficient_evidence",
]);
export type AiInterestClassification = z.infer<
  typeof AiInterestClassificationSchema
>;

/**
 * Strict Zod contract for Gemini call-note analysis output.
 * Intentionally excludes official lead status, opt-out flags, and loan eligibility.
 */
export const AiAnalysisOutputSchema = z
  .object({
    summary: z.string().trim().min(1).max(160),
    interestLevel: AiInterestClassificationSchema,
    interestEvidence: z.string().trim().min(1).max(240).nullable(),
    suggestedNextAction: z.string().trim().min(1).max(200).nullable(),
    suggestedFollowUpAt: z.iso.datetime({ offset: true }).nullable(),
    followUpEvidence: z.string().trim().min(1).max(200).nullable(),
    reasoning: z.string().trim().min(1).max(320),
  })
  .strict();

export type AiAnalysisOutput = z.infer<typeof AiAnalysisOutputSchema>;

/**
 * Standard JSON Schema passed to `@google/genai` `config.responseJsonSchema`.
 * Responses are ALWAYS re-validated independently with `AiAnalysisOutputSchema`
 * and verified for phrase/date grounding after receipt.
 */
export const AiPreviewJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "summary",
    "interestLevel",
    "interestEvidence",
    "suggestedNextAction",
    "suggestedFollowUpAt",
    "followUpEvidence",
    "reasoning",
  ],
  properties: {
    summary: {
      type: "string",
      description:
        "One concise factual sentence summarizing only the supplied call notes (max 160 characters).",
    },
    interestLevel: {
      type: "string",
      enum: ["hot", "warm", "cold", "insufficient_evidence"],
      description:
        "Borrower interest strictly supported by the notes; use insufficient_evidence when unclear.",
    },
    interestEvidence: {
      anyOf: [{ type: "string" }, { type: "null" }],
      description:
        "Exact verbatim phrase copied from call notes supporting interestLevel, or null if insufficient_evidence.",
    },
    suggestedNextAction: {
      anyOf: [{ type: "string" }, { type: "null" }],
      description:
        "Concise recommended next action supported by the notes, or null if no action is supported.",
    },
    suggestedFollowUpAt: {
      anyOf: [{ type: "string" }, { type: "null" }],
      description:
        "ISO-8601 timestamp with explicit timezone offset (e.g. +05:30 or Z) ONLY when notes contain an explicit date AND exact clock time; otherwise null.",
    },
    followUpEvidence: {
      anyOf: [{ type: "string" }, { type: "null" }],
      description:
        "Exact verbatim phrase copied from call notes supporting follow-up timing, or null when no follow-up is mentioned.",
    },
    reasoning: {
      type: "string",
      description:
        "Short factual justification grounded only in the supplied call context and notes (max 320 characters).",
    },
  },
} as const;

/**
 * Data-minimized input passed to Gemini.
 * Intentionally excludes customer name, phone number, loan amount, lead ID,
 * Supabase credentials, and session details.
 */
export const AiAnalysisInputSchema = z
  .object({
    outcome: CallOutcomeSchema,
    notes: z.string().max(MAX_CALL_NOTES_LENGTH),
    callOccurredAtUtc: UtcTimestampSchema,
    currentInterestLevel: InterestLevelSchema.nullable(),
  })
  .strict();

export type AiAnalysisInput = z.infer<typeof AiAnalysisInputSchema>;

export interface AiGroundingReport {
  interestEvidenceVerified: boolean;
  followUpEvidenceVerified: boolean;
  followUpDroppedReason:
    | null
    | "UNGROUNDED_EVIDENCE"
    | "MISSING_EVIDENCE"
    | "INVALID_TIMESTAMP"
    | "TIMESTAMP_NOT_IN_FUTURE"
    | "AMBIGUOUS_DATE_PHRASE"
    | "AMBIGUOUS_TIME_PHRASE"
    | "TIMESTAMP_MISMATCH";
  followUpNeedsManualTime: boolean;
  downgradedFields: string[];
}

export interface AiPreviewResponseDto {
  leadId: string;
  callLogId: string;
  sourceMode: z.infer<typeof AiSourceModeSchema>;
  modelName: string | null;
  promptVersion: string;
  latencyMs: number;
  persisted: false;
  suggestion: AiAnalysisOutput;
  grounding: AiGroundingReport;
  previewToken?: string;
  previewExpiresAt?: string;
}

/**
 * Caller submission for saving an approved or dismissed AI review.
 * Original AI values are NEVER accepted from the browser — they are extracted
 * strictly from the verified signed `previewToken`. `wasEdited` is derived
 * inside PostgreSQL.
 */
export const SaveAiReviewInputSchema = z
  .object({
    previewToken: z.string().trim().min(10).max(8192),
    action: z.enum(["approve", "dismiss"]),
    reviewedSummary: z.string().trim().min(1).max(240).nullable(),
    reviewedInterestLevel: InterestLevelSchema.nullable(),
    reviewedNextAction: z.string().trim().min(1).max(280).nullable(),
    reviewedFollowUpAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.action === "dismiss") {
      if (
        input.reviewedSummary !== null ||
        input.reviewedInterestLevel !== null ||
        input.reviewedNextAction !== null ||
        input.reviewedFollowUpAt !== null
      ) {
        ctx.addIssue({
          code: "custom",
          message: "Dismissed suggestions must not include reviewed fields.",
        });
      }
      return;
    }

    if (input.reviewedSummary === null) {
      ctx.addIssue({
        code: "custom",
        path: ["reviewedSummary"],
        message: "Reviewed summary is required before approving.",
      });
    }
  });

export type SaveAiReviewInput = z.infer<typeof SaveAiReviewInputSchema>;

export interface SaveAiReviewResponseDto {
  idempotentReplay: boolean;
  suggestion: AiSuggestion;
}
