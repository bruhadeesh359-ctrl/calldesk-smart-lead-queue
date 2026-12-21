import { describe, expect, it } from "vitest";
import { rankLeads } from "@/lib/domain/ranking";
import type { LeadRecord } from "@/lib/domain/schemas";

const NOW = new Date("2026-12-21T15:30:00.000Z");

function makeLead(idSuffix: string, overrides: Partial<LeadRecord> = {}): LeadRecord {
  const id = `00000000-0000-4000-8000-${idSuffix.padStart(12, "0")}`;
  return {
    id,
    customerName: `Lead ${idSuffix}`,
    phoneMasked: `+91 XXXXX ${idSuffix.padStart(4, "0").slice(-4)}`,
    requestedAmountInr: 500000,
    source: "website_form",
    status: "new",
    interestLevel: null,
    nextFollowUpAt: null,
    isOptedOut: false,
    optedOutAt: null,
    optOutReason: null,
    lastContactedAt: null,
    lastCallOutcome: null,
    callAttemptCount: 0,
    createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-20T10:00:00.000Z",
    ...overrides,
  };
}

describe("rankLeads — clock validation", () => {
  it("explicitly rejects invalid Date values supplied as nowUtc", () => {
    const sample = [makeLead("1")];
    expect(() => rankLeads(sample, new Date("invalid"))).toThrow(
      /valid nowUtc Date/,
    );
    expect(() => rankLeads(sample, new Date(Number.NaN))).toThrow(
      /valid nowUtc Date/,
    );
    expect(() =>
      rankLeads(sample, "2026-12-21T15:30:00.000Z" as unknown as Date),
    ).toThrow(/valid nowUtc Date/);
  });
});

describe("rankLeads — tier hierarchy", () => {
  it("ranks Tier 1 (overdue/due-now callbacks) before Tier 2 (interested leads)", () => {
    const tier1 = makeLead("1", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-21T15:30:00.000Z",
      interestLevel: null,
    });
    const tier2 = makeLead("2", {
      status: "interested",
      interestLevel: "hot",
      lastContactedAt: null,
    });

    const result = rankLeads([tier2, tier1], NOW);
    expect(result.actionable.map((r) => r.lead.id)).toEqual([tier1.id, tier2.id]);
    expect(result.actionable.map((r) => r.tier)).toEqual([
      "overdue_callback",
      "interested_lead",
    ]);
  });

  it("ranks Tier 2 (interested leads) before Tier 3 (new leads)", () => {
    const tier2 = makeLead("1", {
      status: "interested",
      interestLevel: "warm",
    });
    const tier3 = makeLead("2", {
      status: "new",
      createdAt: "2026-12-01T00:00:00.000Z",
    });

    const result = rankLeads([tier3, tier2], NOW);
    expect(result.actionable.map((r) => r.lead.id)).toEqual([tier2.id, tier3.id]);
    expect(result.actionable.map((r) => r.tier)).toEqual([
      "interested_lead",
      "new_lead",
    ]);
  });

  it("ranks Tier 3 (new leads) before Tier 4 (other eligible leads)", () => {
    const tier3 = makeLead("1", {
      status: "new",
      createdAt: "2026-12-21T12:00:00.000Z",
    });
    const tier4 = makeLead("2", {
      status: "attempted",
      lastContactedAt: "2026-12-10T00:00:00.000Z",
      callAttemptCount: 2,
    });

    const result = rankLeads([tier4, tier3], NOW);
    expect(result.actionable.map((r) => r.lead.id)).toEqual([tier3.id, tier4.id]);
    expect(result.actionable.map((r) => r.tier)).toEqual([
      "new_lead",
      "follow_up_other",
    ]);
  });
});

