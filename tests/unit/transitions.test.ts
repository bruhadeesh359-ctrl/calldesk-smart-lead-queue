import { describe, expect, it } from "vitest";
import {
  LeadRecordSchema,
  type CallOutcome,
  type InterestLevel,
  type LeadRecord,
  type LeadStatus,
} from "@/lib/domain/schemas";
import {
  applyCallOutcomeTransition,
  applyOptOutTransition,
  applyReviewedAiToLead,
} from "@/lib/domain/transitions";

const NOW = new Date("2026-12-21T15:30:00.000Z");
const PAST_FOLLOW_UP = "2026-12-21T12:00:00.000Z";
const FUTURE_FOLLOW_UP = "2026-12-22T10:30:00.000Z";

function makeLead(overrides: Partial<LeadRecord> = {}): LeadRecord {
  return {
    id: "11111111-1111-4111-8111-111111111101",
    customerName: "Arjun Rao",
    phoneMasked: "+91 XXXXX 0102",
    requestedAmountInr: 1250000,
    source: "partner_referral",
    status: "new",
    interestLevel: null,
    nextFollowUpAt: null,
    isOptedOut: false,
    optedOutAt: null,
    optOutReason: null,
    lastContactedAt: null,
    lastCallOutcome: null,
    callAttemptCount: 0,
    createdAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-20T09:00:00.000Z",
    ...overrides,
  };
}

function makeLeadForStatus(status: LeadStatus): LeadRecord {
  if (status === "callback_scheduled") {
    return makeLead({
      status,
      interestLevel: "warm",
      nextFollowUpAt: PAST_FOLLOW_UP,
      lastContactedAt: "2026-12-20T12:00:00.000Z",
      lastCallOutcome: "call_back",
      callAttemptCount: 1,
    });
  }
  if (status === "interested") {
    return makeLead({
      status,
      interestLevel: "hot",
      nextFollowUpAt: PAST_FOLLOW_UP,
      lastContactedAt: "2026-12-20T12:00:00.000Z",
      lastCallOutcome: "answered",
      callAttemptCount: 1,
    });
  }
  if (status === "not_interested") {
    return makeLead({
      status,
      interestLevel: null,
      nextFollowUpAt: null,
      lastContactedAt: "2026-12-20T12:00:00.000Z",
      lastCallOutcome: "not_interested",
      callAttemptCount: 1,
    });
  }
  return makeLead({
    status,
    interestLevel: status === "contacted" ? "warm" : null,
    nextFollowUpAt: status === "contacted" ? PAST_FOLLOW_UP : null,
    lastContactedAt: status === "new" ? null : "2026-12-20T12:00:00.000Z",
    lastCallOutcome:
      status === "new"
        ? null
        : status === "attempted"
          ? "no_answer"
          : "answered",
    callAttemptCount: status === "new" ? 0 : 1,
  });
}

interface MatrixRow {
  status: LeadStatus;
  outcome: CallOutcome;
  followUpAtUtc: string | null;
  reopenConfirmed?: boolean;
  expectedOk: boolean;
  expectedStatus?: LeadStatus;
  expectedFollowUp?: string | null;
  expectedInterest?: InterestLevel | null;
  expectedErrorCode?: string;
}

