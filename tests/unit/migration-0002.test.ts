import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildSeedDataset } from "@/lib/db/seed-data";

/**
 * NOTE: STATIC SQL CONTRACT and IN-MEMORY MOCKED RPC tests for proposed
 * migration `supabase/migrations/0002_ai_review_fields.sql`.
 * Does NOT execute SQL against live Supabase PostgreSQL.
 */

const ROOT = path.resolve(process.cwd());
const MIGRATION_0001 = readFileSync(
  path.join(ROOT, "supabase", "migrations", "0001_init.sql"),
  "utf8",
).replace(/--.*$/gm, "");
const MIGRATION_0002 = readFileSync(
  path.join(ROOT, "supabase", "migrations", "0002_ai_review_fields.sql"),
  "utf8",
).replace(/--.*$/gm, "");

describe("Proposed migration 0002 static SQL contract (not live Postgres)", () => {
  it("is additive, non-destructive, atomic, and does not alter public.interest_level enum", () => {
    expect(MIGRATION_0002).toContain("BEGIN;");
    expect(MIGRATION_0002).toContain("COMMIT;");
    expect(MIGRATION_0002).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(MIGRATION_0002).not.toMatch(/\bDROP\s+SCHEMA\b/i);
    expect(MIGRATION_0002).not.toMatch(/\bTRUNCATE\b/i);
    expect(MIGRATION_0002).not.toMatch(/\bUPDATE\s+public\.ai_suggestions\b/i);
    expect(MIGRATION_0002).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(MIGRATION_0002).not.toMatch(/\bALTER\s+TYPE\s+public\.interest_level\b/i);
    expect(MIGRATION_0002).not.toMatch(/\bpgcrypto\b/i);
  });

  it("adds required audit & idempotency columns and locks all new original columns in trigger", () => {
    for (const col of [
      "ai_interest_insufficient",
      "ai_interest_evidence",
      "ai_reasoning",
      "preview_jti",
    ]) {
      expect(MIGRATION_0002).toContain(`ADD COLUMN IF NOT EXISTS ${col}`);
      expect(MIGRATION_0002).toContain(`NEW.${col} IS DISTINCT FROM OLD.${col}`);
    }
    expect(MIGRATION_0002).toContain("ai_suggestions_preview_jti_unique");
    expect(MIGRATION_0002).toContain("ai_suggestions_ai_interest_evidence_length");
    expect(MIGRATION_0002).toContain("ai_suggestions_ai_reasoning_length");
  });

  it("enforces strict insufficient_evidence, accepted, and edited constraints", () => {
    // Insufficient evidence requires BOTH ai_interest_level IS NULL and ai_interest_evidence IS NULL
    expect(MIGRATION_0002).toContain(
      "ai_interest_level IS NULL\n          AND ai_interest_insufficient = TRUE\n          AND ai_interest_evidence IS NULL",
    );

    // Accepted requires exact match on ALL 4 original/reviewed pairs + was_edited = FALSE
    expect(MIGRATION_0002).toContain("reviewed_summary IS NOT DISTINCT FROM ai_summary");
    expect(MIGRATION_0002).toContain(
      "reviewed_interest_level IS NOT DISTINCT FROM ai_interest_level",
    );
    expect(MIGRATION_0002).toContain(
      "reviewed_next_action IS NOT DISTINCT FROM ai_suggested_action",
    );
    expect(MIGRATION_0002).toContain(
      "reviewed_follow_up_at IS NOT DISTINCT FROM ai_suggested_follow_up_at",
    );

    // Edited requires at least one differing pair + was_edited = TRUE
    expect(MIGRATION_0002).toContain("reviewed_summary IS DISTINCT FROM ai_summary");
    expect(MIGRATION_0002).toContain(
      "reviewed_interest_level IS DISTINCT FROM ai_interest_level",
    );
    expect(MIGRATION_0002).toContain(
      "reviewed_next_action IS DISTINCT FROM ai_suggested_action",
    );
    expect(MIGRATION_0002).toContain(
      "reviewed_follow_up_at IS DISTINCT FROM ai_suggested_follow_up_at",
    );
  });

  it("defines save_reviewed_ai_suggestion as SECURITY INVOKER with empty search_path, derived was_edited, and idempotency checks", () => {
    // Must not accept client-supplied p_was_edited boolean
    expect(MIGRATION_0002).not.toContain("p_was_edited");

    // Both trigger and RPC must be SECURITY INVOKER + SET search_path = ''
    expect((MIGRATION_0002.match(/SECURITY INVOKER/g) ?? []).length).toBe(2);
    expect((MIGRATION_0002.match(/SET search_path = ''/g) ?? []).length).toBe(2);

    // Fully qualified built-ins
    expect(MIGRATION_0002).toContain("pg_catalog.max(attempt_number)");
    expect(MIGRATION_0002).toContain("pg_catalog.clock_timestamp()");
    expect(MIGRATION_0002).toContain("pg_catalog.char_length(");
    expect(MIGRATION_0002).toContain("pg_catalog.btrim(");
    expect(MIGRATION_0002).toContain("pg_catalog.jsonb_build_object(");
    expect(MIGRATION_0002).toContain("pg_catalog.to_jsonb(");

    // Locks public.leads (NOT public.call_logs)
    expect(MIGRATION_0002).toContain("FROM public.leads\n  WHERE id = p_lead_id\n  FOR UPDATE;");
    expect(MIGRATION_0002).not.toMatch(/FROM public\.call_logs[\s\S]*?FOR UPDATE/);

    // Handles IDEMPOTENCY_KEY_MISMATCH in both initial lookup and unique_violation handler
    expect((MIGRATION_0002.match(/IDEMPOTENCY_KEY_MISMATCH/g) ?? []).length).toBe(2);
    expect(MIGRATION_0002).toContain(
      "IF v_constraint_name IS DISTINCT FROM 'ai_suggestions_preview_jti_unique' THEN",
    );
    expect(MIGRATION_0002).toContain("'idempotent_replay', TRUE");
    expect(MIGRATION_0002).toContain("'idempotent_replay', FALSE");

    // Least-privilege grants match 0001_init.sql
    expect(MIGRATION_0002).toContain(
      "REVOKE ALL ON FUNCTION public.prevent_ai_original_mutation() FROM PUBLIC, anon, authenticated;",
    );
    expect(MIGRATION_0002).toContain(
      "FROM PUBLIC, anon, authenticated;",
    );
    expect(MIGRATION_0002).toContain("TO service_role;");

    // Cross-check exact 0001_init.sql grants and constraint names
    expect(MIGRATION_0001).toContain("GRANT SELECT, INSERT, UPDATE ON TABLE public.leads TO service_role;");
    expect(MIGRATION_0001).toContain("GRANT SELECT, INSERT ON TABLE public.call_logs TO service_role;");
    expect(MIGRATION_0001).toContain("GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_suggestions TO service_role;");
    expect(MIGRATION_0001).toContain("CONSTRAINT ai_suggestions_run_state");
    expect(MIGRATION_0001).toContain("CONSTRAINT ai_suggestions_review_state");
  });
});

