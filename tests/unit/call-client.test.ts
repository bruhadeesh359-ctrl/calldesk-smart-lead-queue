import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  submitCallLogRequest,
  type CallFormDraft,
} from "@/lib/http/client-call";

const LEAD_ID = "10000000-0000-4000-8000-000000000001";
const DRAFT_REQUEST_ID = "20000000-0000-4000-8000-000000000010";
const NEXT_REQUEST_ID = "20000000-0000-4000-8000-000000000011";

function sampleDraft(): CallFormDraft {
  return {
    clientRequestId: DRAFT_REQUEST_ID,
    outcome: "call_back",
    followUpIst: "2027-01-15T11:30",
    notes: "Borrower wants to confirm foreclosure charges first.",
    reopenConfirmed: false,
  };
}

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(fullPath));
    } else if (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("Client call-log submission draft preservation & retry safety", () => {
  it("preserves notes, outcome, follow-up, and clientRequestId on network error", async () => {
    const draft = sampleDraft();
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));

    const result = await submitCallLogRequest(LEAD_ID, draft, {
      fetchImpl: fetchMock,
      newRequestId: () => NEXT_REQUEST_ID,
    });

    expect(result.ok).toBe(false);
    expect(result.retryable).toBe(true);
    expect(result.unauthorized).toBe(false);
    expect(result.nextDraft).toEqual(draft);
    expect(result.nextDraft.clientRequestId).toBe(DRAFT_REQUEST_ID);
  });

  it("preserves exact draft and clientRequestId on 500 API failure and flags 401 session expiry", async () => {
    const draft = sampleDraft();
    const fetch500 = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: "DATABASE_ERROR",
            message: "Unable to save call right now.",
            retryable: true,
          },
        }),
        { status: 500 },
      ),
    );

    const errResult = await submitCallLogRequest(LEAD_ID, draft, {
      fetchImpl: fetch500,
      newRequestId: () => NEXT_REQUEST_ID,
    });
    expect(errResult.ok).toBe(false);
    expect(errResult.retryable).toBe(true);
    expect(errResult.nextDraft).toEqual(draft);

    const fetch401 = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Sign in" } }), {
        status: 401,
      }),
    );
    const unauthResult = await submitCallLogRequest(LEAD_ID, draft, {
      fetchImpl: fetch401,
      newRequestId: () => NEXT_REQUEST_ID,
    });
    expect(unauthResult.unauthorized).toBe(true);
    expect(unauthResult.nextDraft).toEqual(draft);
  });

  it("rotates clientRequestId only on success or explicit IDEMPOTENCY_KEY_MISMATCH", async () => {
    const draft = sampleDraft();
    const fetchMismatch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { code: "IDEMPOTENCY_KEY_MISMATCH", message: "Conflict" },
        }),
        { status: 409 },
      ),
    );

    const mismatch = await submitCallLogRequest(LEAD_ID, draft, {
      fetchImpl: fetchMismatch,
      newRequestId: () => NEXT_REQUEST_ID,
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.nextDraft.notes).toBe(draft.notes);
    expect(mismatch.nextDraft.clientRequestId).toBe(NEXT_REQUEST_ID);

    const fetchOk = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ idempotentReplay: false }), { status: 201 }),
    );
    const ok = await submitCallLogRequest(LEAD_ID, draft, {
      fetchImpl: fetchOk,
      newRequestId: () => NEXT_REQUEST_ID,
    });
    expect(ok.ok).toBe(true);
    expect(ok.nextDraft).toEqual({
      clientRequestId: NEXT_REQUEST_ID,
      outcome: "answered",
      followUpIst: "",
      notes: "",
      reopenConfirmed: false,
    });
  });

  it("ensures no component imports privileged Supabase/server modules or static preview fixtures", () => {
    const componentDir = path.resolve(process.cwd(), "src", "components");
    const files = collectTsxFiles(componentDir);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content, file).not.toContain("@/lib/db/supabase");
      expect(content, file).not.toContain("@/lib/db/queries");
      expect(content, file).not.toContain("SUPABASE_SECRET_KEY");
      expect(content, file).not.toContain("APP_PIN");
      expect(content, file).not.toContain("SESSION_SECRET");
      expect(content, file).not.toContain("static-preview-leads");
    }
  });
});