const FULL_STATUS_OUTCOME_MATRIX: MatrixRow[] = [
  // new (4 outcomes)
  { status: "new", outcome: "answered", followUpAtUtc: null, expectedOk: true, expectedStatus: "contacted", expectedFollowUp: null, expectedInterest: null },
  { status: "new", outcome: "no_answer", followUpAtUtc: null, expectedOk: true, expectedStatus: "attempted", expectedFollowUp: null, expectedInterest: null },
  { status: "new", outcome: "call_back", followUpAtUtc: FUTURE_FOLLOW_UP, expectedOk: true, expectedStatus: "callback_scheduled", expectedFollowUp: FUTURE_FOLLOW_UP, expectedInterest: null },
  { status: "new", outcome: "not_interested", followUpAtUtc: null, expectedOk: true, expectedStatus: "not_interested", expectedFollowUp: null, expectedInterest: null },

  // attempted (4 outcomes)
  { status: "attempted", outcome: "answered", followUpAtUtc: null, expectedOk: true, expectedStatus: "contacted", expectedFollowUp: null, expectedInterest: null },
  { status: "attempted", outcome: "no_answer", followUpAtUtc: null, expectedOk: true, expectedStatus: "attempted", expectedFollowUp: null, expectedInterest: null },
  { status: "attempted", outcome: "call_back", followUpAtUtc: FUTURE_FOLLOW_UP, expectedOk: true, expectedStatus: "callback_scheduled", expectedFollowUp: FUTURE_FOLLOW_UP, expectedInterest: null },
  { status: "attempted", outcome: "not_interested", followUpAtUtc: null, expectedOk: true, expectedStatus: "not_interested", expectedFollowUp: null, expectedInterest: null },

  // contacted (has stale overdue callback to prove clearing on answered/no_answer)
  { status: "contacted", outcome: "answered", followUpAtUtc: null, expectedOk: true, expectedStatus: "contacted", expectedFollowUp: null, expectedInterest: "warm" },
  { status: "contacted", outcome: "no_answer", followUpAtUtc: null, expectedOk: true, expectedStatus: "contacted", expectedFollowUp: null, expectedInterest: "warm" },
  { status: "contacted", outcome: "call_back", followUpAtUtc: FUTURE_FOLLOW_UP, expectedOk: true, expectedStatus: "callback_scheduled", expectedFollowUp: FUTURE_FOLLOW_UP, expectedInterest: "warm" },
  { status: "contacted", outcome: "not_interested", followUpAtUtc: null, expectedOk: true, expectedStatus: "not_interested", expectedFollowUp: null, expectedInterest: null },

  // callback_scheduled (overdue callback cleared unless rescheduled)
  { status: "callback_scheduled", outcome: "answered", followUpAtUtc: null, expectedOk: true, expectedStatus: "contacted", expectedFollowUp: null, expectedInterest: "warm" },
  { status: "callback_scheduled", outcome: "no_answer", followUpAtUtc: null, expectedOk: true, expectedStatus: "attempted", expectedFollowUp: null, expectedInterest: "warm" },
  { status: "callback_scheduled", outcome: "call_back", followUpAtUtc: FUTURE_FOLLOW_UP, expectedOk: true, expectedStatus: "callback_scheduled", expectedFollowUp: FUTURE_FOLLOW_UP, expectedInterest: "warm" },
  { status: "callback_scheduled", outcome: "not_interested", followUpAtUtc: null, expectedOk: true, expectedStatus: "not_interested", expectedFollowUp: null, expectedInterest: null },

  // interested (retains interested status across active outcomes; clears on not_interested)
  { status: "interested", outcome: "answered", followUpAtUtc: null, expectedOk: true, expectedStatus: "interested", expectedFollowUp: null, expectedInterest: "hot" },
  { status: "interested", outcome: "no_answer", followUpAtUtc: null, expectedOk: true, expectedStatus: "interested", expectedFollowUp: null, expectedInterest: "hot" },
  { status: "interested", outcome: "call_back", followUpAtUtc: FUTURE_FOLLOW_UP, expectedOk: true, expectedStatus: "interested", expectedFollowUp: FUTURE_FOLLOW_UP, expectedInterest: "hot" },
  { status: "interested", outcome: "not_interested", followUpAtUtc: null, expectedOk: true, expectedStatus: "not_interested", expectedFollowUp: null, expectedInterest: null },

  // not_interested without reopenConfirmed (blocked except staying not_interested)
  { status: "not_interested", outcome: "answered", followUpAtUtc: null, expectedOk: false, expectedErrorCode: "LEAD_NOT_INTERESTED_REOPEN_REQUIRED" },
  { status: "not_interested", outcome: "no_answer", followUpAtUtc: null, expectedOk: false, expectedErrorCode: "LEAD_NOT_INTERESTED_REOPEN_REQUIRED" },
  { status: "not_interested", outcome: "call_back", followUpAtUtc: FUTURE_FOLLOW_UP, expectedOk: false, expectedErrorCode: "LEAD_NOT_INTERESTED_REOPEN_REQUIRED" },
  { status: "not_interested", outcome: "not_interested", followUpAtUtc: null, expectedOk: true, expectedStatus: "not_interested", expectedFollowUp: null, expectedInterest: null },
];

