import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  buildSeedDataset,
  runSeed,
  summarizeSeedDataset,
  type SeedStoreAdapter,
} from "@/lib/db/seed-data";
import { getSupabaseEnv } from "@/lib/env";
import { isValidMaskedPhone } from "@/lib/domain/phone";

/**
 * NOTE: All tests in this file are STATIC SQL CONTRACT and IN-MEMORY MOCKED tests.
 * They do NOT connect to a live Supabase PostgreSQL instance.
 */

const ROOT_DIR = path.resolve(process.cwd());
const MIGRATION_SQL = readFileSync(
  path.join(ROOT_DIR, "supabase", "migrations", "0001_init.sql"),
  "utf8",
);
// Strip single-line SQL comments so assertions verify executable SQL only.
const EXECUTABLE_SQL = MIGRATION_SQL.replace(/--.*$/gm, "");

const FIXED_NOW = new Date("2026-12-21T05:30:00.000Z");

describe("SQL migration contract (0001_init.sql — static review, not live Postgres)", () => {
  it("defines all four required tables with no destructive statements", () => {
    expect(EXECUTABLE_SQL).toContain("CREATE TABLE public.leads");
    expect(EXECUTABLE_SQL).toContain("CREATE TABLE public.call_logs");
    expect(EXECUTABLE_SQL).toContain("CREATE TABLE public.ai_suggestions");
    expect(EXECUTABLE_SQL).toContain("CREATE TABLE public.auth_attempts");

    expect(EXECUTABLE_SQL).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(EXECUTABLE_SQL).not.toMatch(/\bDROP\s+SCHEMA\b/i);
    expect(EXECUTABLE_SQL).not.toMatch(/\bTRUNCATE\b/i);
  });

  it("uses approved masked_phone and ai_follow_up_evidence columns and stores no full phones", () => {
    expect(EXECUTABLE_SQL).toContain("masked_phone");
    expect(EXECUTABLE_SQL).toContain("ai_follow_up_evidence");
    expect(EXECUTABLE_SQL).toContain("client_request_id");
    expect(EXECUTABLE_SQL).toContain("seed_key");
    expect(EXECUTABLE_SQL).toContain("key_hash");
    expect(EXECUTABLE_SQL).not.toContain("phone_e164");
  });

  it("enforces required integrity constraints, composite FK, and immutability triggers", () => {
    const requiredConstraints = [
      "leads_masked_phone_check",
      "leads_requested_amount_check",
      "leads_callback_scheduled_requires_time",
      "leads_not_interested_clean",
      "leads_opt_out_clean",
      "call_logs_client_request_id_unique",
      "call_logs_id_lead_unique",
      "call_logs_notes_length_check",
      "call_logs_notes_required_except_no_answer",
      "call_logs_callback_requires_future_time",
      "call_logs_not_interested_no_followup",
      "call_logs_optional_followup_must_be_future",
      "ai_suggestions_call_lead_fk",
      "ai_suggestions_unique_attempt",
      "ai_suggestions_prompt_version_check",
      "ai_suggestions_run_state",
      "ai_suggestions_timestamp_requires_evidence",
      "ai_suggestions_follow_up_grounding",
      "ai_suggestions_review_state",
      "auth_attempts_key_hash_sha256",
      "trg_leads_set_updated_at",
      "trg_ai_suggestions_immutable_original",
    ];
    for (const name of requiredConstraints) {
      expect(EXECUTABLE_SQL).toContain(name);
    }
    expect(EXECUTABLE_SQL).toContain("AND opt_out_reason IS NULL");
  });

  it("removes pgcrypto dependency and uses pg_catalog.gen_random_uuid() and pg_catalog.now()", () => {
    expect(EXECUTABLE_SQL).not.toMatch(/pgcrypto/i);
    expect(EXECUTABLE_SQL).not.toMatch(/CREATE\s+EXTENSION/i);
    expect(EXECUTABLE_SQL).toContain("DEFAULT pg_catalog.gen_random_uuid()");
    expect(EXECUTABLE_SQL).toContain("DEFAULT pg_catalog.now()");
    expect(EXECUTABLE_SQL).toContain("pg_catalog.char_length(");
    expect(EXECUTABLE_SQL).toContain("pg_catalog.btrim(");
  });

  it("enforces strict AI review-state and follow-up grounding constraints", () => {
    expect(EXECUTABLE_SQL).toContain("review_status = 'pending'");
    expect(EXECUTABLE_SQL).toContain("review_status = 'dismissed'");
    expect(EXECUTABLE_SQL).toContain("review_status = 'accepted'");
    expect(EXECUTABLE_SQL).toContain("review_status = 'edited'");
    expect(EXECUTABLE_SQL).toContain("AND status = 'succeeded'");
    expect(EXECUTABLE_SQL).toContain("AND was_edited = FALSE");
    expect(EXECUTABLE_SQL).toContain("AND was_edited = TRUE");
    expect(EXECUTABLE_SQL).toContain("AND reviewed_follow_up_at IS NULL");
    expect(EXECUTABLE_SQL).toMatch(
      /status = 'succeeded'[\s\S]*?AND error_code IS NULL[\s\S]*?AND error_message IS NULL/,
    );
    expect(EXECUTABLE_SQL).toContain("AND follow_up_dropped_ungrounded = FALSE");
    expect(EXECUTABLE_SQL).toContain("AND follow_up_needs_manual_time = FALSE");
    expect(EXECUTABLE_SQL).toMatch(
      /follow_up_needs_manual_time = FALSE[\s\S]+ai_suggested_follow_up_at IS NULL[\s\S]+ai_follow_up_evidence IS NOT NULL/,
    );
    expect(EXECUTABLE_SQL).toMatch(
      /follow_up_dropped_ungrounded = FALSE[\s\S]+ai_suggested_follow_up_at IS NULL[\s\S]+ai_follow_up_evidence IS NULL/,
    );
  });

  it("enables RLS on all tables with zero permissive anon/authenticated policies and explicit service_role grants", () => {
    for (const table of ["leads", "call_logs", "ai_suggestions", "auth_attempts"]) {
      expect(EXECUTABLE_SQL).toContain(
        `ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`,
      );
      expect(EXECUTABLE_SQL).toContain(
        `REVOKE ALL ON TABLE public.${table} FROM PUBLIC, anon, authenticated;`,
      );
    }
    expect(EXECUTABLE_SQL).not.toMatch(/\bCREATE\s+POLICY\b/i);
    expect(EXECUTABLE_SQL).toContain("GRANT USAGE ON SCHEMA public TO service_role;");
    expect(EXECUTABLE_SQL).toContain(
      "GRANT SELECT, INSERT, UPDATE ON TABLE public.leads TO service_role;",
    );
    expect(EXECUTABLE_SQL).toContain(
      "GRANT SELECT, INSERT ON TABLE public.call_logs TO service_role;",
    );
    expect(EXECUTABLE_SQL).toContain(
      "GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_suggestions TO service_role;",
    );
    expect(EXECUTABLE_SQL).toContain(
      "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.auth_attempts TO service_role;",
    );
  });

  it("defines hardened SECURITY INVOKER log_call_and_update_lead RPC with empty search_path and explicit unique_violation check", () => {
    expect(EXECUTABLE_SQL).not.toMatch(/SECURITY\s+DEFINER/i);
    expect(EXECUTABLE_SQL).not.toMatch(/search_path\s*=\s*public/i);

    const searchPathMatches = EXECUTABLE_SQL.match(/SET search_path = ''/g) ?? [];
    expect(searchPathMatches.length).toBe(3);

    const securityInvokerMatches =
      EXECUTABLE_SQL.match(/SECURITY INVOKER/g) ?? [];
    expect(securityInvokerMatches.length).toBe(3);

    const requiredSnippets = [
      "CREATE OR REPLACE FUNCTION public.log_call_and_update_lead(",
      "v_occurred_at      TIMESTAMPTZ;",
      "v_occurred_at := pg_catalog.clock_timestamp();",
      "pg_catalog.jsonb_build_object(",
      "pg_catalog.to_jsonb(",
      "FOR UPDATE;",
      "idempotent_replay",
      "IDEMPOTENCY_KEY_MISMATCH",
      "LEAD_NOT_FOUND",
      "LEAD_OPTED_OUT",
      "LEAD_NOT_INTERESTED_REOPEN_REQUIRED",
      "FOLLOW_UP_REQUIRED",
      "FOLLOW_UP_NOT_IN_FUTURE",
      "FOLLOW_UP_NOT_ALLOWED",
      "INVALID_NOTES",
      "GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;",
      "IF v_constraint_name <> 'call_logs_client_request_id_unique' THEN",
      "v_occurred_at >= v_lead.last_contacted_at",
      "GRANT EXECUTE ON FUNCTION public.log_call_and_update_lead(",
    ];
    for (const snippet of requiredSnippets) {
      expect(EXECUTABLE_SQL).toContain(snippet);
    }

    // Both initial replay check and unique_violation handler must compare all 4 payload fields.
    const payloadMismatchChecks =
      EXECUTABLE_SQL.match(
        /v_existing_call\.lead_id IS DISTINCT FROM p_lead_id\s+OR v_existing_call\.outcome IS DISTINCT FROM p_outcome\s+OR v_existing_call\.notes IS DISTINCT FROM v_notes\s+OR v_existing_call\.requested_follow_up_at IS DISTINCT FROM p_requested_follow_up_at/g,
      ) ?? [];
    expect(payloadMismatchChecks.length).toBe(2);

    // Confirm post-lock clock_timestamp() ordering: FOR UPDATE -> clock_timestamp() -> future check.
    const rpcBody = EXECUTABLE_SQL.slice(
      EXECUTABLE_SQL.indexOf("CREATE OR REPLACE FUNCTION public.log_call_and_update_lead("),
    );
    const lockIdx = rpcBody.indexOf("FOR UPDATE;");
    const clockIdx = rpcBody.indexOf("v_occurred_at := pg_catalog.clock_timestamp();");
    const futureCheckIdx = rpcBody.indexOf("p_requested_follow_up_at <= v_occurred_at");
    const insertOccurredIdx = rpcBody.indexOf("INSERT INTO public.call_logs");
    expect(lockIdx).toBeGreaterThan(-1);
    expect(clockIdx).toBeGreaterThan(lockIdx);
    expect(futureCheckIdx).toBeGreaterThan(clockIdx);
    expect(insertOccurredIdx).toBeGreaterThan(futureCheckIdx);

    // Server sets occurred_at internally rather than accepting a caller-supplied timestamp.
    expect(EXECUTABLE_SQL).not.toContain("p_occurred_at");
    expect(EXECUTABLE_SQL).not.toContain("v_occurred_at      TIMESTAMPTZ := pg_catalog.now();");
    expect(EXECUTABLE_SQL).toMatch(
      /REVOKE ALL ON FUNCTION public\.log_call_and_update_lead\([\s\S]*?BOOLEAN[\s\S]*?\) FROM PUBLIC, anon, authenticated;/,
    );
    expect(EXECUTABLE_SQL).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.log_call_and_update_lead\(\s*UUID, UUID, public\.call_outcome, TEXT, TIMESTAMPTZ, BOOLEAN\s*\) TO service_role;/,
    );
  });
});

