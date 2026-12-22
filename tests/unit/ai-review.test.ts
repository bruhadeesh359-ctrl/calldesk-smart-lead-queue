import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockAuthEnv = {
  APP_PIN: "482916",
  SESSION_SECRET: "test-session-secret-with-at-least-32-chars!",
  SESSION_TTL_HOURS: 8,
};

vi.mock("@/lib/env", () => ({
  DEFAULT_GEMINI_MODEL: "gemini-2.5-flash",
  getAuthEnv: () => mockAuthEnv,
}));

const mockSupabaseClient = {
  from: vi.fn(),
  rpc: vi.fn(),
};
vi.mock("@/lib/db/supabase", () => ({
  getSupabaseAdminClient: () => mockSupabaseClient,
}));

import {
  GET as getAiSuggestions,
  POST as postAiSuggestionReview,
} from "@/app/api/leads/[id]/ai-suggestions/route";
import { verifyAndNormalizeAiOutput } from "@/lib/ai/grounding";
import {
  PREVIEW_TOKEN_TTL_SECONDS,
  createAiPreviewToken,
  verifyAiPreviewToken,
} from "@/lib/ai/preview-token";
import {
  CALLDESK_AI_PROMPT_VERSION,
  type AiPreviewResponseDto,
} from "@/lib/ai/schemas";
import {
  createSessionToken,
  getSessionCookieName,
  verifySessionToken,
} from "@/lib/auth/session";
import {
  computeDraftEditFlags,
  createAiReviewDraft,
  requestAiPreview,
  submitAiReview,
} from "@/lib/http/client-ai";

/**
 * NOTE: ALL tests in this file use MOCKED Supabase/RPC/fetch adapters.
 * They do NOT call the live Gemini API or Supabase PostgreSQL.
 */

const LEAD_A = "10000000-0000-4000-8000-000000000001";
const LEAD_B = "10000000-0000-4000-8000-000000000002";
const CALL_A = "20000000-0000-4000-8000-000000000001";
const SUGGESTION_ID = "50000000-0000-4000-8000-000000000001";
const BASE_NOW_MS = Date.parse("2026-12-22T02:00:00.000Z");

function createAuthSession() {
  return createSessionToken(mockAuthEnv.SESSION_SECRET, 8);
}

function cookieFor(token: string): string {
  return `${getSessionCookieName()}=${token}`;
}

function basePreview(
  overrides: Partial<Omit<AiPreviewResponseDto, "previewToken" | "previewExpiresAt">> = {},
): Omit<AiPreviewResponseDto, "previewToken" | "previewExpiresAt"> {
  return {
    leadId: LEAD_A,
    callLogId: CALL_A,
    sourceMode: "gemini",
    modelName: "gemini-4-hydrogen",
    promptVersion: CALLDESK_AI_PROMPT_VERSION,
    latencyMs: 4200,
    persisted: false,
    suggestion: {
      summary: "Customer asked for a callback tomorrow at 3:30 PM.",
      interestLevel: "warm",
      interestEvidence: "asked for a callback",
      suggestedNextAction: "Call back tomorrow at 3:30 PM IST.",
      suggestedFollowUpAt: "2026-12-23T10:00:00.456Z",
      followUpEvidence: "tomorrow at 3:30 PM",
      reasoning: "Borrower requested a concrete follow-up window.",
    },
    grounding: {
      interestEvidenceVerified: true,
      followUpEvidenceVerified: true,
      followUpDroppedReason: null,
      followUpNeedsManualTime: false,
      downgradedFields: [],
    },
    ...overrides,
  };
}

function buildDbSuggestionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: SUGGESTION_ID,
    call_log_id: CALL_A,
    lead_id: LEAD_A,
    attempt_number: 1,
    source_mode: "gemini",
    model_name: "gemini-4-hydrogen",
    prompt_version: CALLDESK_AI_PROMPT_VERSION,
    status: "succeeded",
    error_code: null,
    error_message: null,
    latency_ms: 4200,
    ai_summary: "Customer asked for a callback tomorrow at 3:30 PM.",
    ai_interest_level: "warm",
    ai_interest_insufficient: false,
    ai_interest_evidence: "asked for a callback",
    ai_suggested_action: "Call back tomorrow at 3:30 PM IST.",
    ai_suggested_follow_up_at: "2026-12-23T10:00:00.456+00:00",
    ai_follow_up_evidence: "tomorrow at 3:30 PM",
    ai_reasoning: "Borrower requested a concrete follow-up window.",
    follow_up_dropped_ungrounded: false,
    follow_up_needs_manual_time: false,
    review_status: "accepted",
    reviewed_summary: "Customer asked for a callback tomorrow at 3:30 PM.",
    reviewed_interest_level: "warm",
    reviewed_next_action: "Call back tomorrow at 3:30 PM IST.",
    reviewed_follow_up_at: "2026-12-23T10:00:00.456+00:00",
    was_edited: false,
    reviewed_at: "2026-12-22T02:05:00+00:00",
    created_at: "2026-12-22T02:05:00+00:00",
    ...overrides,
  };
}

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full));
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Signed AI preview tokens (domain-separated HMAC-SHA256)", () => {
  it("verifies a valid token and cannot be used as a session cookie", () => {
    const session = createAuthSession();
    const created = createAiPreviewToken(
      { sessionJti: session.payload.jti, preview: basePreview() },
      mockAuthEnv.SESSION_SECRET,
      BASE_NOW_MS,
    );

    const verified = verifyAiPreviewToken(created.token, {
      sessionSecret: mockAuthEnv.SESSION_SECRET,
      expectedSessionJti: session.payload.jti,
      expectedLeadId: LEAD_A,
      nowMs: BASE_NOW_MS + 60_000,
    });
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.payload.jti).toBe(created.previewJti);
      expect(verified.payload.leadId).toBe(LEAD_A);
      expect(verified.payload.callLogId).toBe(CALL_A);
    }

    // Domain separation: preview token is rejected as a session token
    expect(
      verifySessionToken(created.token, mockAuthEnv.SESSION_SECRET, BASE_NOW_MS),
    ).toBeNull();
  });

  it("rejects tampered, non-canonical Base64URL, expired, wrong-session, and wrong-lead tokens", () => {
    const session = createAuthSession();
    const created = createAiPreviewToken(
      { sessionJti: session.payload.jti, preview: basePreview() },
      mockAuthEnv.SESSION_SECRET,
      BASE_NOW_MS,
    );
    const [payloadPart, sigPart] = created.token.split(".");

    // Non-canonical characters & padding bits
    expect(
      verifyAiPreviewToken(`${payloadPart}.${sigPart}=`, {
        sessionSecret: mockAuthEnv.SESSION_SECRET,
        expectedSessionJti: session.payload.jti,
        expectedLeadId: LEAD_A,
        nowMs: BASE_NOW_MS,
      }).ok,
    ).toBe(false);

    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const lastIdx = alphabet.indexOf(sigPart![sigPart!.length - 1]!);
    const mutatedSig = sigPart!.slice(0, -1) + alphabet[lastIdx ^ 1]!;
    expect(
      verifyAiPreviewToken(`${payloadPart}.${mutatedSig}`, {
        sessionSecret: mockAuthEnv.SESSION_SECRET,
        expectedSessionJti: session.payload.jti,
        expectedLeadId: LEAD_A,
        nowMs: BASE_NOW_MS,
      }).ok,
    ).toBe(false);

    // Tampered payload
    const forgedPayload = Buffer.from(
      JSON.stringify({ v: 1, leadId: LEAD_B }),
      "utf8",
    ).toString("base64url");
    expect(
      verifyAiPreviewToken(`${forgedPayload}.${sigPart}`, {
        sessionSecret: mockAuthEnv.SESSION_SECRET,
        expectedSessionJti: session.payload.jti,
        expectedLeadId: LEAD_A,
        nowMs: BASE_NOW_MS,
      }).ok,
    ).toBe(false);

    // Expired after 30 minutes
    const expired = verifyAiPreviewToken(created.token, {
      sessionSecret: mockAuthEnv.SESSION_SECRET,
      expectedSessionJti: session.payload.jti,
      expectedLeadId: LEAD_A,
      nowMs: BASE_NOW_MS + PREVIEW_TOKEN_TTL_SECONDS * 1000,
    });
    expect(expired).toMatchObject({ ok: false, code: "PREVIEW_TOKEN_EXPIRED" });

    // Wrong session
    const wrongSession = verifyAiPreviewToken(created.token, {
      sessionSecret: mockAuthEnv.SESSION_SECRET,
      expectedSessionJti: "different-session-jti-00001",
      expectedLeadId: LEAD_A,
      nowMs: BASE_NOW_MS,
    });
    expect(wrongSession).toMatchObject({
      ok: false,
      code: "PREVIEW_TOKEN_WRONG_SESSION",
    });

    // Wrong lead
    const wrongLead = verifyAiPreviewToken(created.token, {
      sessionSecret: mockAuthEnv.SESSION_SECRET,
      expectedSessionJti: session.payload.jti,
      expectedLeadId: LEAD_B,
      nowMs: BASE_NOW_MS,
    });
    expect(wrongLead).toMatchObject({
      ok: false,
      code: "PREVIEW_TOKEN_WRONG_LEAD",
    });
  });
});

