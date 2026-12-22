import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockAuthEnv = {
  APP_PIN: "482916",
  SESSION_SECRET: "test-session-secret-with-at-least-32-chars!",
  SESSION_TTL_HOURS: 8,
};

let authEnvShouldThrow = false;
vi.mock("@/lib/env", () => ({
  getAuthEnv: () => {
    if (authEnvShouldThrow) {
      throw new Error("Invalid auth environment configuration: APP_PIN missing");
    }
    return mockAuthEnv;
  },
}));

const mockAdminClient = {
  from: vi.fn(),
  rpc: vi.fn(),
};
vi.mock("@/lib/db/supabase", () => ({
  getSupabaseAdminClient: () => mockAdminClient,
}));

const mockRateStore = {
  getAttempt: vi.fn(),
  saveAttempt: vi.fn(),
  deleteAttempt: vi.fn(),
};
vi.mock("@/lib/auth/rate-limit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/rate-limit")>(
    "@/lib/auth/rate-limit",
  );
  return {
    ...actual,
    createSupabaseRateLimitStore: () => mockRateStore,
  };
});

import { GET as getHealth } from "@/app/api/health/route";
import { POST as postLogin } from "@/app/api/auth/login/route";
import { POST as postLogout } from "@/app/api/auth/logout/route";
import { GET as getSession } from "@/app/api/auth/session/route";
import { GET as getWorkspace } from "@/app/api/workspace/route";
import { GET as getLeadById, PATCH as patchLeadById } from "@/app/api/leads/[id]/route";
import { POST as postLeadCall } from "@/app/api/leads/[id]/calls/route";
import {
  createSessionToken,
  getSessionCookieName,
} from "@/lib/auth/session";
import { proxy } from "@/proxy";
import { NextRequest } from "next/server";

/**
 * NOTE: All tests in this file use MOCKED Supabase/env/rate-limit adapters.
 * They verify route validation, auth guards, error handling, and RPC payload
 * contracts — NOT live Supabase PostgreSQL execution.
 */

const VALID_LEAD_ID = "10000000-0000-4000-8000-000000000001";
const VALID_REQUEST_ID = "20000000-0000-4000-8000-000000000001";
const VALID_CALL_ID = "30000000-0000-4000-8000-000000000001";

function buildRawLead(overrides: Record<string, unknown> = {}) {
  return {
    id: VALID_LEAD_ID,
    customer_name: "Aarav Mehta",
    masked_phone: "+91 XXXXX 0101",
    requested_amount_inr: 500000,
    source: "website_form",
    status: "callback_scheduled",
    interest_level: "hot",
    next_follow_up_at: "2020-01-01T05:30:00+00:00",
    is_opted_out: false,
    opted_out_at: null,
    opt_out_reason: null,
    last_contacted_at: "2020-01-01T04:00:00+00:00",
    last_call_outcome: "call_back",
    call_attempt_count: 1,
    created_at: "2019-12-31T05:30:00+00:00",
    updated_at: "2020-01-01T04:00:00+00:00",
    ...overrides,
  };
}

function buildRawCall(overrides: Record<string, unknown> = {}) {
  return {
    id: VALID_CALL_ID,
    lead_id: VALID_LEAD_ID,
    client_request_id: VALID_REQUEST_ID,
    outcome: "answered",
    notes: "Borrower asked for EMI breakdown",
    requested_follow_up_at: null,
    occurred_at: "2026-12-21T06:00:00+00:00",
    created_at: "2026-12-21T06:00:00+00:00",
    ...overrides,
  };
}

function authCookieHeader(): string {
  const session = createSessionToken(
    mockAuthEnv.SESSION_SECRET,
    mockAuthEnv.SESSION_TTL_HOURS,
  );
  return `${getSessionCookieName()}=${session.token}`;
}