describe("rankLeads — per-tier ordering and documented policies", () => {
  it("orders oldest overdue callback first in Tier 1", () => {
    const oldest = makeLead("1", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-20T09:00:00.000Z",
    });
    const middle = makeLead("2", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-21T13:00:00.000Z",
    });
    const dueNow = makeLead("3", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-21T15:30:00.000Z",
    });

    const result = rankLeads([dueNow, oldest, middle], NOW);
    expect(result.actionable.map((r) => r.lead.id)).toEqual([
      oldest.id,
      middle.id,
      dueNow.id,
    ]);
  });

  it("orders hot before warm before unrated/cold interested in Tier 2, and places non-interested cold in Tier 4", () => {
    const hot = makeLead("1", {
      status: "interested",
      interestLevel: "hot",
      lastContactedAt: "2026-12-21T14:00:00.000Z",
    });
    const warm = makeLead("2", {
      status: "interested",
      interestLevel: "warm",
      lastContactedAt: "2026-12-19T14:00:00.000Z",
    });
    const coldInterested = makeLead("3", {
      status: "interested",
      interestLevel: "cold",
      lastContactedAt: "2026-12-18T14:00:00.000Z",
    });
    const unratedInterested = makeLead("4", {
      status: "interested",
      interestLevel: null,
      lastContactedAt: "2026-12-20T14:00:00.000Z",
    });
    const newLead = makeLead("5", {
      status: "new",
      interestLevel: null,
    });
    const coldContacted = makeLead("6", {
      status: "contacted",
      interestLevel: "cold",
      lastContactedAt: "2026-12-17T14:00:00.000Z",
    });

    const result = rankLeads(
      [
        coldContacted,
        newLead,
        unratedInterested,
        coldInterested,
        warm,
        hot,
      ],
      NOW,
    );

    // Documented policy:
    // - status === "interested" stays in Tier 2; hot (2) > warm (1) > cold/unrated (0), then longest waiting.
    // - non-interested lead with interestLevel === "cold" lands in Tier 4 (behind Tier 3 new leads).
    expect(result.actionable.map((r) => r.lead.id)).toEqual([
      hot.id,
      warm.id,
      coldInterested.id,
      unratedInterested.id,
      newLead.id,
      coldContacted.id,
    ]);
    expect(result.actionable.map((r) => r.tier)).toEqual([
      "interested_lead",
      "interested_lead",
      "interested_lead",
      "interested_lead",
      "new_lead",
      "follow_up_other",
    ]);
  });

  it("orders Tier 3 new leads strictly FIFO by oldest createdAt", () => {
    const oldest = makeLead("1", {
      status: "new",
      createdAt: "2026-12-15T08:00:00.000Z",
    });
    const middle = makeLead("2", {
      status: "new",
      createdAt: "2026-12-18T08:00:00.000Z",
    });
    const newest = makeLead("3", {
      status: "new",
      createdAt: "2026-12-21T08:00:00.000Z",
    });

    const result = rankLeads([newest, oldest, middle], NOW);
    expect(result.actionable.map((r) => r.lead.id)).toEqual([
      oldest.id,
      middle.id,
      newest.id,
    ]);
  });

  it("orders Tier 4 other eligible leads by longest waiting since last contact (null first)", () => {
    const neverContacted = makeLead("1", {
      status: "contacted",
      interestLevel: "cold",
      lastContactedAt: null,
    });
    const waitingLong = makeLead("2", {
      status: "attempted",
      lastContactedAt: "2026-12-18T10:00:00.000Z",
    });
    const waitingShort = makeLead("3", {
      status: "attempted",
      lastContactedAt: "2026-12-21T10:00:00.000Z",
    });

    const result = rankLeads([waitingShort, neverContacted, waitingLong], NOW);
    expect(result.actionable.map((r) => r.lead.id)).toEqual([
      neverContacted.id,
      waitingLong.id,
      waitingShort.id,
    ]);
  });
});