const ALL_STATUSES: LeadStatus[] = [
  "new",
  "attempted",
  "contacted",
  "callback_scheduled",
  "interested",
  "not_interested",
];

const ALL_OUTCOMES: CallOutcome[] = [
  "answered",
  "no_answer",
  "call_back",
  "not_interested",
];

describe("applyCallOutcomeTransition — full 6x4 status/outcome matrix", () => {
  it.each(FULL_STATUS_OUTCOME_MATRIX)(
    "$status + $outcome (followUp=$followUpAtUtc)",
    (row) => {
      const lead = makeLeadForStatus(row.status);
      const originalSnapshot = structuredClone(lead);
      const notes =
        row.outcome === "no_answer" ? "" : `Call logged: ${row.outcome}`;

      const result = applyCallOutcomeTransition(
        lead,
        {
          outcome: row.outcome,
          notes,
          followUpAtUtc: row.followUpAtUtc,
          reopenConfirmed: row.reopenConfirmed,
        },
        NOW,
      );

      // Input lead must never be mutated.
      expect(lead).toEqual(originalSnapshot);

      if (!row.expectedOk) {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.code).toBe(row.expectedErrorCode);
        }
        return;
      }

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      const updated = result.value.lead;
      // Validate complete LeadRecordSchema invariants (incl. callback_scheduled => non-null nextFollowUpAt).
      expect(LeadRecordSchema.safeParse(updated).success).toBe(true);
      expect(updated.status).toBe(row.expectedStatus);
      expect(updated.nextFollowUpAt).toBe(row.expectedFollowUp);
      expect(updated.interestLevel).toBe(row.expectedInterest);
      expect(updated.lastCallOutcome).toBe(row.outcome);
      expect(updated.lastContactedAt).toBe(NOW.toISOString());
      expect(updated.callAttemptCount).toBe(lead.callAttemptCount + 1);
      if (updated.status === "callback_scheduled") {
        expect(updated.nextFollowUpAt).not.toBeNull();
      }
      expect(result.value.callLogDraft).toEqual({
        leadId: lead.id,
        outcome: row.outcome,
        notes,
        requestedFollowUpAt: row.expectedFollowUp,
        occurredAt: NOW.toISOString(),
      });
    },
  );

  it.each([
    { outcome: "answered" as const, expectedStatus: "contacted" as const, expectedFollowUp: null },
    { outcome: "no_answer" as const, expectedStatus: "attempted" as const, expectedFollowUp: null },
    { outcome: "call_back" as const, expectedStatus: "callback_scheduled" as const, expectedFollowUp: FUTURE_FOLLOW_UP },
  ])(
    "reopens not_interested lead explicitly when reopenConfirmed=true ($outcome)",
    ({ outcome, expectedStatus, expectedFollowUp }) => {
      const lead = makeLeadForStatus("not_interested");
      const res = applyCallOutcomeTransition(
        lead,
        {
          outcome,
          notes: outcome === "no_answer" ? "" : "Customer asked to reopen",
          followUpAtUtc: outcome === "call_back" ? FUTURE_FOLLOW_UP : null,
          reopenConfirmed: true,
        },
        NOW,
      );
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(LeadRecordSchema.safeParse(res.value.lead).success).toBe(true);
      expect(res.value.lead.status).toBe(expectedStatus);
      expect(res.value.lead.nextFollowUpAt).toBe(expectedFollowUp);
    },
  );

  it.each([
    "new",
    "attempted",
    "contacted",
    "callback_scheduled",
    "interested",
  ] as const)(
    "schedules future follow-up when explicitly provided on answered or no_answer (%s)",
    (status) => {
      for (const outcome of ["answered", "no_answer"] as const) {
        const lead = makeLeadForStatus(status);
        const res = applyCallOutcomeTransition(
          lead,
          {
            outcome,
            notes: outcome === "no_answer" ? "" : "Scheduled follow-up call",
            followUpAtUtc: FUTURE_FOLLOW_UP,
          },
          NOW,
        );
        expect(res.ok).toBe(true);
        if (!res.ok) continue;
        expect(LeadRecordSchema.safeParse(res.value.lead).success).toBe(true);
        expect(res.value.lead.status).toBe(
          status === "interested" ? "interested" : "callback_scheduled",
        );
        expect(res.value.lead.nextFollowUpAt).toBe(FUTURE_FOLLOW_UP);
      }
    },
  );

  it.each(ALL_STATUSES.flatMap((status) => ALL_OUTCOMES.map((outcome) => ({ status, outcome }))))(
    "blocks call logging when opted out ($status + $outcome)",
    ({ status, outcome }) => {
      const base = makeLeadForStatus(status);
      const optedOut: LeadRecord = {
        ...base,
        status: status === "callback_scheduled" ? "contacted" : status,
        nextFollowUpAt: null,
        isOptedOut: true,
        optedOutAt: "2026-12-20T12:00:00.000Z",
        optOutReason: "DND requested",
      };
      const res = applyCallOutcomeTransition(
        optedOut,
        {
          outcome,
          notes: outcome === "no_answer" ? "" : "Attempt on opted-out lead",
          followUpAtUtc: outcome === "call_back" ? FUTURE_FOLLOW_UP : null,
          reopenConfirmed: true,
        },
        NOW,
      );
      expect(res).toMatchObject({ ok: false, code: "LEAD_OPTED_OUT" });
    },
  );
});

