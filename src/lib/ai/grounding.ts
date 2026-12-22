import type {
  AiAnalysisInput,
  AiAnalysisOutput,
  AiGroundingReport,
} from "./schemas";

const FOLLOW_UP_TIME_ZONE = "Asia/Kolkata";

const IST_DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: FOLLOW_UP_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

type CalendarDate = { year: number; month: number; day: number };
type ClockTime = { hour: number; minute: number };
type IstDateTime = CalendarDate & ClockTime & { second: number };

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

function getIstDateTime(value: string): IstDateTime | null {
  const timestampMs = Date.parse(value);
  if (!Number.isFinite(timestampMs)) return null;

  const parts = IST_DATE_TIME_FORMATTER.formatToParts(new Date(timestampMs));
  const partValue = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value);

  const result = {
    year: partValue("year"),
    month: partValue("month"),
    day: partValue("day"),
    hour: partValue("hour"),
    minute: partValue("minute"),
    second: partValue("second"),
  };

  return Object.values(result).every(Number.isInteger) ? result : null;
}

function isValidCalendarDate(
  year: number,
  month: number,
  day: number,
): boolean {
  if (
    year < 2000 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function addCalendarDays(date: CalendarDate, days: number): CalendarDate {
  const result = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: result.getUTCFullYear(),
    month: result.getUTCMonth() + 1,
    day: result.getUTCDate(),
  };
}

const MONTH_NUMBERS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

/**
 * Resolves only dates that are explicit and deterministic in the evidence.
 * Relative dates are anchored to the call's Asia/Kolkata calendar date.
 * Numeric dates use the DD/MM/YYYY convention used by this India-focused app.
 * Weekdays such as "Friday" and vague phrases such as "next week" are
 * intentionally not guessed.
 */
function extractExplicitDate(
  phrase: string,
  callOccurredAtUtc: string,
): CalendarDate | null {
  const normalized = normalizeForPhraseMatch(phrase);
  const callDateTime = getIstDateTime(callOccurredAtUtc);
  if (!callDateTime) return null;

  const datePattern =
    /\b(day after tomorrow|tomorrow|today)\b|\b(20\d{2})-(\d{1,2})-(\d{1,2})\b|\b(\d{1,2})[/.](\d{1,2})[/.](20\d{2})\b|\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(20\d{2})\b|\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?[,]?\s+(20\d{2})\b/gi;

  const candidates: CalendarDate[] = [];
  for (const match of normalized.matchAll(datePattern)) {
    let candidate: CalendarDate | null = null;

    if (match[1]) {
      if (
        /\b(?:not|never|except)\s+(?:the\s+)?(?:day after tomorrow|tomorrow|today)\b/i.test(
          normalized,
        )
      ) {
        return null;
      }
      const offset =
        match[1] === "today" ? 0 : match[1] === "tomorrow" ? 1 : 2;
      candidate = addCalendarDays(callDateTime, offset);
    } else if (match[2]) {
      candidate = {
        year: Number(match[2]),
        month: Number(match[3]),
        day: Number(match[4]),
      };
    } else if (match[5]) {
      candidate = {
        day: Number(match[5]),
        month: Number(match[6]),
        year: Number(match[7]),
      };
    } else if (match[8]) {
      candidate = {
        day: Number(match[8]),
        month: MONTH_NUMBERS[match[9]!.slice(0, 3)]!,
        year: Number(match[10]),
      };
    } else if (match[11]) {
      candidate = {
        month: MONTH_NUMBERS[match[11]!.slice(0, 3)]!,
        day: Number(match[12]),
        year: Number(match[13]),
      };
    }

    if (
      !candidate ||
      !isValidCalendarDate(candidate.year, candidate.month, candidate.day)
    ) {
      return null;
    }
    candidates.push(candidate);
  }

  // More than one date in the evidence is potentially contradictory. Fail closed.
  return candidates.length === 1 ? candidates[0]! : null;
}

/**
 * Extracts one unambiguous clock time. A 12-hour time must include AM/PM;
 * a 24-hour time is accepted only when its hour is 00 or 13–23. Bare values
 * such as "3:30" and "10 o'clock" are ambiguous and are not accepted.
 */
function extractExplicitClockTime(phrase: string): ClockTime | null {
  const normalized = normalizeForPhraseMatch(phrase);

  if (
    /\b(?:between|from)\b[^.;]{0,60}\b(?:and|to|through|until)\b/i.test(
      normalized,
    ) ||
    /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*[-–]\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i.test(
      normalized,
    )
  ) {
    return null;
  }

  const meridiemPattern =
    /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(a\.m\.|p\.m\.|am|pm)(?=\b|\s|[.,;!?)]|$)/gi;
  const meridiemMatches = [...normalized.matchAll(meridiemPattern)];
  const withoutMeridiemTimes = normalized.replace(meridiemPattern, " ");
  const militaryMatches = [
    ...withoutMeridiemTimes.matchAll(/\b([01]\d|2[0-3]):([0-5]\d)\b/g),
  ];
  const namedTimeMatches = [
    ...withoutMeridiemTimes.matchAll(/\b(noon|midday|midnight)\b/g),
  ];

  if (
    meridiemMatches.length + militaryMatches.length + namedTimeMatches.length !==
    1
  ) {
    return null;
  }

  if (meridiemMatches.length === 1) {
    const match = meridiemMatches[0]!;
    const rawHour = Number(match[1]);
    const minute = Number(match[2] ?? 0);
    const meridiem = match[3]!.replace(/\./g, "").toLowerCase();
    return {
      hour: rawHour % 12 + (meridiem === "pm" ? 12 : 0),
      minute,
    };
  }

  if (namedTimeMatches.length === 1) {
    const namedTime = namedTimeMatches[0]![1];
    return {
      hour: namedTime === "midnight" ? 0 : 12,
      minute: 0,
    };
  }

  if (militaryMatches.length === 1) {
    const match = militaryMatches[0]!;
    const hour = Number(match[1]);
    // 01:00–12:59 could be either AM/PM or 24-hour notation; do not guess.
    if (hour !== 0 && hour < 13) return null;
    return { hour, minute: Number(match[2]) };
  }

  return null;
}