describe("seed dataset distribution and constraint compliance", () => {
  it("produces exactly 35 leads matching the approved distribution and synthetic phone rules", () => {
    const dataset = buildSeedDataset(FIXED_NOW);
    const summary = summarizeSeedDataset(dataset);

    expect(summary).toEqual({
      totalLeads: 35,
      overdueCallbacks: 5,
      upcomingCallbacks: 8,
      interestedWithoutCallback: 5,
      newLeads: 7,
      otherActiveLeads: 4,
      notInterestedLeads: 4,
      optedOutLeads: 2,
      callLogs: 21,
      aiSuggestions: 3,
    });

    const uniqueKeys = new Set(dataset.leads.map((l) => l.seed_key));
    expect(uniqueKeys.size).toBe(35);

    for (const lead of dataset.leads) {
      expect(isValidMaskedPhone(lead.masked_phone)).toBe(true);
      expect(Number.isInteger(lead.requested_amount_inr)).toBe(true);
      expect(lead.requested_amount_inr).toBeGreaterThan(0);
      if (lead.status === "callback_scheduled") {
        expect(lead.next_follow_up_at).not.toBeNull();
      }
      if (lead.status === "not_interested") {
        expect(lead.next_follow_up_at).toBeNull();
        expect(lead.interest_level).toBeNull();
      }
      if (lead.is_opted_out) {
        expect(lead.opted_out_at).not.toBeNull();
        expect(lead.next_follow_up_at).toBeNull();
      } else {
        expect(lead.opted_out_at).toBeNull();
      }
    }
  });

  it("includes all 4 call outcomes, unique client_request_ids, and future follow-up rules", () => {
    const dataset = buildSeedDataset(FIXED_NOW);
    const outcomes = new Set(dataset.callLogs.map((c) => c.outcome));
    expect(outcomes).toEqual(
      new Set(["answered", "no_answer", "call_back", "not_interested"]),
    );

    const requestIds = new Set(dataset.callLogs.map((c) => c.client_request_id));
    expect(requestIds.size).toBe(dataset.callLogs.length);

    const priyaCalls = dataset.callLogs.filter(
      (c) => c.lead_seed_key === "calldesk-lead-01",
    );
    expect(priyaCalls.length).toBeGreaterThanOrEqual(2);

    for (const call of dataset.callLogs) {
      if (call.outcome !== "no_answer") {
        expect(call.notes.trim().length).toBeGreaterThan(0);
      }
      if (call.outcome === "call_back") {
        expect(call.requested_follow_up_at).not.toBeNull();
        expect(Date.parse(call.requested_follow_up_at!)).toBeGreaterThan(
          Date.parse(call.occurred_at),
        );
      }
      if (call.outcome === "not_interested") {
        expect(call.requested_follow_up_at).toBeNull();
      }
    }

    const withEvidence = dataset.aiSuggestions.find(
      (s) => s.ai_follow_up_evidence !== null,
    );
    expect(withEvidence?.ai_follow_up_evidence).toContain("follow-up");
  });
});