function createWorkspaceFromMock(leadsRows: unknown[], todayCount = 2) {
  mockAdminClient.from.mockImplementation((table: string) => {
    if (table === "leads") {
      return {
        select: () => ({
          order: () => ({
            order: async () => ({ data: leadsRows, error: null }),
          }),
        }),
      };
    }
    if (table === "call_logs") {
      return {
        select: () => ({
          gte: () => ({
            lt: async () => ({ count: todayCount, error: null }),
          }),
        }),
      };
    }
    throw new Error(`Unexpected table ${table}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  authEnvShouldThrow = false;
  mockRateStore.getAttempt.mockResolvedValue(null);
  mockRateStore.saveAttempt.mockResolvedValue(undefined);
  mockRateStore.deleteAttempt.mockResolvedValue(undefined);
});

describe("Public health and Proxy guard", () => {
  it("allows /api/health without authentication", async () => {
    const res = getHealth();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
  });

  it("redirects unauthenticated page requests to /login and returns 401 for protected APIs", async () => {
    const pageRes = proxy(new NextRequest("http://localhost:3000/"));
    expect(pageRes.status).toBe(307);
    expect(pageRes.headers.get("location")).toContain("/login");

    const apiRes = proxy(
      new NextRequest("http://localhost:3000/api/workspace"),
    );
    expect(apiRes.status).toBe(401);
  });

  it("allows authenticated /api/workspace through proxy and redirects authenticated /login to /", () => {
    const cookie = authCookieHeader();
    const apiRes = proxy(
      new NextRequest("http://localhost:3000/api/workspace", {
        headers: { cookie },
      }),
    );
    expect(apiRes.status).toBe(200);

    const loginRes = proxy(
      new NextRequest("http://localhost:3000/login", { headers: { cookie } }),
    );
    expect(loginRes.status).toBe(307);
    expect(loginRes.headers.get("location")).toBe("http://localhost:3000/");
  });
});

describe("Auth route handlers (/api/auth/*)", () => {
  it("logs in with valid PIN, clears attempts, and sets HttpOnly SameSite=Lax cookie", async () => {
    const res = await postLogin(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: mockAuthEnv.APP_PIN }),
      }),
    );

    expect(res.status).toBe(200);
    expect(mockRateStore.deleteAttempt).toHaveBeenCalledTimes(1);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${getSessionCookieName()}=`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
    expect(setCookie.toLowerCase()).toContain("path=/");
  });

  it("returns generic 401 on wrong PIN without leaking configured PIN", async () => {
    const res = await postLogin(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: "000000" }),
      }),
    );
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).not.toContain(mockAuthEnv.APP_PIN);
    expect(mockRateStore.saveAttempt).toHaveBeenCalledTimes(1);
  });

  it("returns 429 with Retry-After when locked out and 503 when rate-limit DB fails", async () => {
    mockRateStore.getAttempt.mockResolvedValueOnce({
      key_hash: "a".repeat(64),
      failed_count: 5,
      window_start: new Date().toISOString(),
      locked_until: new Date(Date.now() + 120_000).toISOString(),
    });

    const lockedRes = await postLogin(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: mockAuthEnv.APP_PIN }),
      }),
    );
    expect(lockedRes.status).toBe(429);
    expect(Number(lockedRes.headers.get("retry-after"))).toBeGreaterThan(0);

    mockRateStore.getAttempt.mockRejectedValueOnce(new Error("DB offline"));
    const outageRes = await postLogin(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: mockAuthEnv.APP_PIN }),
      }),
    );
    expect(outageRes.status).toBe(503);
  });

  it("fails closed with 500 when auth env is missing and rejects malformed JSON with 400", async () => {
    const badJson = await postLogin(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad",
      }),
    );
    expect(badJson.status).toBe(400);

    authEnvShouldThrow = true;
    const missingEnv = await postLogin(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: "123456" }),
      }),
    );
    expect(missingEnv.status).toBe(500);
  });

  it("clears session cookie on logout and enforces 401/200 on /api/auth/session", async () => {
    const logoutRes = postLogout(
      new Request("http://localhost:3000/api/auth/logout", { method: "POST" }),
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");

    expect(
      getSession(new Request("http://localhost:3000/api/auth/session")).status,
    ).toBe(401);
    expect(
      getSession(
        new Request("http://localhost:3000/api/auth/session", {
          headers: { cookie: authCookieHeader() },
        }),
      ).status,
    ).toBe(200);
  });
});

