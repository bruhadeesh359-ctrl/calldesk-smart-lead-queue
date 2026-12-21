import { describe, expect, it } from "vitest";
import {
  formatCallOutcome,
  formatInr,
  formatInterestLevel,
  formatLeadSource,
  formatLeadStatus,
  formatRankingBucket,
  formatRankingTier,
  getActiveDisplayInterest,
} from "@/lib/domain/format";

describe("INR currency formatting", () => {
  it("formats whole INR amounts using the Indian numbering system", () => {
    expect(formatInr(150000)).toBe("₹1,50,000");
    expect(formatInr(1250000)).toBe("₹12,50,000");
    expect(formatInr(4500000)).toBe("₹45,00,000");
    expect(formatInr(10000000)).toBe("₹1,00,00,000");
    expect(formatInr(0)).toBe("₹0");
  });

  it("rejects non-integer and non-finite amounts", () => {
    expect(() => formatInr(150000.5)).toThrow(/finite integer/);
    expect(() => formatInr(Number.NaN)).toThrow(/finite integer/);
    expect(() => formatInr(Number.POSITIVE_INFINITY)).toThrow(/finite integer/);
  });
});

describe("domain display labels", () => {
  it("formats lead statuses, outcomes, interest levels, sources, buckets, and tiers", () => {
    expect(formatLeadStatus("new")).toBe("New");
    expect(formatLeadStatus("callback_scheduled")).toBe("Callback Scheduled");
    expect(formatLeadStatus("not_interested")).toBe("Not Interested");

    expect(formatCallOutcome("answered")).toBe("Answered");
    expect(formatCallOutcome("no_answer")).toBe("No Answer");
    expect(formatCallOutcome("call_back")).toBe("Call Back");
    expect(formatCallOutcome("not_interested")).toBe("Not Interested");

    expect(formatInterestLevel("hot")).toBe("Hot");
    expect(formatInterestLevel("warm")).toBe("Warm");
    expect(formatInterestLevel("cold")).toBe("Cold");

    expect(formatLeadSource("website_form")).toBe("Website Form");
    expect(formatLeadSource("partner_referral")).toBe("Partner Referral");
    expect(formatLeadSource("inbound_missed_call")).toBe("Inbound Missed Call");
    expect(formatLeadSource("social_campaign")).toBe("Social Campaign");
    expect(formatLeadSource("existing_customer")).toBe("Existing Customer");
    expect(formatLeadSource("branch_walk_in")).toBe("Branch Walk-in");

    expect(formatRankingBucket("actionable")).toBe("Actionable Now");
    expect(formatRankingBucket("upcoming")).toBe("Scheduled Later");
    expect(formatRankingBucket("excluded")).toBe("Excluded");

    expect(formatRankingTier("overdue_callback")).toBe("Overdue & Due Now");
    expect(formatRankingTier("interested_lead")).toBe("Interested");
    expect(formatRankingTier("new_lead")).toBe("New (FIFO)");
    expect(formatRankingTier("follow_up_other")).toBe("Other Eligible");
  });

  it("suppresses contradictory active interest badges on not_interested leads", () => {
    expect(getActiveDisplayInterest("not_interested", "hot")).toBeNull();
    expect(getActiveDisplayInterest("not_interested", "warm")).toBeNull();
    expect(getActiveDisplayInterest("interested", "hot")).toBe("hot");
    expect(getActiveDisplayInterest("contacted", null)).toBeNull();
  });
});
