import type {
  AiAnalysisInput,
  AiAnalysisOutput,
  AiGroundingReport,
} from "./schemas";

function normalizeForPhraseMatch(text: string): string {
  return text
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Verifies that an AI-cited evidence phrase genuinely appears verbatim
 * (case- and whitespace-normalized) in the original call notes.
 */
export function isPhraseInNotes(phrase: string | null, notes: string): boolean {
  if (!phrase) return false;
  const normalizedPhrase = normalizeForPhraseMatch(phrase);
  if (normalizedPhrase.length < 2) return false;
  const normalizedNotes = normalizeForPhraseMatch(notes);
  return normalizedNotes.includes(normalizedPhrase);
}

/**
 * Detects whether a follow-up phrase states an explicit clock time (not merely
 * vague windows like "tomorrow morning", "afternoon", or "next week").
 */
export function hasExplicitClockTime(phrase: string): boolean {
  const normalized = normalizeForPhraseMatch(phrase);
  // Matches e.g. "3 pm", "3:30pm", "11:00 am", "14:30", "10 o'clock", "noon", "midnight"
  if (/\b(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:am|pm))?\b/i.test(normalized)) {
    return true;
  }
  if (/\b(?:1[0-2]|0?[1-9])\s*(?:am|pm|a\.m\.|p\.m\.|o'clock)\b/i.test(normalized)) {
    return true;
  }
  if (/\b(?:noon|midday|midnight)\b/i.test(normalized)) {
    return true;
  }
  return false;
}

/**
 * Post-generation grounding guard. Never trusts model-reported evidence or
 * timestamps blindly:
 * - Unverified interest evidence downgrades interestLevel -> insufficient_evidence.
 * - Unverified follow-up evidence drops both followUpEvidence and suggestedFollowUpAt.
 * - Ambiguous phrases without an explicit clock time drop suggestedFollowUpAt
 *   while retaining verified followUpEvidence so callers choose the time manually.
 * - Past or invalid follow-up timestamps relative to callOccurredAtUtc are dropped.
 */
export function verifyAndNormalizeAiOutput(
  output: AiAnalysisOutput,
  input: AiAnalysisInput,
): { suggestion: AiAnalysisOutput; grounding: AiGroundingReport } {
  const downgradedFields: string[] = [];
  let interestLevel = output.interestLevel;
  let interestEvidence = output.interestEvidence;
  let suggestedFollowUpAt = output.suggestedFollowUpAt;
  let followUpEvidence = output.followUpEvidence;
  let interestEvidenceVerified = false;
  let followUpEvidenceVerified = false;
  let followUpDroppedReason: AiGroundingReport["followUpDroppedReason"] = null;
  let followUpNeedsManualTime = false;

  // 1. Verify interest evidence
  if (interestLevel !== "insufficient_evidence") {
    if (isPhraseInNotes(interestEvidence, input.notes)) {
      interestEvidenceVerified = true;
    } else {
      interestLevel = "insufficient_evidence";
      interestEvidence = null;
      downgradedFields.push("interestLevel", "interestEvidence");
    }
  } else if (interestEvidence !== null) {
    if (isPhraseInNotes(interestEvidence, input.notes)) {
      interestEvidenceVerified = true;
    } else {
      interestEvidence = null;
      downgradedFields.push("interestEvidence");
    }
  }

  // 2. Verify follow-up evidence and timestamp
  const hasEvidence = followUpEvidence !== null;
  const hasTimestamp = suggestedFollowUpAt !== null;

  if (hasEvidence) {
    if (isPhraseInNotes(followUpEvidence, input.notes)) {
      followUpEvidenceVerified = true;
    } else {
      followUpEvidence = null;
      suggestedFollowUpAt = null;
      followUpDroppedReason = "UNGROUNDED_EVIDENCE";
      downgradedFields.push("followUpEvidence");
      if (hasTimestamp) {
        downgradedFields.push("suggestedFollowUpAt");
      }
    }
  } else if (hasTimestamp) {
    suggestedFollowUpAt = null;
    followUpDroppedReason = "MISSING_EVIDENCE";
    downgradedFields.push("suggestedFollowUpAt");
  }

  if (followUpEvidenceVerified && followUpEvidence !== null) {
    if (suggestedFollowUpAt !== null) {
      const parsedMs = Date.parse(suggestedFollowUpAt);
      const callMs = Date.parse(input.callOccurredAtUtc);

      if (Number.isNaN(parsedMs)) {
        suggestedFollowUpAt = null;
        followUpNeedsManualTime = true;
        followUpDroppedReason = "INVALID_TIMESTAMP";
        downgradedFields.push("suggestedFollowUpAt");
      } else if (parsedMs <= callMs) {
        suggestedFollowUpAt = null;
        followUpNeedsManualTime = true;
        followUpDroppedReason = "TIMESTAMP_NOT_IN_FUTURE";
        downgradedFields.push("suggestedFollowUpAt");
      } else if (!hasExplicitClockTime(followUpEvidence)) {
        suggestedFollowUpAt = null;
        followUpNeedsManualTime = true;
        followUpDroppedReason = "AMBIGUOUS_TIME_PHRASE";
        downgradedFields.push("suggestedFollowUpAt");
      } else {
        suggestedFollowUpAt = new Date(parsedMs).toISOString();
      }
    } else {
      followUpNeedsManualTime = true;
    }
  }

  return {
    suggestion: {
      summary: output.summary.trim(),
      interestLevel,
      interestEvidence,
      suggestedNextAction:
        output.suggestedNextAction !== null
          ? output.suggestedNextAction.trim()
          : null,
      suggestedFollowUpAt,
      followUpEvidence,
      reasoning: output.reasoning.trim(),
    },
    grounding: {
      interestEvidenceVerified,
      followUpEvidenceVerified,
      followUpDroppedReason,
      followUpNeedsManualTime,
      downgradedFields,
    },
  };
}
