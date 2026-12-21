import { describe, expect, it } from "vitest";
import {
  UtcTimestampSchema,
  classifyCallbackTiming,
  formatDuration,
  formatUtcToIstDateTime,
  formatUtcToIstInputValue,
  formatUtcToIstTime,
  getIstDateKey,
  isSameIstDay,
  isValidUtcTimestamp,
  parseIstInputToUtc,
  parseUtcTimestamp,
  tryParseIstInputToUtc,
} from "@/lib/domain/time";

describe("UTC timestamp validation", () => {
  it("accepts strict ISO-8601 UTC strings ending in Z", () => {
    expect(isValidUtcTimestamp("2026-12-21T15:30:00Z")).toBe(true);
    expect(isValidUtcTimestamp("2026-12-21T15:30:00.123Z")).toBe(true);
    expect(UtcTimestampSchema.safeParse("2028-02-29T00:00:00Z").success).toBe(
      true,
    );
  });

  it.each([
    "2026-12-21T15:30:00",
    "2026-12-21T15:30",
    "2026-12-21T21:00:00+05:30",
    "2026-12-21T15:30:00-04:00",
    "2026-12-21 15:30:00Z",
    "2026-12-21T15:30:00z",
    "2026-02-29T10:00:00Z",
    "2026-02-30T10:00:00Z",
    "2026-04-31T10:00:00Z",
    "2026-13-01T10:00:00Z",
    "2026-12-21T24:00:00Z",
    "",
  ])("rejects ambiguous or invalid timestamp: %s", (value) => {
    expect(isValidUtcTimestamp(value)).toBe(false);
    expect(UtcTimestampSchema.safeParse(value).success).toBe(false);
    expect(() => parseUtcTimestamp(value)).toThrow();
  });
});

describe("IST <-> UTC conversion and midnight boundaries", () => {
  it("converts IST caller inputs accurately to UTC ISO strings", () => {
    expect(parseIstInputToUtc("2026-12-21T21:00")).toBe(
      "2026-12-21T15:30:00.000Z",
    );
    expect(parseIstInputToUtc("2026-12-21T16:00:30+05:30")).toBe(
      "2026-12-21T10:30:30.000Z",
    );
    expect(parseIstInputToUtc("2028-02-29T00:00")).toBe(
      "2028-02-28T18:30:00.000Z",
    );
  });

  it("handles IST midnight crossing into previous UTC day", () => {
    expect(parseIstInputToUtc("2026-12-22T00:00")).toBe(
      "2026-12-21T18:30:00.000Z",
    );
    expect(getIstDateKey("2026-12-21T18:29:59Z")).toBe("2026-12-21");
    expect(getIstDateKey("2026-12-21T18:30:00Z")).toBe("2026-12-22");
    expect(isSameIstDay("2026-12-21T18:29:59Z", "2026-12-21T18:30:00Z")).toBe(
      false,
    );
  });

  it("handles UTC midnight while staying on the same IST morning", () => {
    expect(getIstDateKey("2026-12-21T23:59:59Z")).toBe("2026-12-22");
    expect(getIstDateKey("2026-12-22T00:00:00Z")).toBe("2026-12-22");
    expect(isSameIstDay("2026-12-21T23:59:59Z", "2026-12-22T00:00:00Z")).toBe(
      true,
    );
    expect(formatUtcToIstTime("2026-12-22T00:00:00Z")).toBe("5:30 AM");
  });

  it("rejects UTC Z strings, foreign offsets, and impossible IST dates", () => {
    expect(tryParseIstInputToUtc("2026-12-21T15:30:00Z")).toBeNull();
    expect(tryParseIstInputToUtc("2026-12-21T15:30:00+02:00")).toBeNull();
    expect(tryParseIstInputToUtc("2026-02-29T10:00")).toBeNull();
    expect(tryParseIstInputToUtc("2026-12-32T10:00")).toBeNull();
    expect(tryParseIstInputToUtc("2026-12-21T25:00")).toBeNull();
  });

  it("formats UTC timestamps into IST display and input values consistently", () => {
    expect(formatUtcToIstDateTime("2026-12-21T18:30:00Z")).toBe(
      "22 Dec 2026, 12:00 AM IST",
    );
    expect(formatUtcToIstDateTime("2026-12-21T15:35:00Z")).toBe(
      "21 Dec 2026, 9:05 PM IST",
    );
    expect(formatUtcToIstInputValue("2026-12-21T18:30:00Z")).toBe(
      "2026-12-22T00:00",
    );
  });
});

describe("exact callback timing boundaries (zero grace period)", () => {
  const nowUtc = new Date("2026-12-21T15:30:00.000Z");

  it("classifies < now as overdue, === now as due_now, and > now as upcoming", () => {
    expect(
      classifyCallbackTiming("2026-12-21T15:29:59.999Z", nowUtc),
    ).toBe("overdue");
    expect(classifyCallbackTiming("2026-12-21T15:30:00.000Z", nowUtc)).toBe(
      "due_now",
    );
    expect(
      classifyCallbackTiming("2026-12-21T15:30:00.001Z", nowUtc),
    ).toBe("upcoming");
  });

  it("formats durations cleanly without showing 0m", () => {
    expect(formatDuration(1)).toBe("< 1m");
    expect(formatDuration(59_000)).toBe("< 1m");
    expect(formatDuration(15 * 60_000)).toBe("15m");
    expect(formatDuration(2 * 3_600_000)).toBe("2h");
    expect(formatDuration(2 * 3_600_000 + 15 * 60_000)).toBe("2h 15m");
    expect(formatDuration(28 * 3_600_000)).toBe("1d 4h");
    expect(formatDuration(72 * 3_600_000)).toBe("3d");
  });
});
