import type {
  CallOutcome,
  InterestLevel,
  LeadSource,
  LeadStatus,
  RankingBucket,
  RankingTier,
} from "./schemas";

const INR_FORMATTER = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

/**
 * Formats whole INR rupee values using the Indian numbering system.
 * Examples: 150000 -> "₹1,50,000", 1250000 -> "₹12,50,000".
 */
export function formatInr(amountInr: number): string {
  if (!Number.isFinite(amountInr) || !Number.isInteger(amountInr)) {
    throw new Error(`INR amount must be a finite integer, received ${amountInr}`);
  }
  return INR_FORMATTER.format(amountInr);
}

export const TABULAR_NUMS_CLASS = "tabular-nums";

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  new: "New",
  attempted: "Attempted",
  contacted: "Contacted",
  callback_scheduled: "Callback Scheduled",
  interested: "Interested",
  not_interested: "Not Interested",
};

export const INTEREST_LEVEL_LABELS: Record<InterestLevel, string> = {
  hot: "Hot",
  warm: "Warm",
  cold: "Cold",
};

export const CALL_OUTCOME_LABELS: Record<CallOutcome, string> = {
  answered: "Answered",
  no_answer: "No Answer",
  call_back: "Call Back",
  not_interested: "Not Interested",
};

export const LEAD_SOURCE_LABELS: Record<LeadSource, string> = {
  website_form: "Website Form",
  partner_referral: "Partner Referral",
  inbound_missed_call: "Inbound Missed Call",
  social_campaign: "Social Campaign",
  existing_customer: "Existing Customer",
  branch_walk_in: "Branch Walk-in",
};

export const RANKING_BUCKET_LABELS: Record<RankingBucket, string> = {
  actionable: "Actionable Now",
  upcoming: "Scheduled Later",
  excluded: "Excluded",
};

export const RANKING_TIER_LABELS: Record<RankingTier, string> = {
  overdue_callback: "Overdue & Due Now",
  interested_lead: "Interested",
  new_lead: "New (FIFO)",
  follow_up_other: "Other Eligible",
};

export function formatLeadStatus(status: LeadStatus): string {
  return LEAD_STATUS_LABELS[status];
}

export function formatInterestLevel(level: InterestLevel): string {
  return INTEREST_LEVEL_LABELS[level];
}

export function formatCallOutcome(outcome: CallOutcome): string {
  return CALL_OUTCOME_LABELS[outcome];
}

export function formatLeadSource(source: LeadSource): string {
  return LEAD_SOURCE_LABELS[source];
}

export function formatRankingBucket(bucket: RankingBucket): string {
  return RANKING_BUCKET_LABELS[bucket];
}

export function formatRankingTier(tier: RankingTier): string {
  return RANKING_TIER_LABELS[tier];
}

/**
 * Defensive UI helper guaranteeing active views never display a contradictory
 * interest badge for a not_interested lead.
 */
export function getActiveDisplayInterest(
  status: LeadStatus,
  interestLevel: InterestLevel | null,
): InterestLevel | null {
  return status === "not_interested" ? null : interestLevel;
}