describe("rankLeads — exact boundaries, upcoming separation, and exclusions", () => {
  it("applies exact due-now boundary with zero grace period and keeps upcoming callbacks separate", () => {
    const oneMsOverdue = makeLead("1", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-21T15:29:59.999Z",
    });
    const exactNow = makeLead("2", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-21T15:30:00.000Z",
    });
    const oneMsFuture = makeLead("3", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-21T15:30:00.001Z",
    });
    const nextDayFuture = makeLead("4", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-22T10:00:00.000Z",
    });

    const result = rankLeads(
      [nextDayFuture, oneMsFuture, exactNow, oneMsOverdue],
      NOW,
    );

    expect(result.actionable.map((r) => r.lead.id)).toEqual([
      oneMsOverdue.id,
      exactNow.id,
    ]);
    expect(result.actionable.map((r) => r.callbackTiming)).toEqual([
      "overdue",
      "due_now",
    ]);

    expect(result.upcoming.map((r) => r.lead.id)).toEqual([
      oneMsFuture.id,
      nextDayFuture.id,
    ]);
    expect(result.upcoming.every((r) => r.bucket === "upcoming")).toBe(true);
    expect(result.upcoming.every((r) => r.rankPosition === null)).toBe(true);
    expect(result.upcoming.every((r) => r.callbackTiming === "upcoming")).toBe(
      true,
    );
  });

  it("excludes not_interested leads from actionable and upcoming collections", () => {
    const active = makeLead("1", { status: "new" });
    const notInterested = makeLead("2", {
      status: "not_interested",
      interestLevel: null,
      nextFollowUpAt: null,
    });

    const result = rankLeads([notInterested, active], NOW);
    expect(result.actionable.map((r) => r.lead.id)).toEqual([active.id]);
    expect(result.upcoming).toHaveLength(0);
    expect(result.excluded.map((r) => r.lead.id)).toEqual([notInterested.id]);
    expect(result.excluded[0]?.exclusionReason).toBe("Marked not interested");
  });

  it("excludes opted-out leads even when overdue and hot, ahead of not_interested in excluded list", () => {
    const optedOutHotOverdue = makeLead("1", {
      status: "interested",
      interestLevel: "hot",
      isOptedOut: true,
      optedOutAt: "2026-12-21T10:00:00.000Z",
      optOutReason: "DND requested",
      // Synthetic worst-case record proving exclusion runs before ranking.
      nextFollowUpAt: "2026-12-20T10:00:00.000Z",
    });
    const notInterested = makeLead("2", {
      status: "not_interested",
      customerName: "Aarav Patel",
      interestLevel: null,
      nextFollowUpAt: null,
    });

    const result = rankLeads([notInterested, optedOutHotOverdue], NOW);
    expect(result.actionable).toHaveLength(0);
    expect(result.upcoming).toHaveLength(0);
    expect(result.excluded.map((r) => r.lead.id)).toEqual([
      optedOutHotOverdue.id,
      notInterested.id,
    ]);
    expect(result.excluded[0]?.exclusionReason).toBe(
      "Opted out of contact (DND requested)",
    );
  });
});