function createInMemorySeedStore() {
  const leads = new Map<string, { id: string; seed_key: string; status: string; notesTag?: string }>();
  const calls = new Map<string, { id: string; lead_id: string; client_request_id: string; notes: string }>();
  const suggestions = new Map<string, { call_log_id: string; attempt_number: number }>();
  let seq = 1;

  const adapter: SeedStoreAdapter = {
    async upsertLeadsIgnoreDuplicates(rows) {
      for (const row of rows) {
        if (!leads.has(row.seed_key)) {
          leads.set(row.seed_key, {
            id: `lead-uuid-${seq++}`,
            seed_key: row.seed_key,
            status: row.status,
          });
        }
      }
      return { error: null };
    },
    async fetchLeadIdsBySeedKeys(seedKeys) {
      return {
        data: seedKeys
          .map((key) => leads.get(key))
          .filter((v): v is NonNullable<typeof v> => v !== undefined)
          .map(({ id, seed_key }) => ({ id, seed_key })),
        error: null,
      };
    },
    async upsertCallLogsIgnoreDuplicates(rows) {
      for (const row of rows) {
        if (!calls.has(row.client_request_id)) {
          calls.set(row.client_request_id, {
            id: `call-uuid-${seq++}`,
            lead_id: row.lead_id,
            client_request_id: row.client_request_id,
            notes: row.notes,
          });
        }
      }
      return { error: null };
    },
    async fetchCallLogRefsByRequestIds(requestIds) {
      return {
        data: requestIds
          .map((id) => calls.get(id))
          .filter((v): v is NonNullable<typeof v> => v !== undefined)
          .map(({ id, lead_id, client_request_id }) => ({
            id,
            lead_id,
            client_request_id,
          })),
        error: null,
      };
    },
    async upsertAiSuggestionsIgnoreDuplicates(rows) {
      for (const row of rows) {
        const key = `${row.call_log_id}:${row.attempt_number}`;
        if (!suggestions.has(key)) {
          suggestions.set(key, {
            call_log_id: row.call_log_id,
            attempt_number: row.attempt_number,
          });
        }
      }
      return { error: null };
    },
  };

  return { adapter, leads, calls, suggestions };
}