describe("Protected lead & workspace APIs (mocked Supabase client)", () => {
  it("returns 401 across all protected routes when unauthenticated", async () => {
    expect(
      (await getWorkspace(new Request("http://localhost:3000/api/workspace")))
        .status,
    ).toBe(401);
    expect(
      (
        await getLeadById(
          new Request(`http://localhost:3000/api/leads/${VALID_LEAD_ID}`),
          { params: Promise.resolve({ id: VALID_LEAD_ID }) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await patchLeadById(
          new Request(`http://localhost:3000/api/leads/${VALID_LEAD_ID}`, {
            method: "PATCH",
            body: JSON.stringify({ isOptedOut: true }),
          }),
          { params: Promise.resolve({ id: VALID_LEAD_ID }) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await postLeadCall(
          new Request(
            `http://localhost:3000/api/leads/${VALID_LEAD_ID}/calls`,
            { method: "POST", body: JSON.stringify({}) },
          ),
          { params: Promise.resolve({ id: VALID_LEAD_ID }) },
        )
      ).status,
    ).toBe(401);
  });

  it("returns ranked live workspace DTOs with masked phone only and safe 500 on DB failure", async () => {
    createWorkspaceFromMock([buildRawLead()], 3);
    const res = await getWorkspace(
      new Request("http://localhost:3000/api/workspace", {
        headers: { cookie: authCookieHeader() },
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.summary.overdueCallbacks).toBe(1);
    expect(body.summary.callsLoggedToday).toBe(3);
    expect(body.queue.actionable[0].lead.phoneMasked).toBe("+91 XXXXX 0101");
    expect(body.queue.actionable[0].lead.nextFollowUpAt).toMatch(/Z$/);

    mockAdminClient.from.mockImplementationOnce(() => {
      throw new Error("Sensitive Postgres connection string leak");
    });
    const errRes = await getWorkspace(
      new Request("http://localhost:3000/api/workspace", {
        headers: { cookie: authCookieHeader() },
      }),
    );
    expect(errRes.status).toBe(500);
    const errText = await errRes.text();
    expect(errText).not.toContain("Sensitive Postgres");
  });

  it("rejects invalid lead UUIDs with 400 and missing leads with 404 on GET /api/leads/[id]", async () => {
    const cookie = authCookieHeader();
    const badRes = await getLeadById(
      new Request("http://localhost:3000/api/leads/not-a-uuid", {
        headers: { cookie },
      }),
      { params: Promise.resolve({ id: "not-a-uuid" }) },
    );
    expect(badRes.status).toBe(400);

    mockAdminClient.from.mockImplementation((table: string) => {
      if (table === "leads") {
        return {
          select: () => ({
            order: () => ({
              order: async () => ({ data: [], error: null }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            order: () => ({
              order: async () => ({ data: [], error: null }),
            }),
          }),
        }),
      };
    });

    const missingRes = await getLeadById(
      new Request(`http://localhost:3000/api/leads/${VALID_LEAD_ID}`, {
        headers: { cookie },
      }),
      { params: Promise.resolve({ id: VALID_LEAD_ID }) },
    );
    expect(missingRes.status).toBe(404);
  });
});

describe("Call logging API & atomic RPC contract (mocked Supabase RPC)", () => {
  it("validates UUID, outcome, notes, and required callback timestamp before calling RPC", async () => {
    const cookie = authCookieHeader();

    const invalidOutcome = await postLeadCall(
      new Request(`http://localhost:3000/api/leads/${VALID_LEAD_ID}/calls`, {
        method: "POST",
        headers: { cookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          clientRequestId: VALID_REQUEST_ID,
          outcome: "voicemail",
          notes: "Left msg",
        }),
      }),
      { params: Promise.resolve({ id: VALID_LEAD_ID }) },
    );
    expect(invalidOutcome.status).toBe(400);
    expect(mockAdminClient.rpc).not.toHaveBeenCalled();

    const missingNotes = await postLeadCall(
      new Request(`http://localhost:3000/api/leads/${VALID_LEAD_ID}/calls`, {
        method: "POST",
        headers: { cookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          clientRequestId: VALID_REQUEST_ID,
          outcome: "answered",
          notes: "   ",
        }),
      }),
      { params: Promise.resolve({ id: VALID_LEAD_ID }) },
    );
    expect(missingNotes.status).toBe(400);
    expect(mockAdminClient.rpc).not.toHaveBeenCalled();

    const missingCallback = await postLeadCall(
      new Request(`http://localhost:3000/api/leads/${VALID_LEAD_ID}/calls`, {
        method: "POST",
        headers: { cookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          clientRequestId: VALID_REQUEST_ID,
          outcome: "call_back",
          notes: "Ask to call back tomorrow",
          followUpAtIst: null,
        }),
      }),
      { params: Promise.resolve({ id: VALID_LEAD_ID }) },
    );
    expect(missingCallback.status).toBe(400);
    expect(mockAdminClient.rpc).not.toHaveBeenCalled();
  });

  it("calls log_call_and_update_lead with exact 6 params (no p_occurred_at) and converts IST to UTC", async () => {
    mockAdminClient.rpc.mockResolvedValueOnce({
      data: {
        idempotent_replay: false,
        call_log: buildRawCall({
          outcome: "call_back",
          requested_follow_up_at: "2027-01-15T05:30:00+00:00",
        }),
        lead: buildRawLead({
          next_follow_up_at: "2027-01-15T05:30:00+00:00",
        }),
      },
      error: null,
    });

    const res = await postLeadCall(
      new Request(`http://localhost:3000/api/leads/${VALID_LEAD_ID}/calls`, {
        method: "POST",
        headers: {
          cookie: authCookieHeader(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          clientRequestId: VALID_REQUEST_ID,
          outcome: "call_back",
          notes: "Call back at 11 AM IST",
          followUpAtIst: "2027-01-15T11:00",
          reopenConfirmed: false,
        }),
      }),
      { params: Promise.resolve({ id: VALID_LEAD_ID }) },
    );

    expect(res.status).toBe(201);
    expect(mockAdminClient.rpc).toHaveBeenCalledWith(
      "log_call_and_update_lead",
      {
        p_lead_id: VALID_LEAD_ID,
        p_client_request_id: VALID_REQUEST_ID,
        p_outcome: "call_back",
        p_notes: "Call back at 11 AM IST",
        p_requested_follow_up_at: "2027-01-15T05:30:00.000Z",
        p_reopen_confirmed: false,
      },
    );
    const rpcArgs = mockAdminClient.rpc.mock.calls[0]![1];
    expect(rpcArgs).not.toHaveProperty("p_occurred_at");
  });

  it("returns 200 on idempotent replay, 409 on conflict/opt-out/mismatch, and safe 500 on DB error", async () => {
    const cookie = authCookieHeader();

    mockAdminClient.rpc.mockResolvedValueOnce({
      data: {
        idempotent_replay: true,
        call_log: buildRawCall({ outcome: "no_answer", notes: "" }),
        lead: buildRawLead({ status: "attempted", next_follow_up_at: null }),
      },
      error: null,
    });
    const replayRes = await postLeadCall(
      new Request(`http://localhost:3000/api/leads/${VALID_LEAD_ID}/calls`, {
        method: "POST",
        headers: { cookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          clientRequestId: VALID_REQUEST_ID,
          outcome: "no_answer",
          notes: "",
        }),
      }),
      { params: Promise.resolve({ id: VALID_LEAD_ID }) },
    );
    expect(replayRes.status).toBe(200);
    expect((await replayRes.json()).idempotentReplay).toBe(true);

    mockAdminClient.rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "P0001",
        message: "LEAD_OPTED_OUT: cannot log a call for an opted-out lead.",
      },
    });
    expect(
      (
        await postLeadCall(
          new Request(
            `http://localhost:3000/api/leads/${VALID_LEAD_ID}/calls`,
            {
              method: "POST",
              headers: { cookie, "Content-Type": "application/json" },
              body: JSON.stringify({
                clientRequestId: VALID_REQUEST_ID,
                outcome: "no_answer",
                notes: "",
              }),
            },
          ),
          { params: Promise.resolve({ id: VALID_LEAD_ID }) },
        )
      ).status,
    ).toBe(409);

    mockAdminClient.rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "22023",
        message:
          "IDEMPOTENCY_KEY_MISMATCH: client_request_id was already used with a different call payload.",
      },
    });
    expect(
      (
        await postLeadCall(
          new Request(
            `http://localhost:3000/api/leads/${VALID_LEAD_ID}/calls`,
            {
              method: "POST",
              headers: { cookie, "Content-Type": "application/json" },
              body: JSON.stringify({
                clientRequestId: VALID_REQUEST_ID,
                outcome: "no_answer",
                notes: "",
              }),
            },
          ),
          { params: Promise.resolve({ id: VALID_LEAD_ID }) },
        )
      ).status,
    ).toBe(409);

    mockAdminClient.rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: "08006",
        message: "connection failure secret host internal",
      },
    });
    const dbErrRes = await postLeadCall(
      new Request(`http://localhost:3000/api/leads/${VALID_LEAD_ID}/calls`, {
        method: "POST",
        headers: { cookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          clientRequestId: VALID_REQUEST_ID,
          outcome: "no_answer",
          notes: "",
        }),
      }),
      { params: Promise.resolve({ id: VALID_LEAD_ID }) },
    );
    expect(dbErrRes.status).toBe(500);
    expect(await dbErrRes.text()).not.toContain("secret host internal");
  });
});