describe("Existing seeded AI suggestions compatibility against revised 0002 constraints", () => {
  it("verifies all 3 seeded rows satisfy the stricter accepted/pending/run_state invariants", () => {
    const dataset = buildSeedDataset(new Date("2026-12-22T01:30:00.000Z"));
    expect(dataset.aiSuggestions).toHaveLength(3);

    for (const row of dataset.aiSuggestions) {
      expect(row.status).toBe("succeeded");
      expect(row.ai_summary).not.toBeNull();
      expect(row.ai_interest_level).not.toBeNull(); // insufficient=false for all 3 seeded rows

      if (row.review_status === "accepted") {
        expect(row.was_edited).toBe(false);
        expect(row.reviewed_summary).toBe(row.ai_summary);
        expect(row.reviewed_interest_level).toBe(row.ai_interest_level);
        expect(row.reviewed_next_action).toBe(row.ai_suggested_action);
        expect(row.reviewed_follow_up_at).toBe(row.ai_suggested_follow_up_at);
        expect(row.reviewed_at).not.toBeNull();
      } else if (row.review_status === "pending") {
        expect(row.was_edited).toBe(false);
        expect(row.reviewed_summary).toBeNull();
        expect(row.reviewed_interest_level).toBeNull();
        expect(row.reviewed_next_action).toBeNull();
        expect(row.reviewed_follow_up_at).toBeNull();
        expect(row.reviewed_at).toBeNull();
      } else {
        throw new Error(`Unexpected seeded review_status: ${row.review_status}`);
      }
    }
  });
});

// In-memory reference simulation mirroring save_reviewed_ai_suggestion semantics
interface MockAiRow {
  lead_id: string;
  call_log_id: string;
  preview_jti: string;
  attempt_number: number;
  ai_summary: string;
  ai_interest_level: "hot" | "warm" | "cold" | null;
  ai_interest_insufficient: boolean;
  ai_interest_evidence: string | null;
  ai_suggested_action: string | null;
  ai_suggested_follow_up_at: string | null;
  review_action_effective: "accepted" | "edited" | "dismissed";
  reviewed_summary: string | null;
  reviewed_interest_level: "hot" | "warm" | "cold" | null;
  reviewed_next_action: string | null;
  reviewed_follow_up_at: string | null;
  was_edited: boolean;
}