describe("applyCallOutcomeTransition — invalid inputs and guardrails", () => {
  it("requires strictly future follow-up for call_back", () => {
    const lead = makeLead({ status: "new" });
    expect(
      applyCallOutcomeTransition(
        lead,
        { outcome: "call_back", notes: "Callback needed", followUpAtUtc: null },
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "FOLLOW_UP_REQUIRED" });

    expect(
      applyCallOutcomeTransition(
        lead,
        {
          outcome: "call_back",
          notes: "Callback at now",
          followUpAtUtc: NOW.toISOString(),
        },
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "FOLLOW_UP_NOT_IN_FUTURE" });

    expect(
      applyCallOutcomeTransition(
        lead,
        {
          outcome: "call_back",
          notes: "Callback in past",
          followUpAtUtc: PAST_FOLLOW_UP,
        },
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "FOLLOW_UP_NOT_IN_FUTURE" });
  });

  it("rejects scheduling a follow-up on not_interested and rejects invalid timestamps", () => {
    const lead = makeLead({ status: "interested", interestLevel: "hot" });
    expect(
      applyCallOutcomeTransition(
        lead,
        {
          outcome: "not_interested",
          notes: "Customer declined loan",
          followUpAtUtc: FUTURE_FOLLOW_UP,
        },
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "FOLLOW_UP_NOT_ALLOWED" });

    expect(
      applyCallOutcomeTransition(
        lead,
        {
          outcome: "answered",
          notes: "Spoke briefly",
          followUpAtUtc: "2026-12-22T10:30:00",
        },
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "INVALID_TIMESTAMP" });

    expect(
      applyCallOutcomeTransition(
        lead,
        { outcome: "no_answer", notes: "", followUpAtUtc: null },
        new Date("invalid"),
      ),
    ).toMatchObject({ ok: false, code: "INVALID_TIMESTAMP" });
  });

  it("refuses blank notes for answered, call_back, and not_interested", () => {
    const lead = makeLead();
    for (const outcome of ["answered", "call_back", "not_interested"] as const) {
      expect(
        applyCallOutcomeTransition(
          lead,
          {
            outcome,
            notes: "   ",
            followUpAtUtc: outcome === "call_back" ? FUTURE_FOLLOW_UP : null,
          },
          NOW,
        ),
      ).toMatchObject({ ok: false, code: "INVALID_NOTES" });
    }
  });
});