describe("runSeed idempotency and non-overwrite behavior (mocked store)", () => {
  it("seeds 35 leads once, produces zero duplicates on re-seed, and never overwrites user edits", async () => {
    const store = createInMemorySeedStore();
    const dataset = buildSeedDataset(FIXED_NOW);

    const first = await runSeed(store.adapter, dataset);
    expect(first).toEqual({
      leadsAttempted: 35,
      leadsResolved: 35,
      callLogsAttempted: 21,
      callLogsResolved: 21,
      aiSuggestionsAttempted: 3,
    });
    expect(store.leads.size).toBe(35);
    expect(store.calls.size).toBe(21);
    expect(store.suggestions.size).toBe(3);

    // Simulate a user modifying a seeded lead and logging a new call.
    const priya = store.leads.get("calldesk-lead-01")!;
    priya.status = "contacted";
    priya.notesTag = "user-edited";
    store.calls.set("user-created-req-id", {
      id: "user-call-uuid-999",
      lead_id: priya.id,
      client_request_id: "user-created-req-id",
      notes: "Caller-entered real note",
    });

    // Re-seed with a newer timestamp.
    const second = await runSeed(
      store.adapter,
      buildSeedDataset(new Date(FIXED_NOW.getTime() + 3_600_000)),
    );
    expect(second.leadsResolved).toBe(35);
    expect(store.leads.size).toBe(35);
    expect(store.calls.size).toBe(22); // 21 seeded + 1 user-created preserved
    expect(store.suggestions.size).toBe(3);
    expect(store.leads.get("calldesk-lead-01")?.status).toBe("contacted");
    expect(store.leads.get("calldesk-lead-01")?.notesTag).toBe("user-edited");
  });

  it("throws clearly when the store returns an error", async () => {
    const store = createInMemorySeedStore();
    const failingAdapter: SeedStoreAdapter = {
      ...store.adapter,
      async upsertLeadsIgnoreDuplicates() {
        return { error: { message: "permission denied" } };
      },
    };
    await expect(
      runSeed(failingAdapter, buildSeedDataset(FIXED_NOW)),
    ).rejects.toThrow(/Failed to seed leads: permission denied/);
  });
});

