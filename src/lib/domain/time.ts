import { z } from "zod";

export const IST_TIMEZONE = "Asia/Kolkata";
export const IST_OFFSET = "+05:30";
export const IST_OFFSET_MS = 330 * 60 * 1000;

const UTC_ISO_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

const IST_INPUT_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(\+05:30)?$/;

const DATE_KEY_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: IST_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const IST_DATE_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIMEZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
});

const IST_SHORT_DATE_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIMEZONE,
  day: "numeric",
  month: "short",
});

const IST_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: IST_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const IST_INPUT_PARTS_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: IST_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function isValidCalendarDateTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): boolean {
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day &&
    probe.getUTCHours() === hour &&
    probe.getUTCMinutes() === minute &&
    probe.getUTCSeconds() === second
  );
}

function assertValidDate(date: Date, label: string): void {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ${label} Date`);
  }
}

export function isValidUtcTimestamp(value: string): boolean {
  const match = UTC_ISO_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  return isValidCalendarDateTime(year, month, day, hour, minute, second);
}

/**
 * Strict UTC ISO-8601 timestamp ending in "Z".
 * Rejects timezone-less strings and non-UTC offsets.
 */
export const UtcTimestampSchema = z
  .string()
  .refine(
    isValidUtcTimestamp,
    "Timestamp must be a valid ISO-8601 UTC string ending in Z",
  );

export type UtcTimestamp = z.infer<typeof UtcTimestampSchema>;

export const FollowUpTimestampSchema = UtcTimestampSchema;
export const NullableFollowUpTimestampSchema = UtcTimestampSchema.nullable();

export type FollowUpTimestamp = UtcTimestamp;

export function parseUtcTimestamp(value: string): Date {
  if (!isValidUtcTimestamp(value)) {
    throw new Error(
      `Invalid UTC timestamp "${value}". Expected valid ISO-8601 UTC ending in "Z".`,
    );
  }
  const parsed = new Date(value);
  assertValidDate(parsed, "UTC timestamp");
  return parsed;
}

export function toUtcIsoString(date: Date): UtcTimestamp {
  assertValidDate(date, "UTC");
  return date.toISOString();
}

function normalizeToDate(input: string | Date): Date {
  if (input instanceof Date) {
    assertValidDate(input, "timestamp");
    return input;
  }
  return parseUtcTimestamp(input);
}

/**
 * Converts an explicit Asia/Kolkata caller input string to a canonical UTC ISO string.
 * Accepts "YYYY-MM-DDTHH:mm", "YYYY-MM-DDTHH:mm:ss", or the same with "+05:30".
 * Rejects UTC "Z" strings and non-IST offsets to avoid silent timezone confusion.
 */
export function parseIstInputToUtc(rawInput: string): UtcTimestamp {
  const input = rawInput.trim();
  const match = IST_INPUT_PATTERN.exec(input);
  if (!match) {
    throw new Error(
      `Invalid IST date/time "${rawInput}". Expected YYYY-MM-DDTHH:mm(:ss) in Asia/Kolkata (+05:30).`,
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);

  if (!isValidCalendarDateTime(year, month, day, hour, minute, second)) {
    throw new Error(`Invalid calendar date/time in IST input "${rawInput}".`);
  }

  const istAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  return new Date(istAsUtcMs - IST_OFFSET_MS).toISOString();
}

export function tryParseIstInputToUtc(rawInput: string): UtcTimestamp | null {
  try {
    return parseIstInputToUtc(rawInput);
  } catch {
    return null;
  }
}

export function formatUtcToIstDate(utcInput: string | Date): string {
  return IST_DATE_FORMATTER.format(normalizeToDate(utcInput));
}

export function formatUtcToIstShortDate(utcInput: string | Date): string {
  return IST_SHORT_DATE_FORMATTER.format(normalizeToDate(utcInput));
}

export function formatUtcToIstTime(utcInput: string | Date): string {
  return IST_TIME_FORMATTER.format(normalizeToDate(utcInput));
}

export function formatUtcToIstDateTime(utcInput: string | Date): string {
  const date = normalizeToDate(utcInput);
  return `${IST_DATE_FORMATTER.format(date)}, ${IST_TIME_FORMATTER.format(date)} IST`;
}

export function formatUtcToIstShortDateTime(utcInput: string | Date): string {
  const date = normalizeToDate(utcInput);
  return `${IST_SHORT_DATE_FORMATTER.format(date)}, ${IST_TIME_FORMATTER.format(date)} IST`;
}

/**
 * Formats a UTC instant for an HTML `<input type="datetime-local">` interpreted as IST.
 */
export function formatUtcToIstInputValue(utcInput: string | Date): string {
  const parts = IST_INPUT_PARTS_FORMATTER.formatToParts(
    normalizeToDate(utcInput),
  );
  const lookup = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${lookup("year")}-${lookup("month")}-${lookup("day")}T${lookup("hour")}:${lookup("minute")}`;
}

/**
 * Returns the IST calendar date key ("YYYY-MM-DD").
 */
export function getIstDateKey(utcInput: string | Date): string {
  return DATE_KEY_FORMATTER.format(normalizeToDate(utcInput));
}

export function isSameIstDay(a: string | Date, b: string | Date): boolean {
  return getIstDateKey(a) === getIstDateKey(b);
}

export type CallbackTiming = "overdue" | "due_now" | "upcoming";

/**
 * Exact millisecond comparison with zero grace period:
 * - scheduled < now  => "overdue"
 * - scheduled == now => "due_now"
 * - scheduled > now  => "upcoming"
 */
export function classifyCallbackTiming(
  scheduledUtc: string | Date,
  nowUtc: Date,
): CallbackTiming {
  assertValidDate(nowUtc, "nowUtc");
  const scheduledMs = normalizeToDate(scheduledUtc).getTime();
  const nowMs = nowUtc.getTime();
  if (scheduledMs < nowMs) {
    return "overdue";
  }
  if (scheduledMs === nowMs) {
    return "due_now";
  }
  return "upcoming";
}

/**
 * Concise duration text for overdue/waiting explanations.
 */
export function formatDuration(ms: number): string {
  const safeMs = Math.max(0, ms);
  const minuteMs = 60 * 1000;
  const hourMs = 60 * minuteMs;
  const dayMs = 24 * hourMs;

  if (safeMs < minuteMs) {
    return "< 1m";
  }
  if (safeMs < hourMs) {
    const minutes = Math.floor(safeMs / minuteMs);
    return `${minutes}m`;
  }
  if (safeMs < dayMs) {
    const hours = Math.floor(safeMs / hourMs);
    const minutes = Math.floor((safeMs % hourMs) / minuteMs);
    return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
  }
  const days = Math.floor(safeMs / dayMs);
  const hours = Math.floor((safeMs % dayMs) / hourMs);
  return hours === 0 ? `${days}d` : `${days}d ${hours}h`;
}