describe("Same-origin CSRF & Content-Type mutation protections", () => {
  it("accepts matching local HTTP and HTTPS origins, charset JSON, and headerless CLI requests", async () => {
    const loginLocal = await postLogin(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Origin: "http://localhost:3000",
          "Sec-Fetch-Site": "same-origin",
        },
        body: JSON.stringify({ pin: mockAuthEnv.APP_PIN }),
      }),
    );
    expect(loginLocal.status).toBe(200);

    const logoutHttps = postLogout(
      new Request("https://calldesk.example.com/api/auth/logout", {
        method: "POST",
        headers: {
          Origin: "https://calldesk.example.com",
          "Sec-Fetch-Site": "same-origin",
        },
      }),
    );
    expect(logoutHttps.status).toBe(200);

    // Non-browser request without Origin or Sec-Fetch-Site remains permitted on logout (no JSON body required)
    const logoutNoOrigin = postLogout(
      new Request("https://calldesk.example.com/api/auth/logout", {
        method: "POST",
      }),
    );
    expect(logoutNoOrigin.status).toBe(200);
  });

  it("rejects cross-origin, same-site, null, empty, HTTP-downgrade, and cross-site fetch metadata with 403", async () => {
    const cookie = authCookieHeader();

    const rejectedOrigins: Array<Record<string, string>> = [
      { Origin: "https://evil.example.com" },
      { Origin: "https://sub.localhost:3000" },
      { Origin: "null" },
      { Origin: "" },
      { Origin: "http://calldesk.example.com" },
      { "Sec-Fetch-Site": "cross-site" },
      { "Sec-Fetch-Site": "same-site" },
    ];

    for (const headers of rejectedOrigins) {
      const loginRes = await postLogin(
        new Request("https://calldesk.example.com/api/auth/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...headers,
          },
          body: JSON.stringify({ pin: mockAuthEnv.APP_PIN }),
        }),
      );
      expect(loginRes.status, JSON.stringify(headers)).toBe(403);

      const logoutRes = postLogout(
        new Request("https://calldesk.example.com/api/auth/logout", {
          method: "POST",
          headers,
        }),
      );
      expect(logoutRes.status, JSON.stringify(headers)).toBe(403);

      const patchRes = await patchLeadById(
        new Request(`https://calldesk.example.com/api/leads/${VALID_LEAD_ID}`, {
          method: "PATCH",
          headers: {
            cookie,
            "Content-Type": "application/json",
            ...headers,
          },
          body: JSON.stringify({ isOptedOut: true }),
        }),
        { params: Promise.resolve({ id: VALID_LEAD_ID }) },
      );
      expect(patchRes.status, JSON.stringify(headers)).toBe(403);

      const callRes = await postLeadCall(
        new Request(
          `https://calldesk.example.com/api/leads/${VALID_LEAD_ID}/calls`,
          {
            method: "POST",
            headers: {
              cookie,
              "Content-Type": "application/json",
              ...headers,
            },
            body: JSON.stringify({}),
          },
        ),
        { params: Promise.resolve({ id: VALID_LEAD_ID }) },
      );
      expect(callRes.status, JSON.stringify(headers)).toBe(403);
    }

    expect(mockAdminClient.rpc).not.toHaveBeenCalled();
  });

  it("rejects non-JSON Content-Type with 415 on JSON mutation endpoints without breaking logout", async () => {
    const cookie = authCookieHeader();

    for (const contentType of [
      "text/plain",
      "application/x-www-form-urlencoded",
      "",
    ]) {
      const headers: Record<string, string> = contentType
        ? { "Content-Type": contentType }
        : {};

      const loginRes = await postLogin(
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers,
          body: JSON.stringify({ pin: mockAuthEnv.APP_PIN }),
        }),
      );
      expect(loginRes.status, `login:${contentType}`).toBe(415);

      const patchRes = await patchLeadById(
        new Request(`http://localhost:3000/api/leads/${VALID_LEAD_ID}`, {
          method: "PATCH",
          headers: { cookie, ...headers },
          body: JSON.stringify({ isOptedOut: true }),
        }),
        { params: Promise.resolve({ id: VALID_LEAD_ID }) },
      );
      expect(patchRes.status, `patch:${contentType}`).toBe(415);

      const callRes = await postLeadCall(
        new Request(`http://localhost:3000/api/leads/${VALID_LEAD_ID}/calls`, {
          method: "POST",
          headers: { cookie, ...headers },
          body: JSON.stringify({
            clientRequestId: VALID_REQUEST_ID,
            outcome: "no_answer",
            notes: "",
          }),
        }),
        { params: Promise.resolve({ id: VALID_LEAD_ID }) },
      );
      expect(callRes.status, `call:${contentType}`).toBe(415);
    }

    expect(mockAdminClient.rpc).not.toHaveBeenCalled();
  });
});