describe("log_call_and_update_lead idempotency contract (MOCKED in-memory simulation, not live Postgres)", () => {
  interface SimCallLog {
    id: string;
    lead_id: string;
    client_request_id: string;
    outcome: "answered" | "no_answer" | "call_back" | "not_interested";
    notes: string;
    requested_follow_up_at: string | null;
    occurred_at: string;
  }

  interface SimLead {
    id: string;
    status: string;
    call_attempt_count: number;
    next_follow_up_at: string | null;
    last_contacted_at: string | null;
    last_call_outcome: string | null;
  }

  interface RpcRequest {
    lead_id: string;
    client_request_id: string;
    outcome: SimCallLog["outcome"];
    notes: string | null;
    requested_follow_up_at: string | null;
  }

  function createRpcSimulator(clockTick: () => string) {
    const leads = new Map<string, SimLead>([
      [
        "lead-a",
        {
          id: "lead-a",
          status: "new",
          call_attempt_count: 0,
          next_follow_up_at: null,
          last_contacted_at: null,
          last_call_outcome: null,
        },
      ],
      [
        "lead-b",
        {
          id: "lead-b",
          status: "new",
          call_attempt_count: 0,
          next_follow_up_at: null,
          last_contacted_at: null,
          last_call_outcome: null,
        },
      ],
    ]);
    const callsByReqId = new Map<string, SimCallLog>();
    let seq = 1;

    function assertPayloadMatches(
      existing: SimCallLog,
      req: RpcRequest,
      normalizedNotes: string,
    ): void {
      if (
        existing.lead_id !== req.lead_id ||
        existing.outcome !== req.outcome ||
        existing.notes !== normalizedNotes ||
        existing.requested_follow_up_at !== req.requested_follow_up_at
      ) {
        throw new Error("IDEMPOTENCY_KEY_MISMATCH");
      }
    }

    async function logCall(
      req: RpcRequest,
      options?: { simulateConcurrentRace?: boolean },
    ): Promise<{ idempotent_replay: boolean; call_log: SimCallLog; lead: SimLead }> {
      const normalizedNotes = req.notes ?? "";

      // 1. Initial idempotency replay check (mirrors SQL before FOR UPDATE)
      if (!options?.simulateConcurrentRace) {
        const existing = callsByReqId.get(req.client_request_id);
        if (existing) {
          assertPayloadMatches(existing, req, normalizedNotes);
          return {
            idempotent_replay: true,
            call_log: existing,
            lead: { ...leads.get(req.lead_id)! },
          };
        }
      }

      // 2. Yield to simulate two concurrent requests passing initial check together
      await Promise.resolve();

      const lead = leads.get(req.lead_id);
      if (!lead) {
        throw new Error("LEAD_NOT_FOUND");
      }

      const occurredAt = clockTick();
      if (
        req.requested_follow_up_at !== null &&
        Date.parse(req.requested_follow_up_at) <= Date.parse(occurredAt)
      ) {
        throw new Error("FOLLOW_UP_NOT_IN_FUTURE");
      }

      // 3. Unique-violation concurrency handler (mirrors call_logs_client_request_id_unique)
      const racingExisting = callsByReqId.get(req.client_request_id);
      if (racingExisting) {
        assertPayloadMatches(racingExisting, req, normalizedNotes);
        return {
          idempotent_replay: true,
          call_log: racingExisting,
          lead: { ...lead },
        };
      }

      const inserted: SimCallLog = {
        id: `call-${seq++}`,
        lead_id: req.lead_id,
        client_request_id: req.client_request_id,
        outcome: req.outcome,
        notes: normalizedNotes,
        requested_follow_up_at: req.requested_follow_up_at,
        occurred_at: occurredAt,
      };
      callsByReqId.set(req.client_request_id, inserted);

      lead.status =
        req.outcome === "call_back" || req.requested_follow_up_at !== null
          ? "callback_scheduled"
          : req.outcome === "answered"
            ? "contacted"
            : "attempted";
      lead.next_follow_up_at = req.requested_follow_up_at;
      lead.last_contacted_at = occurredAt;
      lead.last_call_outcome = req.outcome;
      lead.call_attempt_count += 1;

      return {
        idempotent_replay: false,
        call_log: inserted,
        lead: { ...lead },
      };
    }

    return { logCall, leads, callsByReqId };
  }

  const baseReq: RpcRequest = {
    lead_id: "lead-a",
    client_request_id: "req-1111",
    outcome: "call_back",
    notes: "Call back tomorrow at 4 PM IST",
    requested_follow_up_at: "2026-12-22T10:30:00.000Z",
  };

  it("replays same key + same payload without duplicating or incrementing call_attempt_count", async () => {
    const sim = createRpcSimulator(() => "2026-12-21T18:00:00.000Z");
    const first = await sim.logCall(baseReq);
    const replay = await sim.logCall(baseReq);

    expect(first.idempotent_replay).toBe(false);
    expect(replay.idempotent_replay).toBe(true);
    expect(replay.call_log.id).toBe(first.call_log.id);
    expect(replay.lead.call_attempt_count).toBe(1);
    expect(sim.callsByReqId.size).toBe(1);
  });

  it("rejects same key with different lead, outcome, notes, or follow-up time", async () => {
    const sim = createRpcSimulator(() => "2026-12-21T18:00:00.000Z");
    await sim.logCall(baseReq);

    await expect(
      sim.logCall({ ...baseReq, lead_id: "lead-b" }),
    ).rejects.toThrow("IDEMPOTENCY_KEY_MISMATCH");

    await expect(
      sim.logCall({ ...baseReq, outcome: "answered" }),
    ).rejects.toThrow("IDEMPOTENCY_KEY_MISMATCH");

    await expect(
      sim.logCall({ ...baseReq, notes: "Different call note" }),
    ).rejects.toThrow("IDEMPOTENCY_KEY_MISMATCH");

    await expect(
      sim.logCall({ ...baseReq, notes: null }),
    ).rejects.toThrow("IDEMPOTENCY_KEY_MISMATCH");

    await expect(
      sim.logCall({
        ...baseReq,
        requested_follow_up_at: "2026-12-23T10:30:00.000Z",
      }),
    ).rejects.toThrow("IDEMPOTENCY_KEY_MISMATCH");

    expect(sim.callsByReqId.size).toBe(1);
    expect(sim.leads.get("lead-a")?.call_attempt_count).toBe(1);
  });

  it("handles concurrent duplicate requests cleanly with exactly one inserted call", async () => {
    const sim = createRpcSimulator(() => "2026-12-21T18:00:00.000Z");
    const [r1, r2] = await Promise.all([
      sim.logCall(baseReq, { simulateConcurrentRace: true }),
      sim.logCall(baseReq, { simulateConcurrentRace: true }),
    ]);

    expect([r1.idempotent_replay, r2.idempotent_replay].sort()).toEqual([
      false,
      true,
    ]);
    expect(r1.call_log.id).toBe(r2.call_log.id);
    expect(sim.callsByReqId.size).toBe(1);
    expect(sim.leads.get("lead-a")?.call_attempt_count).toBe(1);
  });
});