describe("applyOptOutTransition and applyReviewedAiToLead", () => {
  it.each([
    { lastCallOutcome: "call_back" as const, expectedStatus: "contacted" as const },
    { lastCallOutcome: "answered" as const, expectedStatus: "contacted" as const },
    { lastCallOutcome: "no_answer" as const, expectedStatus: "attempted" as const },
    { lastCallOutcome: null, expectedStatus: "new" as const },
  ])(
    "clears active callback and never leaves callback_scheduled without follow-up on opt-out (lastCallOutcome=$lastCallOutcome)",
    ({ lastCallOutcome, expectedStatus }) => {
      const scheduled = makeLead({
        status: "callback_scheduled",
        nextFollowUpAt: FUTURE_FOLLOW_UP,
        lastCallOutcome,
      });
      const res = applyOptOutTransition(
        scheduled,
        true,
        "Customer requested DND",
        NOW,
      );
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(LeadRecordSchema.safeParse(res.value).success).toBe(true);
      expect(res.value.isOptedOut).toBe(true);
      expect(res.value.nextFollowUpAt).toBeNull();
      expect(res.value.status).toBe(expectedStatus);
      expect(res.value.optOutReason).toBe("Customer requested DND");
    },
  );

  it("never modifies official lead status when applying caller-reviewed AI values", () => {
    const lead = makeLead({
      status: "contacted",
      interestLevel: null,
      nextFollowUpAt: null,
    });

    const unchanged = applyReviewedAiToLead(
      lead,
      { interestLevel: "hot", followUpAtUtc: FUTURE_FOLLOW_UP },
      { applyInterestLevel: false, applyFollowUp: false },
      NOW,
    );
    expect(unchanged.ok).toBe(true);
    if (unchanged.ok) {
      expect(unchanged.value).toEqual(lead);
    }

    const applied = applyReviewedAiToLead(
      lead,
      { interestLevel: "hot", followUpAtUtc: FUTURE_FOLLOW_UP },
      { applyInterestLevel: true, applyFollowUp: true },
      NOW,
    );
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect(LeadRecordSchema.safeParse(applied.value).success).toBe(true);
      expect(applied.value.status).toBe("contacted");
      expect(applied.value.isOptedOut).toBe(false);
      expect(applied.value.interestLevel).toBe("hot");
      expect(applied.value.nextFollowUpAt).toBe(FUTURE_FOLLOW_UP);
    }

    expect(
      applyReviewedAiToLead(
        lead,
        { interestLevel: "hot", followUpAtUtc: null },
        { applyInterestLevel: false, applyFollowUp: true },
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "FOLLOW_UP_REQUIRED" });

    expect(
      applyReviewedAiToLead(
        lead,
        { interestLevel: "hot", followUpAtUtc: PAST_FOLLOW_UP },
        { applyInterestLevel: false, applyFollowUp: true },
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "FOLLOW_UP_NOT_IN_FUTURE" });

    const notInterested = makeLeadForStatus("not_interested");
    expect(
      applyReviewedAiToLead(
        notInterested,
        { interestLevel: "hot", followUpAtUtc: FUTURE_FOLLOW_UP },
        { applyInterestLevel: true, applyFollowUp: false },
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "AI_TARGET_INELIGIBLE" });

    const optedOut = makeLead({
      status: "contacted",
      isOptedOut: true,
      optedOutAt: "2026-12-20T12:00:00.000Z",
    });
    expect(
      applyReviewedAiToLead(
        optedOut,
        { interestLevel: "hot", followUpAtUtc: FUTURE_FOLLOW_UP },
        { applyInterestLevel: true, applyFollowUp: false },
        NOW,
      ),
    ).toMatchObject({ ok: false, code: "AI_TARGET_INELIGIBLE" });
  });
});
