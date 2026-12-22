import {
  AiSuggestionSchema,
  CallLogSchema,
  LeadRecordSchema,
  type AiSuggestion,
  type CallLog,
  type LeadRecord,
} from "./schemas";
import { IST_OFFSET_MS, toUtcIsoString } from "./time";

export interface StaticPreviewFixture {
  asOfUtc: string;
  asOfDate: Date;
  leads: LeadRecord[];
  callLogs: CallLog[];
  aiSuggestions: AiSuggestion[];
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function leadUuid(n: number): string {
  return `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function callUuid(n: number): string {
  return `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function reqUuid(n: number): string {
  return `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function aiUuid(n: number): string {
  return `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function isoAt(ms: number): string {
  return toUtcIsoString(new Date(ms));
}

function getIstDayBoundsUtcMs(nowMs: number): { startMs: number; endMs: number } {
  const istNowMs = nowMs + IST_OFFSET_MS;
  const istDayStartAsUtc = Math.floor(istNowMs / DAY_MS) * DAY_MS;
  const startMs = istDayStartAsUtc - IST_OFFSET_MS;
  const endMs = startMs + DAY_MS - 1000; // 23:59:59 IST
  return { startMs, endMs };
}

/**
 * Pure factory that derives all 35 synthetic leads, call logs, and sample AI
 * suggestions relative to a single injected preview timestamp (`nowUtc`).
 *
 * Guarantees:
 * - Zero internal Date.now() calls.
 * - Deterministic relative offsets and preserved overdue tie scenario (#3 vs #4).
 * - Same-day IST future callbacks & logged-today calls stay accurate across hours.
 * - Every record passes strict Phase 1 Zod domain schemas.
 */
export function createStaticPreviewFixture(nowUtc: Date): StaticPreviewFixture {
  if (!(nowUtc instanceof Date) || Number.isNaN(nowUtc.getTime())) {
    throw new Error("createStaticPreviewFixture requires a valid nowUtc Date.");
  }

  // Normalize to whole seconds so timestamps read cleanly in UI & logs.
  const nowMs = Math.floor(nowUtc.getTime() / 1000) * 1000;
  const asOfDate = new Date(nowMs);
  const asOfUtc = toUtcIsoString(asOfDate);

  const { startMs: istStartMs, endMs: istEndMs } = getIstDayBoundsUtcMs(nowMs);
  const remainingTodayMs = Math.max(0, istEndMs - nowMs);
  const elapsedTodayMs = Math.max(0, nowMs - istStartMs);

  // Place 4 "due later today" callbacks strictly > nowMs and inside today IST when time remains.
  const laterTodayOffset = (fraction: number, fallbackMs: number): number => {
    if (remainingTodayMs >= 8 * MINUTE_MS) {
      const raw = nowMs + Math.floor(remainingTodayMs * fraction);
      const rounded = Math.max(nowMs + MINUTE_MS, Math.floor(raw / MINUTE_MS) * MINUTE_MS);
      return Math.min(istEndMs - MINUTE_MS, rounded);
    }
    return nowMs + fallbackMs;
  };

  // Place "logged today" calls strictly <= nowMs and inside today IST when elapsed time allows.
  const loggedTodayAt = (fraction: number, fallbackAgoMs: number): number => {
    if (elapsedTodayMs >= 10 * MINUTE_MS) {
      const raw = istStartMs + Math.floor(elapsedTodayMs * fraction);
      return Math.min(nowMs - MINUTE_MS, Math.floor(raw / MINUTE_MS) * MINUTE_MS);
    }
    return nowMs - fallbackAgoMs;
  };

  // Key relative callback times
  const priyaDueMs = nowMs - 28 * HOUR_MS; // -1d 4h overdue
  const rohanDueMs = nowMs - 5 * HOUR_MS; // -5h overdue
  const tiedDueMs = nowMs - 2 * HOUR_MS; // -2h overdue (Kavya vs Siddharth tie)
  const nehaDueMs = nowMs - 20 * MINUTE_MS; // -20m overdue

  const kabirDueMs = laterTodayOffset(0.18, 2 * HOUR_MS);
  const ananyaDueMs = laterTodayOffset(0.4, 4 * HOUR_MS);
  const devendraDueMs = laterTodayOffset(0.65, 6 * HOUR_MS);
  const shreyaDueMs = laterTodayOffset(0.88, 8 * HOUR_MS);

  const manishDueMs = nowMs + 1 * DAY_MS;
  const poojaDueMs = nowMs + 2 * DAY_MS + 4 * HOUR_MS;
  const tarunDueMs = nowMs + 3 * DAY_MS - 1 * HOUR_MS;
  const divyaDueMs = nowMs + 5 * DAY_MS + 2 * HOUR_MS;

  // Logged-today timestamps (ensuring call_back occurredAt < requestedFollowUpAt)
  const meeraCallMs = loggedTodayAt(0.2, 50 * MINUTE_MS);
  const nehaCallMs = Math.min(loggedTodayAt(0.32, 40 * MINUTE_MS), nehaDueMs - MINUTE_MS);
  const kabirCallMs = Math.min(loggedTodayAt(0.46, 35 * MINUTE_MS), kabirDueMs - MINUTE_MS);
  const ananyaCallMs = Math.min(loggedTodayAt(0.6, 25 * MINUTE_MS), ananyaDueMs - MINUTE_MS);
  const shreyaCallMs = Math.min(loggedTodayAt(0.76, 15 * MINUTE_MS), shreyaDueMs - MINUTE_MS);
  const pallaviCallMs = loggedTodayAt(0.9, 5 * MINUTE_MS);

  const rawLeads: LeadRecord[] = [
    // ── Tier 1: 5 Overdue Callbacks ──────────────────────────────────────────
    {
      id: leadUuid(1),
      customerName: "Priya Nair",
      phoneMasked: "+91 XXXXX 0101",
      requestedAmountInr: 800000,
      source: "website_form",
      status: "callback_scheduled",
      interestLevel: "warm",
      nextFollowUpAt: isoAt(priyaDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 40 * HOUR_MS),
      lastCallOutcome: "call_back",
      callAttemptCount: 2,
      createdAt: isoAt(nowMs - 6 * DAY_MS),
      updatedAt: isoAt(nowMs - 40 * HOUR_MS),
    },
    {
      id: leadUuid(2),
      customerName: "Rohan Deshmukh",
      phoneMasked: "+91 XXXXX 0102",
      requestedAmountInr: 350000,
      source: "partner_referral",
      status: "callback_scheduled",
      interestLevel: null,
      nextFollowUpAt: isoAt(rohanDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 21 * HOUR_MS),
      lastCallOutcome: "call_back",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 5 * DAY_MS),
      updatedAt: isoAt(nowMs - 21 * HOUR_MS),
    },
    {
      // Ties on exact due time (-2h) with #4 Siddharth; older createdAt & smaller loan amount prove amount never ranks.
      id: leadUuid(3),
      customerName: "Kavya Menon",
      phoneMasked: "+91 XXXXX 0103",
      requestedAmountInr: 225000,
      source: "inbound_missed_call",
      status: "callback_scheduled",
      interestLevel: "hot",
      nextFollowUpAt: isoAt(tiedDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 18 * HOUR_MS),
      lastCallOutcome: "call_back",
      callAttemptCount: 2,
      createdAt: isoAt(nowMs - 4.8 * DAY_MS),
      updatedAt: isoAt(nowMs - 18 * HOUR_MS),
    },
    {
      id: leadUuid(4),
      customerName: "Siddharth Malhotra",
      phoneMasked: "+91 XXXXX 0104",
      requestedAmountInr: 2800000,
      source: "existing_customer",
      status: "interested",
      interestLevel: "hot",
      nextFollowUpAt: isoAt(tiedDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 16 * HOUR_MS),
      lastCallOutcome: "call_back",
      callAttemptCount: 3,
      createdAt: isoAt(nowMs - 3 * DAY_MS),
      updatedAt: isoAt(nowMs - 16 * HOUR_MS),
    },
    {
      id: leadUuid(5),
      customerName: "Neha Kulkarni",
      phoneMasked: "+91 XXXXX 0105",
      requestedAmountInr: 650000,
      source: "social_campaign",
      status: "callback_scheduled",
      interestLevel: "warm",
      nextFollowUpAt: isoAt(nehaDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nehaCallMs),
      lastCallOutcome: "call_back",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 2 * DAY_MS),
      updatedAt: isoAt(nehaCallMs),
    },

    // ── Upcoming: 4 Due Later Today ──────────────────────────────────────────
    {
      id: leadUuid(6),
      customerName: "Kabir Verma",
      phoneMasked: "+91 XXXXX 0106",
      requestedAmountInr: 1250000,
      source: "partner_referral",
      status: "callback_scheduled",
      interestLevel: "hot",
      nextFollowUpAt: isoAt(kabirDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(kabirCallMs),
      lastCallOutcome: "call_back",
      callAttemptCount: 2,
      createdAt: isoAt(nowMs - 4 * DAY_MS),
      updatedAt: isoAt(kabirCallMs),
    },
    {
      id: leadUuid(7),
      customerName: "Ananya Iyer",
      phoneMasked: "+91 XXXXX 0107",
      requestedAmountInr: 450000,
      source: "website_form",
      status: "callback_scheduled",
      interestLevel: "warm",
      nextFollowUpAt: isoAt(ananyaDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(ananyaCallMs),
      lastCallOutcome: "call_back",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 3.2 * DAY_MS),
      updatedAt: isoAt(ananyaCallMs),
    },
    {
      id: leadUuid(8),
      customerName: "Devendra Joshi",
      phoneMasked: "+91 XXXXX 0108",
      requestedAmountInr: 1800000,
      source: "branch_walk_in",
      status: "interested",
      interestLevel: "warm",
      nextFollowUpAt: isoAt(devendraDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 20 * HOUR_MS),
      lastCallOutcome: "call_back",
      callAttemptCount: 2,
      createdAt: isoAt(nowMs - 4.1 * DAY_MS),
      updatedAt: isoAt(nowMs - 20 * HOUR_MS),
    },
    {
      id: leadUuid(9),
      customerName: "Shreya Chatterjee",
      phoneMasked: "+91 XXXXX 0109",
      requestedAmountInr: 500000,
      source: "social_campaign",
      status: "callback_scheduled",
      interestLevel: null,
      nextFollowUpAt: isoAt(shreyaDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(shreyaCallMs),
      lastCallOutcome: "call_back",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 2.3 * DAY_MS),
      updatedAt: isoAt(shreyaCallMs),
    },

    // ── Upcoming: 4 Future-Day Callbacks ─────────────────────────────────────
    {
      id: leadUuid(10),
      customerName: "Manish Agarwal",
      phoneMasked: "+91 XXXXX 0110",
      requestedAmountInr: 1500000,
      source: "existing_customer",
      status: "callback_scheduled",
      interestLevel: "warm",
      nextFollowUpAt: isoAt(manishDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 22 * HOUR_MS),
      lastCallOutcome: "call_back",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 3.5 * DAY_MS),
      updatedAt: isoAt(nowMs - 22 * HOUR_MS),
    },
    {
      id: leadUuid(11),
      customerName: "Pooja Reddy",
      phoneMasked: "+91 XXXXX 0111",
      requestedAmountInr: 720000,
      source: "website_form",
      status: "callback_scheduled",
      interestLevel: "hot",
      nextFollowUpAt: isoAt(poojaDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 19 * HOUR_MS),
      lastCallOutcome: "call_back",
      callAttemptCount: 2,
      createdAt: isoAt(nowMs - 4.5 * DAY_MS),
      updatedAt: isoAt(nowMs - 19 * HOUR_MS),
    },
    {
      id: leadUuid(12),
      customerName: "Tarun Kapoor",
      phoneMasked: "+91 XXXXX 0112",
      requestedAmountInr: 2200000,
      source: "partner_referral",
      status: "interested",
      interestLevel: "warm",
      nextFollowUpAt: isoAt(tarunDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 42 * HOUR_MS),
      lastCallOutcome: "call_back",
      callAttemptCount: 2,
      createdAt: isoAt(nowMs - 5.8 * DAY_MS),
      updatedAt: isoAt(nowMs - 42 * HOUR_MS),
    },
    {
      id: leadUuid(13),
      customerName: "Divya Subramanian",
      phoneMasked: "+91 XXXXX 0113",
      requestedAmountInr: 950000,
      source: "branch_walk_in",
      status: "callback_scheduled",
      interestLevel: null,
      nextFollowUpAt: isoAt(divyaDueMs),
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 48 * HOUR_MS),
      lastCallOutcome: "call_back",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 2.9 * DAY_MS),
      updatedAt: isoAt(nowMs - 48 * HOUR_MS),
    },