describe("Supabase server env validation and client isolation", () => {
  it("accepts valid SUPABASE_URL and SUPABASE_SECRET_KEY", () => {
    const env = getSupabaseEnv({
      NODE_ENV: "test",
      SUPABASE_URL: "https://example-project.supabase.co",
      SUPABASE_SECRET_KEY: "sb_secret_dummy_test_value_not_real",
    });
    expect(env.SUPABASE_URL).toBe("https://example-project.supabase.co");
    expect(env.SUPABASE_SECRET_KEY).toBe("sb_secret_dummy_test_value_not_real");
  });

  it("rejects missing or malformed values without echoing secrets", () => {
    expect(() =>
      getSupabaseEnv({
        NODE_ENV: "test",
        SUPABASE_URL: "not-a-url",
        SUPABASE_SECRET_KEY: "DO_NOT_LEAK_THIS_SECRET",
      }),
    ).toThrowError(/SUPABASE_URL/);

    let thrownMessage = "";
    try {
      getSupabaseEnv({
        NODE_ENV: "test",
        SUPABASE_URL: "ftp://bad-protocol.example.com",
        SUPABASE_SECRET_KEY: "DO_NOT_LEAK_THIS_SECRET",
      });
    } catch (err) {
      thrownMessage = err instanceof Error ? err.message : "";
    }
    expect(thrownMessage).toContain("http or https");
    expect(thrownMessage).not.toContain("DO_NOT_LEAK_THIS_SECRET");

    expect(() =>
      getSupabaseEnv({
        NODE_ENV: "test",
        SUPABASE_URL: "https://example-project.supabase.co",
        SUPABASE_SECRET_KEY: "",
      }),
    ).toThrowError(/SUPABASE_SECRET_KEY/);
  });

  it("never references SUPABASE_SECRET_KEY or admin client inside client components", () => {
    const componentsDir = path.join(ROOT_DIR, "src", "components");
    const stack = [componentsDir];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          stack.push(fullPath);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          const content = readFileSync(fullPath, "utf8");
          expect(content).not.toContain("SUPABASE_SECRET_KEY");
          expect(content).not.toContain("getSupabaseAdminClient");
          expect(content).not.toContain("@/lib/db/supabase");
        }
      }
    }
  });
});