describe("rankLeads — tie-breaking, loan-amount independence, stability, and reasons", () => {
  it("breaks ties deterministically with stable UUID ascending across all tiers and upcoming", () => {
    const t1b = makeLead("b", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-21T14:00:00.000Z",
      createdAt: "2026-12-20T10:00:00.000Z",
    });
    const t1a = makeLead("a", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-21T14:00:00.000Z",
      createdAt: "2026-12-20T10:00:00.000Z",
    });

    const t2b = makeLead("2b", {
      status: "interested",
      interestLevel: "hot",
      lastContactedAt: "2026-12-20T10:00:00.000Z",
      createdAt: "2026-12-19T10:00:00.000Z",
    });
    const t2a = makeLead("2a", {
      status: "interested",
      interestLevel: "hot",
      lastContactedAt: "2026-12-20T10:00:00.000Z",
      createdAt: "2026-12-19T10:00:00.000Z",
    });

    const t3b = makeLead("3b", {
      status: "new",
      createdAt: "2026-12-20T10:00:00.000Z",
    });
    const t3a = makeLead("3a", {
      status: "new",
      createdAt: "2026-12-20T10:00:00.000Z",
    });

    const t4b = makeLead("4b", {
      status: "attempted",
      lastContactedAt: "2026-12-20T10:00:00.000Z",
      createdAt: "2026-12-19T10:00:00.000Z",
    });
    const t4a = makeLead("4a", {
      status: "attempted",
      lastContactedAt: "2026-12-20T10:00:00.000Z",
      createdAt: "2026-12-19T10:00:00.000Z",
    });

    const upb = makeLead("5b", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-22T10:00:00.000Z",
      createdAt: "2026-12-20T10:00:00.000Z",
    });
    const upa = makeLead("5a", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-22T10:00:00.000Z",
      createdAt: "2026-12-20T10:00:00.000Z",
    });

    const result = rankLeads(
      [upb, t4b, t3b, t2b, t1b, upa, t4a, t3a, t2a, t1a],
      NOW,
    );

    expect(result.actionable.map((r) => r.lead.id)).toEqual([
      t1a.id,
      t1b.id,
      t2a.id,
      t2b.id,
      t3a.id,
      t3b.id,
      t4a.id,
      t4b.id,
    ]);
    expect(result.upcoming.map((r) => r.lead.id)).toEqual([upa.id, upb.id]);
  });

  it("never uses requested loan amount in ranking or explanations across any tier", () => {
    const t1Small = makeLead("1", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-21T14:00:00.000Z",
      createdAt: "2026-12-18T10:00:00.000Z",
      requestedAmountInr: 150000,
    });
    const t1Huge = makeLead("2", {
      status: "callback_scheduled",
      nextFollowUpAt: "2026-12-21T14:00:00.000Z",
      createdAt: "2026-12-20T10:00:00.000Z",
      requestedAmountInr: 4500000,
    });
    const t2Small = makeLead("3", {
      status: "interested",
      interestLevel: "hot",
      lastContactedAt: "2026-12-18T10:00:00.000Z",
      requestedAmountInr: 150000,
    });
    const t2Huge = makeLead("4", {
      status: "interested",
      interestLevel: "hot",
      lastContactedAt: "2026-12-21T10:00:00.000Z",
      requestedAmountInr: 4500000,
    });
    const t3Small = makeLead("5", {
      status: "new",
      createdAt: "2026-12-17T10:00:00.000Z",
      requestedAmountInr: 150000,
    });
    const t3Huge = makeLead("6", {
      status: "new",
      createdAt: "2026-12-21T10:00:00.000Z",
      requestedAmountInr: 4500000,
    });
    const t4Small = makeLead("7", {
      status: "attempted",
      lastContactedAt: "2026-12-17T10:00:00.000Z",
      requestedAmountInr: 150000,
    });
    const t4Huge = makeLead("8", {
      status: "attempted",
      lastContactedAt: "2026-12-21T10:00:00.000Z",
      requestedAmountInr: 4500000,
    });

    const result = rankLeads(
      [t4Huge, t3Huge, t2Huge, t1Huge, t4Small, t3Small, t2Small, t1Small],
      NOW,
    );

    expect(result.actionable.map((r) => r.lead.id)).toEqual([
      t1Small.id,
      t1Huge.id,
      t2Small.id,
      t2Huge.id,
      t3Small.id,
      t3Huge.id,
      t4Small.id,
      t4Huge.id,
    ]);
    for (const item of result.actionable) {
      expect(item.primaryReason).not.toContain("₹");
      expect(item.secondarySignals.join(" ")).not.toContain("₹");
    }
  });

  it("produces identical ordering under shuffled input permutations without mutating input", () => {
    const leads: LeadRecord[] = [
      makeLead("1", {
        status: "callback_scheduled",
        nextFollowUpAt: "2026-12-21T14:00:00.000Z",
      }),
      makeLead("2", {
        status: "callback_scheduled",
        nextFollowUpAt: "2026-12-21T14:00:00.000Z",
      }),
      makeLead("3", { status: "interested", interestLevel: "hot" }),
      makeLead("4", { status: "interested", interestLevel: "warm" }),
      makeLead("5", { status: "new", createdAt: "2026-12-18T10:00:00.000Z" }),
      makeLead("6", { status: "new", createdAt: "2026-12-19T10:00:00.000Z" }),
      makeLead("7", {
        status: "attempted",
        lastContactedAt: "2026-12-20T10:00:00.000Z",
      }),
      makeLead("8", {
        status: "callback_scheduled",
        nextFollowUpAt: "2026-12-22T10:00:00.000Z",
      }),
      makeLead("9", { status: "not_interested" }),
      makeLead("10", {
        status: "contacted",
        isOptedOut: true,
        optedOutAt: "2026-12-20T10:00:00.000Z",
      }),
    ];
    const originalIds = leads.map((l) => l.id);

    const forward = rankLeads(leads, NOW);
    const reversed = rankLeads([...leads].reverse(), NOW);
    const interleaved = rankLeads(
      [
        leads[9]!,
        leads[4]!,
        leads[0]!,
        leads[7]!,
        leads[2]!,
        leads[8]!,
        leads[5]!,
        leads[1]!,
        leads[6]!,
        leads[3]!,
      ],
      NOW,
    );

    expect(leads.map((l) => l.id)).toEqual(originalIds);

    const signature = (q: ReturnType<typeof rankLeads>) => ({
      actionable: q.actionable.map((x) => `${x.rankPosition}:${x.lead.id}`),
      upcoming: q.upcoming.map((x) => x.lead.id),
      excluded: q.excluded.map((x) => x.lead.id),
    });

    expect(signature(reversed)).toEqual(signature(forward));
    expect(signature(interleaved)).toEqual(signature(forward));
  });

  it("assigns a meaningful factual reason to every ranked, upcoming, and excluded lead", () => {
    const queue = rankLeads(
      [
        makeLead("1", {
          status: "callback_scheduled",
          nextFollowUpAt: "2026-12-21T13:15:00.000Z",
        }),
        makeLead("2", {
          status: "callback_scheduled",
          nextFollowUpAt: "2026-12-21T15:30:00.000Z",
        }),
        makeLead("3", { status: "interested", interestLevel: "hot" }),
        makeLead("4", { status: "new" }),
        makeLead("5", {
          status: "attempted",
          lastContactedAt: "2026-12-20T15:30:00.000Z",
        }),
        makeLead("6", {
          status: "callback_scheduled",
          nextFollowUpAt: "2026-12-21T17:00:00.000Z",
        }),
        makeLead("7", {
          status: "callback_scheduled",
          nextFollowUpAt: "2026-12-23T05:30:00.000Z",
        }),
        makeLead("8", { status: "not_interested" }),
        makeLead("9", {
          status: "contacted",
          isOptedOut: true,
          optedOutAt: "2026-12-21T10:00:00.000Z",
        }),
      ],
      NOW,
    );

    expect(queue.actionable.map((r) => r.primaryReason)).toEqual([
      expect.stringContaining("Overdue callback by 2h 15m"),
      expect.stringContaining("Callback due now"),
      expect.stringContaining("Hot interest"),
      expect.stringContaining("New lead (FIFO"),
      expect.stringContaining("Attempted"),
    ]);
    expect(queue.upcoming.map((r) => r.primaryReason)).toEqual([
      expect.stringContaining("Scheduled later today"),
      expect.stringContaining("Scheduled 23 Dec"),
    ]);
    expect(queue.excluded.map((r) => r.exclusionReason)).toEqual([
      "Opted out of contact",
      "Marked not interested",
    ]);
    for (const item of [...queue.actionable, ...queue.upcoming, ...queue.excluded]) {
      expect(item.primaryReason.trim().length).toBeGreaterThan(8);
    }
  });
});