describe("Grounding regression — insufficient_evidence clears interestEvidence", () => {
  it("sets interestEvidence=null when model returns insufficient_evidence with a quote", () => {
    const result = verifyAndNormalizeAiOutput(
      {
        summary: "Borrower sounded busy and ended the call.",
        interestLevel: "insufficient_evidence",
        interestEvidence: "sounded busy",
        suggestedNextAction: null,
        suggestedFollowUpAt: null,
        followUpEvidence: null,
        reasoning: "Busy call does not indicate loan interest.",
      },
      {
        outcome: "answered",
        notes: "Borrower sounded busy and ended the call.",
        callOccurredAtUtc: "2026-12-22T02:00:00.000Z",
        currentInterestLevel: null,
      },
    );

    expect(result.suggestion.interestLevel).toBe("insufficient_evidence");
    expect(result.suggestion.interestEvidence).toBeNull();
    expect(result.grounding.downgradedFields).toContain("interestEvidence");
  });
});

describe("AI review persistence & retrieval API (/api/leads/[id]/ai-suggestions)", () => {
  it("enforces 401 unauth, 403 cross-origin, 415 non-JSON, and rejects client-supplied original AI fields", async () => {
    const session = createAuthSession();
    const preview = createAiPreviewToken(
      { sessionJti: session.payload.jti, preview: basePreview() },
      mockAuthEnv.SESSION_SECRET,
    );

    expect(
      (
        await getAiSuggestions(
          new Request(`http://localhost:3000/api/leads/${LEAD_A}/ai-suggestions`),
          { params: Promise.resolve({ id: LEAD_A }) },
        )
      ).status,
    ).toBe(401);

    expect(
      (
        await postAiSuggestionReview(
          new Request(`http://localhost:3000/api/leads/${LEAD_A}/ai-suggestions`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          }),
          { params: Promise.resolve({ id: LEAD_A }) },
        )
      ).status,
    ).toBe(401);

    expect(
      (
        await postAiSuggestionReview(
          new Request(
            `https://calldesk.example.com/api/leads/${LEAD_A}/ai-suggestions`,
            {
              method: "POST",
              headers: {
                cookie: cookieFor(session.token),
                Origin: "https://evil.example.com",
                "Content-Type": "application/json",
              },
              body: JSON.stringify({}),
            },
          ),
          { params: Promise.resolve({ id: LEAD_A }) },
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await postAiSuggestionReview(
          new Request(`http://localhost:3000/api/leads/${LEAD_A}/ai-suggestions`, {
            method: "POST",
            headers: {
              cookie: cookieFor(session.token),
              "Content-Type": "text/plain",
            },
            body: "bad",
          }),
          { params: Promise.resolve({ id: LEAD_A }) },
        )
      ).status,
    ).toBe(415);

    const injectedOriginal = await postAiSuggestionReview(
      new Request(`http://localhost:3000/api/leads/${LEAD_A}/ai-suggestions`, {
        method: "POST",
        headers: {
          cookie: cookieFor(session.token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          previewToken: preview.token,
          action: "approve",
          reviewedSummary: "Valid summary",
          reviewedInterestLevel: "warm",
          reviewedNextAction: "Call back",
          reviewedFollowUpAt: null,
          aiSummary: "Forged original AI summary",
        }),
      }),
      { params: Promise.resolve({ id: LEAD_A }) },
    );
    expect(injectedOriginal.status).toBe(400);
    expect(mockSupabaseClient.rpc).not.toHaveBeenCalled();
  });

  it("rejects cross-lead preview token reuse with 403", async () => {
    const session = createAuthSession();
    const preview = createAiPreviewToken(
      { sessionJti: session.payload.jti, preview: basePreview() },
      mockAuthEnv.SESSION_SECRET,
    );

    const res = await postAiSuggestionReview(
      new Request(`http://localhost:3000/api/leads/${LEAD_B}/ai-suggestions`, {
        method: "POST",
        headers: {
          cookie: cookieFor(session.token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          previewToken: preview.token,
          action: "approve",
          reviewedSummary: "Trying to attach Lead A preview to Lead B",
          reviewedInterestLevel: "warm",
          reviewedNextAction: null,
          reviewedFollowUpAt: null,
        }),
      }),
      { params: Promise.resolve({ id: LEAD_B }) },
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("PREVIEW_TOKEN_WRONG_LEAD");
    expect(mockSupabaseClient.rpc).not.toHaveBeenCalled();
  });

  it("maps insufficient_evidence and nullable next action to exact 22-arg RPC contract without p_was_edited", async () => {
    const session = createAuthSession();
    const preview = createAiPreviewToken(
      {
        sessionJti: session.payload.jti,
        preview: basePreview({
          suggestion: {
            summary: "Busy at reception; asked to try later.",
            interestLevel: "insufficient_evidence",
            interestEvidence: null,
            suggestedNextAction: null,
            suggestedFollowUpAt: null,
            followUpEvidence: "try later",
            reasoning: "No evidence of loan interest or exact time.",
          },
          grounding: {
            interestEvidenceVerified: false,
            followUpEvidenceVerified: true,
            followUpDroppedReason: null,
            followUpNeedsManualTime: true,
            downgradedFields: [],
          },
        }),
      },
      mockAuthEnv.SESSION_SECRET,
    );

    mockSupabaseClient.rpc.mockResolvedValueOnce({
      data: {
        idempotent_replay: false,
        ai_suggestion: buildDbSuggestionRow({
          ai_summary: "Busy at reception; asked to try later.",
          ai_interest_level: null,
          ai_interest_insufficient: true,
          ai_interest_evidence: null,
          ai_suggested_action: null,
          ai_suggested_follow_up_at: null,
          ai_follow_up_evidence: "try later",
          ai_reasoning: "No evidence of loan interest or exact time.",
          follow_up_needs_manual_time: true,
          review_status: "edited",
          reviewed_summary: "Busy — retry call during evening window.",
          reviewed_interest_level: "warm",
          reviewed_next_action: "Call back around 6 PM IST.",
          reviewed_follow_up_at: null,
          was_edited: true,
        }),
      },
      error: null,
    });

    const res = await postAiSuggestionReview(
      new Request(`http://localhost:3000/api/leads/${LEAD_A}/ai-suggestions`, {
        method: "POST",
        headers: {
          cookie: cookieFor(session.token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          previewToken: preview.token,
          action: "approve",
          reviewedSummary: "Busy — retry call during evening window.",
          reviewedInterestLevel: "warm",
          reviewedNextAction: "Call back around 6 PM IST.",
          reviewedFollowUpAt: null,
        }),
      }),
      { params: Promise.resolve({ id: LEAD_A }) },
    );

    expect(res.status).toBe(201);
    const rpcArgs = mockSupabaseClient.rpc.mock.calls[0]![1];
    expect(mockSupabaseClient.rpc.mock.calls[0]![0]).toBe(
      "save_reviewed_ai_suggestion",
    );
    expect(Object.keys(rpcArgs)).toHaveLength(22);
    expect(rpcArgs).not.toHaveProperty("p_was_edited");
    expect(rpcArgs.p_ai_interest_level).toBeNull();
    expect(rpcArgs.p_ai_interest_insufficient).toBe(true);
    expect(rpcArgs.p_ai_interest_evidence).toBeNull();
    expect(rpcArgs.p_ai_suggested_action).toBeNull();
    expect(rpcArgs.p_reviewed_interest_level).toBe("warm");
    const body = await res.json();
    expect(body.suggestion.aiInterestInsufficient).toBe(true);
    expect(body.suggestion.reviewStatus).toBe("edited");
    expect(body.suggestion.wasEdited).toBe(true);
  });

  it("handles dismissal, idempotent replay (200), IDEMPOTENCY_KEY_MISMATCH (409), and DB outage (500)", async () => {
    const session = createAuthSession();
    const preview = createAiPreviewToken(
      { sessionJti: session.payload.jti, preview: basePreview() },
      mockAuthEnv.SESSION_SECRET,
    );

    // Reject dismissed with non-null reviewed fields
    const badDismiss = await postAiSuggestionReview(
      new Request(`http://localhost:3000/api/leads/${LEAD_A}/ai-suggestions`, {
        method: "POST",
        headers: {
          cookie: cookieFor(session.token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          previewToken: preview.token,
          action: "dismiss",
          reviewedSummary: "should be null",
          reviewedInterestLevel: null,
          reviewedNextAction: null,
          reviewedFollowUpAt: null,
        }),
      }),
      { params: Promise.resolve({ id: LEAD_A }) },
    );
    expect(badDismiss.status).toBe(400);

    // Valid replay returns 200
    mockSupabaseClient.rpc.mockResolvedValueOnce({
      data: {
        idempotent_replay: true,
        ai_suggestion: buildDbSuggestionRow({
          review_status: "dismissed",
          reviewed_summary: null,
          reviewed_interest_level: null,
          reviewed_next_action: null,
          reviewed_follow_up_at: null,
          was_edited: false,
        }),
      },
      error: null,
    });
    const replayRes = await postAiSuggestionReview(
      new Request(`http://localhost:3000/api/leads/${LEAD_A}/ai-suggestions`, {
        method: "POST",
        headers: {
          cookie: cookieFor(session.token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          previewToken: preview.token,
          action: "dismiss",
          reviewedSummary: null,
          reviewedInterestLevel: null,
          reviewedNextAction: null,
          reviewedFollowUpAt: null,
        }),
      }),
      { params: Promise.resolve({ id: LEAD_A }) },
    );
    expect(replayRes.status).toBe(200);
    expect((await replayRes.json()).idempotentReplay).toBe(true);

    // Mismatch returns 409
    mockSupabaseClient.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: "22023", message: "IDEMPOTENCY_KEY_MISMATCH: conflict" },
    });
    const mismatchRes = await postAiSuggestionReview(
      new Request(`http://localhost:3000/api/leads/${LEAD_A}/ai-suggestions`, {
        method: "POST",
        headers: {
          cookie: cookieFor(session.token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          previewToken: preview.token,
          action: "dismiss",
          reviewedSummary: null,
          reviewedInterestLevel: null,
          reviewedNextAction: null,
          reviewedFollowUpAt: null,
        }),
      }),
      { params: Promise.resolve({ id: LEAD_A }) },
    );
    expect(mismatchRes.status).toBe(409);

    // DB failure returns safe 500
    mockSupabaseClient.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: "08006", message: "internal secret pg host" },
    });
    const dbErr = await postAiSuggestionReview(
      new Request(`http://localhost:3000/api/leads/${LEAD_A}/ai-suggestions`, {
        method: "POST",
        headers: {
          cookie: cookieFor(session.token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          previewToken: preview.token,
          action: "dismiss",
          reviewedSummary: null,
          reviewedInterestLevel: null,
          reviewedNextAction: null,
          reviewedFollowUpAt: null,
        }),
      }),
      { params: Promise.resolve({ id: LEAD_A }) },
    );
    expect(dbErr.status).toBe(500);
    expect(await dbErr.text()).not.toContain("internal secret pg host");
  });

  it("retrieves persisted suggestions with explicit columns on GET", async () => {
    const session = createAuthSession();
    mockSupabaseClient.from.mockImplementation((table: string) => {
      if (table === "leads") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { id: LEAD_A }, error: null }),
            }),
          }),
        };
      }
      return {
        select: (cols: string) => {
          expect(cols).toContain("ai_interest_insufficient");
          expect(cols).toContain("ai_interest_evidence");
          expect(cols).toContain("ai_reasoning");
          return {
            eq: () => ({
              order: () => ({
                order: async () => ({
                  data: [buildDbSuggestionRow()],
                  error: null,
                }),
              }),
            }),
          };
        },
      };
    });

    const res = await getAiSuggestions(
      new Request(`http://localhost:3000/api/leads/${LEAD_A}/ai-suggestions`, {
        headers: { cookie: cookieFor(session.token) },
      }),
      { params: Promise.resolve({ id: LEAD_A }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.suggestions).toHaveLength(1);
    expect(body.suggestions[0].aiReasoning).toBe(
      "Borrower requested a concrete follow-up window.",
    );
    expect(body.suggestions[0].sourceMode).toBe("gemini");
  });
});