/**
 * Detects whether a follow-up phrase states one unambiguous clock time.
 * Vague windows, ranges, and clock values without AM/PM when they could be
 * interpreted as 12-hour time return false.
 */
export function hasExplicitClockTime(phrase: string): boolean {
  return extractExplicitClockTime(phrase) !== null;
}

function timestampMatchesEvidence(
  timestamp: string,
  expectedDate: CalendarDate,
  expectedTime: ClockTime,
): boolean {
  const actual = getIstDateTime(timestamp);
  if (!actual) return false;
  return (
    actual.year === expectedDate.year &&
    actual.month === expectedDate.month &&
    actual.day === expectedDate.day &&
    actual.hour === expectedTime.hour &&
    actual.minute === expectedTime.minute &&
    actual.second === 0
  );
}

/**
 * Post-generation grounding guard. Never trusts model-reported evidence or
 * timestamps blindly:
 * - Unverified interest evidence downgrades interestLevel -> insufficient_evidence.
 * - Unverified follow-up evidence drops both followUpEvidence and suggestedFollowUpAt.
 * - A follow-up timestamp is retained only when the cited phrase is present in
 *   the notes and independently states the same explicit IST date and time.
 * - Vague, ambiguous, mismatched, past, or invalid values require caller input.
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
    // Migration 0002 enforces: insufficient_evidence => ai_interest_evidence IS NULL.
    interestEvidence = null;
    downgradedFields.push("interestEvidence");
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
      } else {
        const explicitDate = extractExplicitDate(
          followUpEvidence,
          input.callOccurredAtUtc,
        );
        const explicitTime = extractExplicitClockTime(followUpEvidence);

        if (!explicitDate) {
          suggestedFollowUpAt = null;
          followUpNeedsManualTime = true;
          followUpDroppedReason = "AMBIGUOUS_DATE_PHRASE";
          downgradedFields.push("suggestedFollowUpAt");
        } else if (!explicitTime) {
          suggestedFollowUpAt = null;
          followUpNeedsManualTime = true;
          followUpDroppedReason = "AMBIGUOUS_TIME_PHRASE";
          downgradedFields.push("suggestedFollowUpAt");
        } else if (
          !timestampMatchesEvidence(
            suggestedFollowUpAt,
            explicitDate,
            explicitTime,
          )
        ) {
          suggestedFollowUpAt = null;
          followUpNeedsManualTime = true;
          followUpDroppedReason = "TIMESTAMP_MISMATCH";
          downgradedFields.push("suggestedFollowUpAt");
        } else {
          suggestedFollowUpAt = new Date(parsedMs).toISOString();
        }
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
