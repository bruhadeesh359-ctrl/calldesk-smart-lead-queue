import {
  formatInterestLevel,
  formatLeadStatus,
} from "./format";
import type {
  InterestLevel,
  LeadRecord,
  RankedLead,
  RankedLeadQueue,
  RankingTier,
} from "./schemas";
import {
  classifyCallbackTiming,
  formatDuration,
  formatUtcToIstShortDateTime,
  formatUtcToIstTime,
  isSameIstDay,
  toUtcIsoString,
} from "./time";

const TIER_ORDER: Record<RankingTier, number> = {
  overdue_callback: 1,
  interested_lead: 2,
  new_lead: 3,
  follow_up_other: 4,
};

function getTier2InterestWeight(interestLevel: InterestLevel | null): number {
  if (interestLevel === "hot") return 2;
  if (interestLevel === "warm") return 1;
  return 0;
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function compareTimestampsAsc(aIso: string, bIso: string): number {
  return Date.parse(aIso) - Date.parse(bIso);
}

/**
 * Null (never contacted) sorts before non-null timestamps (longest waiting first).
 */
function compareNullableTimestampOldestFirst(
  aIso: string | null,
  bIso: string | null,
): number {
  if (aIso === null && bIso === null) return 0;
  if (aIso === null) return -1;
  if (bIso === null) return 1;
  return Date.parse(aIso) - Date.parse(bIso);
}

function compareCreatedAtThenId(a: LeadRecord, b: LeadRecord): number {
  const createdDiff = compareTimestampsAsc(a.createdAt, b.createdAt);
  if (createdDiff !== 0) return createdDiff;
  return compareStrings(a.id, b.id);
}

function compareActionable(a: RankedLead, b: RankedLead): number {
  const tierDiff = TIER_ORDER[a.tier!] - TIER_ORDER[b.tier!];
  if (tierDiff !== 0) return tierDiff;

  const la = a.lead;
  const lb = b.lead;

  switch (a.tier!) {
    case "overdue_callback": {
      const dueDiff = compareTimestampsAsc(
        la.nextFollowUpAt!,
        lb.nextFollowUpAt!,
      );
      if (dueDiff !== 0) return dueDiff;
      return compareCreatedAtThenId(la, lb);
    }
    case "interested_lead": {
      const interestDiff =
        getTier2InterestWeight(lb.interestLevel) -
        getTier2InterestWeight(la.interestLevel);
      if (interestDiff !== 0) return interestDiff;
      const waitDiff = compareNullableTimestampOldestFirst(
        la.lastContactedAt,
        lb.lastContactedAt,
      );
      if (waitDiff !== 0) return waitDiff;
      return compareCreatedAtThenId(la, lb);
    }
    case "new_lead": {
      return compareCreatedAtThenId(la, lb);
    }
    case "follow_up_other": {
      const waitDiff = compareNullableTimestampOldestFirst(
        la.lastContactedAt,
        lb.lastContactedAt,
      );
      if (waitDiff !== 0) return waitDiff;
      return compareCreatedAtThenId(la, lb);
    }
  }
}

function compareUpcoming(a: RankedLead, b: RankedLead): number {
  const dueDiff = compareTimestampsAsc(
    a.lead.nextFollowUpAt!,
    b.lead.nextFollowUpAt!,
  );
  if (dueDiff !== 0) return dueDiff;
  return compareCreatedAtThenId(a.lead, b.lead);
}

function compareExcluded(a: RankedLead, b: RankedLead): number {
  if (a.lead.isOptedOut !== b.lead.isOptedOut) {
    return a.lead.isOptedOut ? -1 : 1;
  }
  const nameDiff = compareStrings(
    a.lead.customerName.toLowerCase(),
    b.lead.customerName.toLowerCase(),
  );
  if (nameDiff !== 0) return nameDiff;
  return compareStrings(a.lead.id, b.lead.id);
}

function buildWaitSignal(lead: LeadRecord, nowMs: number): string {
  if (lead.lastContactedAt === null) {
    return "No previous contact";
  }
  const waitMs = Math.max(0, nowMs - Date.parse(lead.lastContactedAt));
  return `Waiting ${formatDuration(waitMs)} since last contact`;
}

function buildAttemptSignal(lead: LeadRecord): string | null {
  if (lead.callAttemptCount === 0) return null;
  return lead.callAttemptCount === 1
    ? "1 previous attempt"
    : `${lead.callAttemptCount} previous attempts`;
}

function classifyActionableLead(lead: LeadRecord, nowUtc: Date): RankedLead {
  const nowMs = nowUtc.getTime();
  const attemptSignal = buildAttemptSignal(lead);

  if (lead.nextFollowUpAt !== null) {
    const timing = classifyCallbackTiming(lead.nextFollowUpAt, nowUtc);
    const scheduledMs = Date.parse(lead.nextFollowUpAt);
    const istLabel = formatUtcToIstShortDateTime(lead.nextFollowUpAt);
    const primaryReason =
      timing === "due_now"
        ? `Callback due now (${istLabel})`
        : `Overdue callback by ${formatDuration(nowMs - scheduledMs)} (was due ${istLabel})`;

    const signals: string[] = [];
    if (lead.interestLevel !== null) {
      signals.push(`${formatInterestLevel(lead.interestLevel)} interest`);
    }
    if (attemptSignal !== null) {
      signals.push(attemptSignal);
    }

    return {
      lead,
      bucket: "actionable",
      tier: "overdue_callback",
      rankPosition: null,
      callbackTiming: timing,
      primaryReason,
      secondarySignals: signals,
      exclusionReason: null,
    };
  }

  if (
    lead.status === "interested" ||
    lead.interestLevel === "hot" ||
    lead.interestLevel === "warm"
  ) {
    const waitSignal = buildWaitSignal(lead, nowMs);
    const leadTag =
      lead.interestLevel !== null
        ? `${formatInterestLevel(lead.interestLevel)} interest`
        : "Interested (unrated)";
    const signals = [
      lead.status === "interested"
        ? "Status: Interested"
        : `Status: ${formatLeadStatus(lead.status)}`,
    ];
    if (attemptSignal !== null) {
      signals.push(attemptSignal);
    }

    return {
      lead,
      bucket: "actionable",
      tier: "interested_lead",
      rankPosition: null,
      callbackTiming: null,
      primaryReason: `${leadTag} — ${waitSignal.charAt(0).toLowerCase()}${waitSignal.slice(1)}`,
      secondarySignals: signals,
      exclusionReason: null,
    };
  }

  if (lead.status === "new" && lead.interestLevel === null) {
    return {
      lead,
      bucket: "actionable",
      tier: "new_lead",
      rankPosition: null,
      callbackTiming: null,
      primaryReason: `New lead (FIFO — created ${formatUtcToIstShortDateTime(lead.createdAt)})`,
      secondarySignals: ["Unworked lead"],
      exclusionReason: null,
    };
  }

  const waitSignal = buildWaitSignal(lead, nowMs);
  const signals: string[] = [];
  if (lead.interestLevel !== null) {
    signals.push(`${formatInterestLevel(lead.interestLevel)} interest`);
  }
  if (attemptSignal !== null) {
    signals.push(attemptSignal);
  }

  return {
    lead,
    bucket: "actionable",
    tier: "follow_up_other",
    rankPosition: null,
    callbackTiming: null,
    primaryReason: `${formatLeadStatus(lead.status)} — ${waitSignal.charAt(0).toLowerCase()}${waitSignal.slice(1)}`,
    secondarySignals: signals,
    exclusionReason: null,
  };
}

/**
 * Deterministic, pure lead ranking function.
 *
 * Rules:
 * - Current time is always injected via `nowUtc` (never calls Date.now()).
 * - Opted-out and not_interested leads are excluded BEFORE assigning tiers.
 * - Upcoming callbacks (> nowUtc) stay strictly separate from actionable calls.
 * - Requested loan amount is strictly informational and NEVER used for ranking
 *   or tie-breaking.
 * - Produces an identical total order regardless of input array ordering.
 */
export function rankLeads(
  leads: readonly LeadRecord[],
  nowUtc: Date,
): RankedLeadQueue {
  if (!(nowUtc instanceof Date) || Number.isNaN(nowUtc.getTime())) {
    throw new Error("rankLeads requires a valid nowUtc Date.");
  }

  const actionable: RankedLead[] = [];
  const upcoming: RankedLead[] = [];
  const excluded: RankedLead[] = [];

  for (const lead of leads) {
    // Hard exclusions run first: opted-out overrides everything else.
    if (lead.isOptedOut) {
      const reason = lead.optOutReason
        ? `Opted out of contact (${lead.optOutReason})`
        : "Opted out of contact";
      excluded.push({
        lead,
        bucket: "excluded",
        tier: null,
        rankPosition: null,
        callbackTiming: null,
        primaryReason: reason,
        secondarySignals: ["Excluded from queue"],
        exclusionReason: reason,
      });
      continue;
    }

    if (lead.status === "not_interested") {
      const reason = "Marked not interested";
      excluded.push({
        lead,
        bucket: "excluded",
        tier: null,
        rankPosition: null,
        callbackTiming: null,
        primaryReason: reason,
        secondarySignals: ["Excluded from queue"],
        exclusionReason: reason,
      });
      continue;
    }

    if (
      lead.nextFollowUpAt !== null &&
      classifyCallbackTiming(lead.nextFollowUpAt, nowUtc) === "upcoming"
    ) {
      const primaryReason = isSameIstDay(lead.nextFollowUpAt, nowUtc)
        ? `Scheduled later today · ${formatUtcToIstTime(lead.nextFollowUpAt)} IST`
        : `Scheduled ${formatUtcToIstShortDateTime(lead.nextFollowUpAt)}`;
      const signals: string[] = [];
      if (lead.interestLevel !== null) {
        signals.push(`${formatInterestLevel(lead.interestLevel)} interest`);
      }
      upcoming.push({
        lead,
        bucket: "upcoming",
        tier: null,
        rankPosition: null,
        callbackTiming: "upcoming",
        primaryReason,
        secondarySignals: signals,
        exclusionReason: null,
      });
      continue;
    }

    actionable.push(classifyActionableLead(lead, nowUtc));
  }

  actionable.sort(compareActionable);
  upcoming.sort(compareUpcoming);
  excluded.sort(compareExcluded);

  const rankedActionable = actionable.map((item, index) => ({
    ...item,
    rankPosition: index + 1,
  }));

  return {
    asOfUtc: toUtcIsoString(nowUtc),
    actionable: rankedActionable,
    upcoming,
    excluded,
  };
}