function simulateSaveReviewedRpc(
  store: MockAiRow[],
  input: Omit<MockAiRow, "attempt_number" | "review_action_effective" | "was_edited"> & {
    review_action: "accepted" | "edited" | "dismissed";
  },
): { idempotent_replay: boolean; row: MockAiRow } {
  const hasEdits =
    input.review_action !== "dismissed" &&
    (input.reviewed_summary !== input.ai_summary ||
      input.reviewed_interest_level !== input.ai_interest_level ||
      input.reviewed_next_action !== input.ai_suggested_action ||
      input.reviewed_follow_up_at !== input.ai_suggested_follow_up_at);

  const effectiveStatus =
    input.review_action === "dismissed"
      ? "dismissed"
      : hasEdits
        ? "edited"
        : "accepted";
  const wasEdited = hasEdits;

  const existing = store.find((r) => r.preview_jti === input.preview_jti);
  if (existing) {
    const matches =
      existing.lead_id === input.lead_id &&
      existing.call_log_id === input.call_log_id &&
      existing.ai_summary === input.ai_summary &&
      existing.ai_interest_level === input.ai_interest_level &&
      existing.ai_interest_insufficient === input.ai_interest_insufficient &&
      existing.ai_interest_evidence === input.ai_interest_evidence &&
      existing.ai_suggested_action === input.ai_suggested_action &&
      existing.ai_suggested_follow_up_at === input.ai_suggested_follow_up_at &&
      existing.review_action_effective === effectiveStatus &&
      existing.reviewed_summary === input.reviewed_summary &&
      existing.reviewed_interest_level === input.reviewed_interest_level &&
      existing.reviewed_next_action === input.reviewed_next_action &&
      existing.reviewed_follow_up_at === input.reviewed_follow_up_at &&
      existing.was_edited === wasEdited;

    if (!matches) {
      throw new Error("IDEMPOTENCY_KEY_MISMATCH");
    }
    return { idempotent_replay: true, row: existing };
  }

  const nextAttempt =
    store
      .filter((r) => r.call_log_id === input.call_log_id)
      .reduce((max, r) => Math.max(max, r.attempt_number), 0) + 1;

  const inserted: MockAiRow = {
    lead_id: input.lead_id,
    call_log_id: input.call_log_id,
    preview_jti: input.preview_jti,
    attempt_number: nextAttempt,
    ai_summary: input.ai_summary,
    ai_interest_level: input.ai_interest_level,
    ai_interest_insufficient: input.ai_interest_insufficient,
    ai_interest_evidence: input.ai_interest_evidence,
    ai_suggested_action: input.ai_suggested_action,
    ai_suggested_follow_up_at: input.ai_suggested_follow_up_at,
    review_action_effective: effectiveStatus,
    reviewed_summary: input.reviewed_summary,
    reviewed_interest_level: input.reviewed_interest_level,
    reviewed_next_action: input.reviewed_next_action,
    reviewed_follow_up_at: input.reviewed_follow_up_at,
    was_edited: wasEdited,
  };
  store.push(inserted);
  return { idempotent_replay: false, row: inserted };
}

describe("Mocked RPC idempotency & derived was_edited model (not live Postgres)", () => {
  const basePayload = {
    lead_id: "10000000-0000-4000-8000-000000000001",
    call_log_id: "20000000-0000-4000-8000-000000000001",
    preview_jti: "40000000-0000-4000-8000-000000000001",
    ai_summary: "Customer asked for callback later today.",
    ai_interest_level: null,
    ai_interest_insufficient: true,
    ai_interest_evidence: null,
    ai_suggested_action: "Call back later today.",
    ai_suggested_follow_up_at: null,
    review_action: "accepted" as const,
    reviewed_summary: "Customer asked for callback later today.",
    reviewed_interest_level: null,
    reviewed_next_action: "Call back later today.",
    reviewed_follow_up_at: null,
  };

  it("inserts once, replays identically without duplicating, and rejects mismatched payload or lead", () => {
    const store: MockAiRow[] = [];

    const first = simulateSaveReviewedRpc(store, basePayload);
    expect(first.idempotent_replay).toBe(false);
    expect(first.row.review_action_effective).toBe("accepted");
    expect(first.row.was_edited).toBe(false);
    expect(store).toHaveLength(1);

    const replay = simulateSaveReviewedRpc(store, basePayload);
    expect(replay.idempotent_replay).toBe(true);
    expect(replay.row.attempt_number).toBe(1);
    expect(store).toHaveLength(1);

    expect(() =>
      simulateSaveReviewedRpc(store, {
        ...basePayload,
        reviewed_summary: "Edited summary text.",
      }),
    ).toThrow(/IDEMPOTENCY_KEY_MISMATCH/);

    expect(() =>
      simulateSaveReviewedRpc(store, {
        ...basePayload,
        lead_id: "10000000-0000-4000-8000-000000000099",
      }),
    ).toThrow(/IDEMPOTENCY_KEY_MISMATCH/);

    expect(() =>
      simulateSaveReviewedRpc(store, {
        ...basePayload,
        review_action: "dismissed",
        reviewed_summary: null,
        reviewed_interest_level: null,
        reviewed_next_action: null,
        reviewed_follow_up_at: null,
      }),
    ).toThrow(/IDEMPOTENCY_KEY_MISMATCH/);
  });

  it("derives edited/was_edited=true automatically even if caller sends review_action=accepted", () => {
    const store: MockAiRow[] = [];
    const saved = simulateSaveReviewedRpc(store, {
      ...basePayload,
      preview_jti: "40000000-0000-4000-8000-000000000002",
      review_action: "accepted",
      reviewed_interest_level: "warm",
    });

    expect(saved.row.review_action_effective).toBe("edited");
    expect(saved.row.was_edited).toBe(true);
  });
});