describe("Client AI review helper draft preservation & isolation", () => {
  it("preserves exact millisecond UTC follow-up when untouched and flags edits accurately", () => {
    const draft = createAiReviewDraft({
      ...basePreview(),
      previewToken: "tok_1234567890",
      previewExpiresAt: "2026-12-22T02:30:00.000Z",
    });

    expect(computeDraftEditFlags(draft).anyEdited).toBe(false);
    expect(
      computeDraftEditFlags({ ...draft, summary: "Updated summary" }).summaryEdited,
    ).toBe(true);
    expect(
      computeDraftEditFlags({ ...draft, interestLevel: "hot" }).interestEdited,
    ).toBe(true);
    expect(
      computeDraftEditFlags({
        ...draft,
        followUpIst: "2026-12-24T11:00",
        followUpTouched: true,
      }).followUpEdited,
    ).toBe(true);
  });

  it("preserves exact draft & previewToken on network or 500 failure and handles preview errors", async () => {
    const draft = {
      ...createAiReviewDraft({
        ...basePreview(),
        previewToken: "tok_1234567890",
        previewExpiresAt: "2026-12-22T02:30:00.000Z",
      }),
      summary: "My carefully edited summary",
    };

    const netFail = await submitAiReview(LEAD_A, draft, "approve", async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(netFail.ok).toBe(false);
    expect(netFail.retryable).toBe(true);
    expect(netFail.preservedDraft).toEqual(draft);
    expect(netFail.preservedDraft?.previewToken).toBe("tok_1234567890");

    const serverFail = await submitAiReview(
      LEAD_A,
      draft,
      "approve",
      async () =>
        new Response(
          JSON.stringify({
            error: { code: "DATABASE_ERROR", message: "DB down", retryable: true },
          }),
          { status: 500 },
        ),
    );
    expect(serverFail.ok).toBe(false);
    expect(serverFail.preservedDraft).toEqual(draft);

    const previewFail = await requestAiPreview(
      LEAD_A,
      CALL_A,
      async () =>
        new Response(
          JSON.stringify({
            error: { code: "AI_QUOTA_EXCEEDED", message: "Quota hit", retryable: false },
          }),
          { status: 429 },
        ),
    );
    expect(previewFail.ok).toBe(false);
    expect(previewFail.errorMessage).toContain("Quota hit");
  });

  it("ensures no client component imports preview-token, SESSION_SECRET, or server DB modules", () => {
    const componentDir = path.resolve(process.cwd(), "src", "components");
    for (const file of collectFiles(componentDir)) {
      const content = readFileSync(file, "utf8");
      expect(content, file).not.toContain("@/lib/ai/preview-token");
      expect(content, file).not.toContain("save_reviewed_ai_suggestion");
      expect(content, file).not.toContain("SESSION_SECRET");
      expect(content, file).not.toContain("GEMINI_API_KEY");
    }
  });
});