    // ── Tier 2: 5 Interested Leads (no scheduled callback) ───────────────────
    {
      id: leadUuid(14),
      customerName: "Arjun Rao",
      phoneMasked: "+91 XXXXX 0114",
      requestedAmountInr: 1200000,
      source: "website_form",
      status: "interested",
      interestLevel: "hot",
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 24 * HOUR_MS),
      lastCallOutcome: "answered",
      callAttemptCount: 2,
      createdAt: isoAt(nowMs - 6.8 * DAY_MS),
      updatedAt: isoAt(nowMs - 24 * HOUR_MS),
    },
    {
      id: leadUuid(15),
      customerName: "Meera Krishnan",
      phoneMasked: "+91 XXXXX 0115",
      requestedAmountInr: 900000,
      source: "existing_customer",
      status: "interested",
      interestLevel: "hot",
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(meeraCallMs),
      lastCallOutcome: "answered",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 3.1 * DAY_MS),
      updatedAt: isoAt(meeraCallMs),
    },
    {
      id: leadUuid(16),
      customerName: "Rajesh Gupta",
      phoneMasked: "+91 XXXXX 0116",
      requestedAmountInr: 550000,
      source: "partner_referral",
      status: "interested",
      interestLevel: "warm",
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 45 * HOUR_MS),
      lastCallOutcome: "answered",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 5.9 * DAY_MS),
      updatedAt: isoAt(nowMs - 45 * HOUR_MS),
    },
    {
      id: leadUuid(17),
      customerName: "Nisha Bansal",
      phoneMasked: "+91 XXXXX 0117",
      requestedAmountInr: 1400000,
      source: "inbound_missed_call",
      status: "contacted",
      interestLevel: "warm",
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 20 * HOUR_MS),
      lastCallOutcome: "answered",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 4.2 * DAY_MS),
      updatedAt: isoAt(nowMs - 20 * HOUR_MS),
    },
    {
      // Cold-interested stays in Tier 2 behind hot & warm per documented policy.
      id: leadUuid(18),
      customerName: "Harshvardhan Singh",
      phoneMasked: "+91 XXXXX 0118",
      requestedAmountInr: 3200000,
      source: "branch_walk_in",
      status: "interested",
      interestLevel: "cold",
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 66 * HOUR_MS),
      lastCallOutcome: "answered",
      callAttemptCount: 2,
      createdAt: isoAt(nowMs - 7.8 * DAY_MS),
      updatedAt: isoAt(nowMs - 66 * HOUR_MS),
    },

    // ── Tier 3: 7 New Leads (strict FIFO regardless of INR amount) ───────────
    {
      id: leadUuid(19),
      customerName: "Sneha Patil",
      phoneMasked: "+91 XXXXX 0119",
      requestedAmountInr: 150000,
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
      createdAt: isoAt(nowMs - 7 * DAY_MS),
      updatedAt: isoAt(nowMs - 7 * DAY_MS),
    },
    {
      id: leadUuid(20),
      customerName: "Aditya Sharma",
      phoneMasked: "+91 XXXXX 0120",
      requestedAmountInr: 700000,
      source: "social_campaign",
      status: "new",
      interestLevel: null,
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: null,
      lastCallOutcome: null,
      callAttemptCount: 0,
      createdAt: isoAt(nowMs - 5.5 * DAY_MS),
      updatedAt: isoAt(nowMs - 5.5 * DAY_MS),
    },
    {
      id: leadUuid(21),
      customerName: "Bhavna Jain",
      phoneMasked: "+91 XXXXX 0121",
      requestedAmountInr: 400000,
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
      createdAt: isoAt(nowMs - 4.7 * DAY_MS),
      updatedAt: isoAt(nowMs - 4.7 * DAY_MS),
    },
    {
      id: leadUuid(22),
      customerName: "Gaurav Mishra",
      phoneMasked: "+91 XXXXX 0122",
      requestedAmountInr: 1100000,
      source: "inbound_missed_call",
      status: "new",
      interestLevel: null,
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: null,
      lastCallOutcome: null,
      callAttemptCount: 0,
      createdAt: isoAt(nowMs - 3.7 * DAY_MS),
      updatedAt: isoAt(nowMs - 3.7 * DAY_MS),
    },
    {
      id: leadUuid(23),
      customerName: "Ishita Sen",
      phoneMasked: "+91 XXXXX 0123",
      requestedAmountInr: 600000,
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
      createdAt: isoAt(nowMs - 2.6 * DAY_MS),
      updatedAt: isoAt(nowMs - 2.6 * DAY_MS),
    },
    {
      id: leadUuid(24),
      customerName: "Karan Khanna",
      phoneMasked: "+91 XXXXX 0124",
      requestedAmountInr: 1950000,
      source: "existing_customer",
      status: "new",
      interestLevel: null,
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: null,
      lastCallOutcome: null,
      callAttemptCount: 0,
      createdAt: isoAt(nowMs - 1.7 * DAY_MS),
      updatedAt: isoAt(nowMs - 1.7 * DAY_MS),
    },
    {
      id: leadUuid(25),
      customerName: "Lakshmi Narayanan",
      phoneMasked: "+91 XXXXX 0125",
      requestedAmountInr: 4500000,
      source: "branch_walk_in",
      status: "new",
      interestLevel: null,
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: null,
      lastCallOutcome: null,
      callAttemptCount: 0,
      createdAt: isoAt(nowMs - 2.5 * HOUR_MS),
      updatedAt: isoAt(nowMs - 2.5 * HOUR_MS),
    },

    // ── Tier 4: 4 Other Eligible Leads (2 attempted + 2 contacted) ───────────
    {
      id: leadUuid(26),
      customerName: "Omkar Sawant",
      phoneMasked: "+91 XXXXX 0126",
      requestedAmountInr: 300000,
      source: "social_campaign",
      status: "attempted",
      interestLevel: null,
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 48 * HOUR_MS),
      lastCallOutcome: "no_answer",
      callAttemptCount: 2,
      createdAt: isoAt(nowMs - 6.5 * DAY_MS),
      updatedAt: isoAt(nowMs - 48 * HOUR_MS),
    },
    {
      id: leadUuid(27),
      customerName: "Pallavi Tiwari",
      phoneMasked: "+91 XXXXX 0127",
      requestedAmountInr: 850000,
      source: "website_form",
      status: "attempted",
      interestLevel: null,
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(pallaviCallMs),
      lastCallOutcome: "no_answer",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 3 * DAY_MS),
      updatedAt: isoAt(pallaviCallMs),
    },
    {
      id: leadUuid(28),
      customerName: "Ritu Saxena",
      phoneMasked: "+91 XXXXX 0128",
      requestedAmountInr: 1000000,
      source: "partner_referral",
      status: "contacted",
      interestLevel: "cold",
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 70 * HOUR_MS),
      lastCallOutcome: "answered",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 5.7 * DAY_MS),
      updatedAt: isoAt(nowMs - 70 * HOUR_MS),
    },
    {
      id: leadUuid(29),
      customerName: "Sanjay Bhatia",
      phoneMasked: "+91 XXXXX 0129",
      requestedAmountInr: 2500000,
      source: "existing_customer",
      status: "contacted",
      interestLevel: null,
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 23 * HOUR_MS),
      lastCallOutcome: "answered",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 3.9 * DAY_MS),
      updatedAt: isoAt(nowMs - 23 * HOUR_MS),
    },

    // ── Excluded: 4 Not Interested ───────────────────────────────────────────
    {
      id: leadUuid(30),
      customerName: "Vikram Shetty",
      phoneMasked: "+91 XXXXX 0130",
      requestedAmountInr: 500000,
      source: "website_form",
      status: "not_interested",
      interestLevel: null,
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 19 * HOUR_MS),
      lastCallOutcome: "not_interested",
      callAttemptCount: 2,
      createdAt: isoAt(nowMs - 7.9 * DAY_MS),
      updatedAt: isoAt(nowMs - 19 * HOUR_MS),
    },
    {
      id: leadUuid(31),
      customerName: "Alok Dubey",
      phoneMasked: "+91 XXXXX 0131",
      requestedAmountInr: 400000,
      source: "social_campaign",
      status: "not_interested",
      interestLevel: null,
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 44 * HOUR_MS),
      lastCallOutcome: "not_interested",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 6.4 * DAY_MS),
      updatedAt: isoAt(nowMs - 44 * HOUR_MS),
    },
    {
      id: leadUuid(32),
      customerName: "Farhan Qureshi",
      phoneMasked: "+91 XXXXX 0132",
      requestedAmountInr: 1350000,
      source: "inbound_missed_call",
      status: "not_interested",
      interestLevel: null,
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 65 * HOUR_MS),
      lastCallOutcome: "not_interested",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 5.6 * DAY_MS),
      updatedAt: isoAt(nowMs - 65 * HOUR_MS),
    },
    {
      id: leadUuid(33),
      customerName: "Geeta Pillai",
      phoneMasked: "+91 XXXXX 0133",
      requestedAmountInr: 750000,
      source: "branch_walk_in",
      status: "not_interested",
      interestLevel: null,
      nextFollowUpAt: null,
      isOptedOut: false,
      optedOutAt: null,
      optOutReason: null,
      lastContactedAt: isoAt(nowMs - 91 * HOUR_MS),
      lastCallOutcome: "not_interested",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 8 * DAY_MS),
      updatedAt: isoAt(nowMs - 91 * HOUR_MS),
    },

    // ── Excluded: 2 Opted Out ────────────────────────────────────────────────
    {
      id: leadUuid(34),
      customerName: "Deepak Chawla",
      phoneMasked: "+91 XXXXX 0134",
      requestedAmountInr: 2000000,
      source: "partner_referral",
      status: "interested",
      interestLevel: "hot",
      nextFollowUpAt: null,
      isOptedOut: true,
      optedOutAt: isoAt(nowMs - 16 * HOUR_MS),
      optOutReason: "Requested DND over SMS",
      lastContactedAt: isoAt(nowMs - 43 * HOUR_MS),
      lastCallOutcome: "call_back",
      callAttemptCount: 2,
      createdAt: isoAt(nowMs - 8.5 * DAY_MS),
      updatedAt: isoAt(nowMs - 16 * HOUR_MS),
    },
    {
      id: leadUuid(35),
      customerName: "Sonal Mehta",
      phoneMasked: "+91 XXXXX 0135",
      requestedAmountInr: 600000,
      source: "website_form",
      status: "contacted",
      interestLevel: null,
      nextFollowUpAt: null,
      isOptedOut: true,
      optedOutAt: isoAt(nowMs - 42 * HOUR_MS),
      optOutReason: "Asked not to be contacted again",
      lastContactedAt: isoAt(nowMs - 42.5 * HOUR_MS),
      lastCallOutcome: "answered",
      callAttemptCount: 1,
      createdAt: isoAt(nowMs - 6.9 * DAY_MS),
      updatedAt: isoAt(nowMs - 42 * HOUR_MS),
    },
  ];

  const rawCallLogs: CallLog[] = [
    // Priya Nair (#1 overdue)
    {
      id: callUuid(1),
      leadId: leadUuid(1),
      clientRequestId: reqUuid(1),
      outcome: "answered",
      notes:
        "Initial discovery call. Needs ₹8L working capital for textile unit. Will check last 6 months GST returns.",
      requestedFollowUpAt: null,
      occurredAt: isoAt(nowMs - 95 * HOUR_MS),
      createdAt: isoAt(nowMs - 95 * HOUR_MS),
    },
    {
      id: callUuid(2),
      leadId: leadUuid(1),
      clientRequestId: reqUuid(2),
      outcome: "call_back",
      notes:
        "Reviewed GST summary with accountant. Asked for a follow-up call before travelling to Surat.",
      requestedFollowUpAt: isoAt(priyaDueMs),
      occurredAt: isoAt(nowMs - 40 * HOUR_MS),
      createdAt: isoAt(nowMs - 40 * HOUR_MS),
    },
    // Rohan Deshmukh (#2 overdue)
    {
      id: callUuid(3),
      leadId: leadUuid(2),
      clientRequestId: reqUuid(3),
      outcome: "call_back",
      notes: "Customer was driving; asked for a callback at the scheduled slot.",
      requestedFollowUpAt: isoAt(rohanDueMs),
      occurredAt: isoAt(nowMs - 21 * HOUR_MS),
      createdAt: isoAt(nowMs - 21 * HOUR_MS),
    },
    // Kavya Menon (#3 overdue)
    {
      id: callUuid(4),
      leadId: leadUuid(3),
      clientRequestId: reqUuid(4),
      outcome: "call_back",
      notes:
        "Strongly interested in ₹2.25L clinic equipment top-up. Confirmed callback slot.",
      requestedFollowUpAt: isoAt(tiedDueMs),
      occurredAt: isoAt(nowMs - 18 * HOUR_MS),
      createdAt: isoAt(nowMs - 18 * HOUR_MS),
    },
    // Siddharth Malhotra (#4 overdue)
    {
      id: callUuid(5),
      leadId: leadUuid(4),
      clientRequestId: reqUuid(5),
      outcome: "call_back",
      notes:
        "Existing customer expanding second store. Ready to share bank statements at callback.",
      requestedFollowUpAt: isoAt(tiedDueMs),
      occurredAt: isoAt(nowMs - 16 * HOUR_MS),
      createdAt: isoAt(nowMs - 16 * HOUR_MS),
    },
    // 6 calls logged today (IST)
    {
      id: callUuid(6),
      leadId: leadUuid(15),
      clientRequestId: reqUuid(6),
      outcome: "answered",
      notes:
        "Discussed ₹9L expansion requirement. Ready to upload ITR and bank statement later this week.",
      requestedFollowUpAt: null,
      occurredAt: isoAt(meeraCallMs),
      createdAt: isoAt(meeraCallMs),
    },
    {
      id: callUuid(7),
      leadId: leadUuid(5),
      clientRequestId: reqUuid(7),
      outcome: "call_back",
      notes:
        "Interested in ₹6.5L personal loan consolidation. Requested quick follow-up after standup.",
      requestedFollowUpAt: isoAt(nehaDueMs),
      occurredAt: isoAt(nehaCallMs),
      createdAt: isoAt(nehaCallMs),
    },
    {
      id: callUuid(8),
      leadId: leadUuid(6),
      clientRequestId: reqUuid(8),
      outcome: "call_back",
      notes:
        "Partner referral, verified business vintage of 4 years. Asked for a callback later today.",
      requestedFollowUpAt: isoAt(kabirDueMs),
      occurredAt: isoAt(kabirCallMs),
      createdAt: isoAt(kabirCallMs),
    },
    {
      id: callUuid(9),
      leadId: leadUuid(7),
      clientRequestId: reqUuid(9),
      outcome: "call_back",
      notes:
        "Comparing tenure options for ₹4.5L home renovation loan. Requested follow-up later today.",
      requestedFollowUpAt: isoAt(ananyaDueMs),
      occurredAt: isoAt(ananyaCallMs),
      createdAt: isoAt(ananyaCallMs),
    },
    {
      id: callUuid(10),
      leadId: leadUuid(9),
      clientRequestId: reqUuid(10),
      outcome: "call_back",
      notes: "Busy at office reception; requested a callback later today.",
      requestedFollowUpAt: isoAt(shreyaDueMs),
      occurredAt: isoAt(shreyaCallMs),
      createdAt: isoAt(shreyaCallMs),
    },
    {
      id: callUuid(11),
      leadId: leadUuid(27),
      clientRequestId: reqUuid(11),
      outcome: "no_answer",
      notes: "", // Blank notes allowed only for no_answer
      requestedFollowUpAt: null,
      occurredAt: isoAt(pallaviCallMs),
      createdAt: isoAt(pallaviCallMs),
    },
    // Interested & other historical calls
    {
      id: callUuid(12),
      leadId: leadUuid(14),
      clientRequestId: reqUuid(12),
      outcome: "answered",
      notes:
        "Very responsive. Asked about document checklist for ₹12L machinery loan; comparing two lenders this week.",
      requestedFollowUpAt: null,
      occurredAt: isoAt(nowMs - 24 * HOUR_MS),
      createdAt: isoAt(nowMs - 24 * HOUR_MS),
    },
    {
      id: callUuid(13),
      leadId: leadUuid(16),
      clientRequestId: reqUuid(13),
      outcome: "answered",
      notes:
        "Wants ₹5.5L for retail inventory purchase before festive quarter. Asked to hear back after discussing with spouse.",
      requestedFollowUpAt: null,
      occurredAt: isoAt(nowMs - 45 * HOUR_MS),
      createdAt: isoAt(nowMs - 45 * HOUR_MS),
    },
    {
      id: callUuid(14),
      leadId: leadUuid(18),
      clientRequestId: reqUuid(14),
      outcome: "answered",
      notes:
        "Interested long-term for ₹32L warehouse expansion, but timing depends on Q1 lease approval.",
      requestedFollowUpAt: null,
      occurredAt: isoAt(nowMs - 66 * HOUR_MS),
      createdAt: isoAt(nowMs - 66 * HOUR_MS),
    },
    {
      id: callUuid(15),
      leadId: leadUuid(26),
      clientRequestId: reqUuid(15),
      outcome: "no_answer",
      notes: "Rang twice, voicemail not configured.",
      requestedFollowUpAt: null,
      occurredAt: isoAt(nowMs - 48 * HOUR_MS),
      createdAt: isoAt(nowMs - 48 * HOUR_MS),
    },
    {
      id: callUuid(16),
      leadId: leadUuid(28),
      clientRequestId: reqUuid(16),
      outcome: "answered",
      notes: "Just checking rough market options; no immediate requirement.",
      requestedFollowUpAt: null,
      occurredAt: isoAt(nowMs - 70 * HOUR_MS),
      createdAt: isoAt(nowMs - 70 * HOUR_MS),
    },
    // Not interested lead (Vikram Shetty) — historical call preserved
    {
      id: callUuid(17),
      leadId: leadUuid(30),
      clientRequestId: reqUuid(17),
      outcome: "answered",
      notes: "Initially curious about ₹5L business overdraft for Q1.",
      requestedFollowUpAt: null,
      occurredAt: isoAt(nowMs - 72 * HOUR_MS),
      createdAt: isoAt(nowMs - 72 * HOUR_MS),
    },
    {
      id: callUuid(18),
      leadId: leadUuid(30),
      clientRequestId: reqUuid(18),
      outcome: "not_interested",
      notes:
        "Secured funding through existing banking relationship. Please close lead.",
      requestedFollowUpAt: null,
      occurredAt: isoAt(nowMs - 19 * HOUR_MS),
      createdAt: isoAt(nowMs - 19 * HOUR_MS),
    },
    {
      id: callUuid(19),
      leadId: leadUuid(31),
      clientRequestId: reqUuid(19),
      outcome: "not_interested",
      notes: "Postponed renovation plan indefinitely.",
      requestedFollowUpAt: null,
      occurredAt: isoAt(nowMs - 44 * HOUR_MS),
      createdAt: isoAt(nowMs - 44 * HOUR_MS),
    },
    // Opted-out lead (Deepak Chawla) — historical call with past callback request
    {
      id: callUuid(20),
      leadId: leadUuid(34),
      clientRequestId: reqUuid(20),
      outcome: "call_back",
      notes:
        "Asked to discuss ₹20L expansion loan. Later sent DND opt-out SMS.",
      requestedFollowUpAt: isoAt(nowMs - 24 * HOUR_MS),
      occurredAt: isoAt(nowMs - 43 * HOUR_MS),
      createdAt: isoAt(nowMs - 43 * HOUR_MS),
    },
    {
      id: callUuid(21),
      leadId: leadUuid(35),
      clientRequestId: reqUuid(21),
      outcome: "answered",
      notes: "Asked to be removed from all telecalling follow-ups.",
      requestedFollowUpAt: null,
      occurredAt: isoAt(nowMs - 42.5 * HOUR_MS),
      createdAt: isoAt(nowMs - 42.5 * HOUR_MS),
    },
  ];

  const rawSuggestions: AiSuggestion[] = [
    {
      id: aiUuid(1),
      callLogId: callUuid(2),
      leadId: leadUuid(1),
      attemptNumber: 1,
      sourceMode: "mock",
      modelName: null,
      promptVersion: "preview-static",
      status: "succeeded",
      errorCode: null,
      errorMessage: null,
      latencyMs: 0,
      aiSummary:
        "Customer reviewed GST summary with accountant and requested a follow-up before Surat trip.",
      aiInterestLevel: "warm",
      aiInterestInsufficient: false,
      aiInterestEvidence: null,
      aiSuggestedAction:
        "Call Priya with the GST document checklist and confirm preferred callback window.",
      aiSuggestedFollowUpAt: isoAt(priyaDueMs),
      aiFollowUpSourcePhrase: "follow-up call before travelling to Surat",
      aiReasoning: null,
      followUpDroppedUngrounded: false,
      followUpNeedsManualTime: false,
      reviewStatus: "pending",
      reviewedSummary: null,
      reviewedInterestLevel: null,
      reviewedNextAction: null,
      reviewedFollowUpAt: null,
      wasEdited: false,
      reviewedAt: null,
      createdAt: isoAt(nowMs - 39.5 * HOUR_MS),
    },
    {
      id: aiUuid(2),
      callLogId: callUuid(12),
      leadId: leadUuid(14),
      attemptNumber: 1,
      sourceMode: "mock",
      modelName: null,
      promptVersion: "preview-static",
      status: "succeeded",
      errorCode: null,
      errorMessage: null,
      latencyMs: 0,
      aiSummary:
        "Responsive lead comparing two lenders for ₹12L machinery loan; requested document checklist.",
      aiInterestLevel: "hot",
      aiInterestInsufficient: false,
      aiInterestEvidence: null,
      aiSuggestedAction:
        "Follow up promptly to confirm checklist receipt and timeline for submitting documents.",
      aiSuggestedFollowUpAt: null,
      aiFollowUpSourcePhrase: null,
      aiReasoning: null,
      followUpDroppedUngrounded: false,
      followUpNeedsManualTime: false,
      reviewStatus: "accepted",
      reviewedSummary:
        "Responsive lead comparing two lenders for ₹12L machinery loan; requested document checklist.",
      reviewedInterestLevel: "hot",
      reviewedNextAction:
        "Follow up promptly to confirm checklist receipt and timeline for submitting documents.",
      reviewedFollowUpAt: null,
      wasEdited: false,
      reviewedAt: isoAt(nowMs - 23.5 * HOUR_MS),
      createdAt: isoAt(nowMs - 23.9 * HOUR_MS),
    },
    {
      id: aiUuid(3),
      callLogId: callUuid(17),
      leadId: leadUuid(30),
      attemptNumber: 1,
      sourceMode: "mock",
      modelName: null,
      promptVersion: "preview-static",
      status: "succeeded",
      errorCode: null,
      errorMessage: null,
      latencyMs: 0,
      aiSummary: "Explored ₹5L business overdraft option for upcoming quarter.",
      aiInterestLevel: "warm",
      aiInterestInsufficient: false,
      aiInterestEvidence: null,
      aiSuggestedAction:
        "Check back once Q1 working-capital requirements are finalized.",
      aiSuggestedFollowUpAt: null,
      aiFollowUpSourcePhrase: null,
      aiReasoning: null,
      followUpDroppedUngrounded: false,
      followUpNeedsManualTime: false,
      reviewStatus: "accepted",
      reviewedSummary:
        "Explored ₹5L business overdraft option for upcoming quarter.",
      reviewedInterestLevel: "warm",
      reviewedNextAction:
        "Check back once Q1 working-capital requirements are finalized.",
      reviewedFollowUpAt: null,
      wasEdited: false,
      reviewedAt: isoAt(nowMs - 71.5 * HOUR_MS),
      createdAt: isoAt(nowMs - 71.9 * HOUR_MS),
    },
  ];

  return {
    asOfUtc,
    asOfDate,
    leads: rawLeads.map((lead) => LeadRecordSchema.parse(lead)),
    callLogs: rawCallLogs.map((log) => CallLogSchema.parse(log)),
    aiSuggestions: rawSuggestions.map((s) => AiSuggestionSchema.parse(s)),
  };
}
