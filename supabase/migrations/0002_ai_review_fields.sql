-- CallDesk — Proposed Additive Migration 0002 (Phase 4B AI Review & Audit)
-- Status: PROPOSED — DO NOT APPLY WITHOUT HUMAN REVIEW AND APPROVAL.
--
-- Why this additive migration is required before Phase 4B persistence:
-- 1. Live Gemini (Phase 4A) legitimately returns `interestLevel: "insufficient_evidence"`
--    when notes do not support hot/warm/cold (verified on Shreya Chatterjee in Phase 4A).
--    `0001_init.sql` currently enforces `ai_interest_level IS NOT NULL` using enum
--    `public.interest_level ('hot', 'warm', 'cold')`. Coercing "insufficient_evidence"
--    to "cold" or "warm" would fabricate AI output and violate Finequs grounding rules.
-- 2. Live Gemini legitimately returns `suggestedNextAction: null` when notes do not
--    support an actionable step, whereas `0001_init.sql` requires NOT NULL.
-- 3. `0001_init.sql` lacks columns for `ai_interest_evidence` and `ai_reasoning`,
--    which are required to audit the full immutable original AI output.
-- 4. `0001_init.sql` has no unique `preview_jti` column or atomic RPC for
--    single-use/idempotent AI suggestion approvals with `attempt_number` locking.
--
-- Safety guarantees:
-- - Additive and non-destructive; `0001_init.sql` is untouched.
-- - Keeps `public.interest_level` enum strictly ('hot', 'warm', 'cold') so
--   `public.leads.interest_level` can never receive 'insufficient_evidence'.
-- - Run the read-only preflight query before applying to verify all existing
--   accepted/edited rows satisfy the stricter invariants.
-- - All functions pin `SET search_path = ''`, use `SECURITY INVOKER`, and grant
--   EXECUTE exclusively to `service_role`.
-- - Note: `SECURITY INVOKER` executes with caller privileges. In `0001_init.sql`:
--   - `service_role` has `SELECT, INSERT, UPDATE` on `public.leads` (supports `FOR UPDATE`).
--   - `service_role` has `SELECT, INSERT` on `public.call_logs` (read-only `EXISTS`).
--   - `service_role` has `SELECT, INSERT, UPDATE` on `public.ai_suggestions`.
--   - RLS remains enabled with zero permissive policies.

BEGIN;

-- ── 1. Additive Audit & Idempotency Columns ──────────────────────────────────

ALTER TABLE public.ai_suggestions
  ADD COLUMN IF NOT EXISTS ai_interest_insufficient BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS ai_interest_evidence     TEXT,
  ADD COLUMN IF NOT EXISTS ai_reasoning             TEXT,
  ADD COLUMN IF NOT EXISTS preview_jti              UUID;

ALTER TABLE public.ai_suggestions
  ADD CONSTRAINT ai_suggestions_preview_jti_unique UNIQUE (preview_jti),
  ADD CONSTRAINT ai_suggestions_ai_interest_evidence_length CHECK (
    ai_interest_evidence IS NULL OR pg_catalog.char_length(ai_interest_evidence) <= 240
  ),
  ADD CONSTRAINT ai_suggestions_ai_reasoning_length CHECK (
    ai_reasoning IS NULL OR pg_catalog.char_length(ai_reasoning) <= 320
  );

-- ── 2. Update Run-State & Review-State Constraints ───────────────────────────

ALTER TABLE public.ai_suggestions
  DROP CONSTRAINT ai_suggestions_run_state,
  DROP CONSTRAINT ai_suggestions_review_state;

ALTER TABLE public.ai_suggestions
  ADD CONSTRAINT ai_suggestions_run_state CHECK (
    (status = 'succeeded'
      AND error_code IS NULL
      AND error_message IS NULL
      AND ai_summary IS NOT NULL
      AND (
        (ai_interest_level IS NOT NULL AND ai_interest_insufficient = FALSE)
        OR
        (ai_interest_level IS NULL
          AND ai_interest_insufficient = TRUE
          AND ai_interest_evidence IS NULL)
      ))
    OR
    (status = 'failed'
      AND error_code IS NOT NULL
      AND ai_summary IS NULL
      AND ai_interest_level IS NULL
      AND ai_interest_insufficient = FALSE
      AND ai_interest_evidence IS NULL
      AND ai_suggested_action IS NULL
      AND ai_suggested_follow_up_at IS NULL
      AND ai_follow_up_evidence IS NULL
      AND ai_reasoning IS NULL
      AND follow_up_dropped_ungrounded = FALSE
      AND follow_up_needs_manual_time = FALSE)
  ),
  ADD CONSTRAINT ai_suggestions_review_state CHECK (
    (review_status = 'pending'
      AND reviewed_summary IS NULL
      AND reviewed_interest_level IS NULL
      AND reviewed_next_action IS NULL
      AND reviewed_follow_up_at IS NULL
      AND reviewed_at IS NULL
      AND was_edited = FALSE)
    OR
    (review_status = 'dismissed'
      AND status = 'succeeded'
      AND reviewed_summary IS NULL
      AND reviewed_interest_level IS NULL
      AND reviewed_next_action IS NULL
      AND reviewed_follow_up_at IS NULL
      AND reviewed_at IS NOT NULL
      AND was_edited = FALSE)
    OR
    (review_status = 'accepted'
      AND status = 'succeeded'
      AND reviewed_summary IS NOT NULL
      AND reviewed_summary IS NOT DISTINCT FROM ai_summary
      AND reviewed_interest_level IS NOT DISTINCT FROM ai_interest_level
      AND reviewed_next_action IS NOT DISTINCT FROM ai_suggested_action
      AND reviewed_follow_up_at IS NOT DISTINCT FROM ai_suggested_follow_up_at
      AND reviewed_at IS NOT NULL
      AND was_edited = FALSE)
    OR
    (review_status = 'edited'
      AND status = 'succeeded'
      AND reviewed_summary IS NOT NULL
      AND (
        reviewed_summary IS DISTINCT FROM ai_summary
        OR reviewed_interest_level IS DISTINCT FROM ai_interest_level
        OR reviewed_next_action IS DISTINCT FROM ai_suggested_action
        OR reviewed_follow_up_at IS DISTINCT FROM ai_suggested_follow_up_at
      )
      AND reviewed_at IS NOT NULL
      AND was_edited = TRUE)
  );

-- ── 3. Extend Immutable-Original Trigger ─────────────────────────────────────

CREATE OR REPLACE FUNCTION public.prevent_ai_original_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.call_log_id IS DISTINCT FROM OLD.call_log_id
    OR NEW.lead_id IS DISTINCT FROM OLD.lead_id
    OR NEW.attempt_number IS DISTINCT FROM OLD.attempt_number
    OR NEW.preview_jti IS DISTINCT FROM OLD.preview_jti
    OR NEW.source_mode IS DISTINCT FROM OLD.source_mode
    OR NEW.model_name IS DISTINCT FROM OLD.model_name
    OR NEW.prompt_version IS DISTINCT FROM OLD.prompt_version
    OR NEW.status IS DISTINCT FROM OLD.status
    OR NEW.error_code IS DISTINCT FROM OLD.error_code
    OR NEW.error_message IS DISTINCT FROM OLD.error_message
    OR NEW.latency_ms IS DISTINCT FROM OLD.latency_ms
    OR NEW.ai_summary IS DISTINCT FROM OLD.ai_summary
    OR NEW.ai_interest_level IS DISTINCT FROM OLD.ai_interest_level
    OR NEW.ai_interest_insufficient IS DISTINCT FROM OLD.ai_interest_insufficient
    OR NEW.ai_interest_evidence IS DISTINCT FROM OLD.ai_interest_evidence
    OR NEW.ai_suggested_action IS DISTINCT FROM OLD.ai_suggested_action
    OR NEW.ai_suggested_follow_up_at IS DISTINCT FROM OLD.ai_suggested_follow_up_at
    OR NEW.ai_follow_up_evidence IS DISTINCT FROM OLD.ai_follow_up_evidence
    OR NEW.ai_reasoning IS DISTINCT FROM OLD.ai_reasoning
    OR NEW.follow_up_dropped_ungrounded IS DISTINCT FROM OLD.follow_up_dropped_ungrounded
    OR NEW.follow_up_needs_manual_time IS DISTINCT FROM OLD.follow_up_needs_manual_time
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'AI_ORIGINAL_IMMUTABLE: Original AI suggestion fields cannot be modified; update review_* columns instead.'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

-- ── 4. Atomic Idempotent AI Review Persistence RPC ───────────────────────────
-- Locks parent `public.leads` row (`service_role` has SELECT/UPDATE on leads;
-- `public.call_logs` remains strictly append-only with no UPDATE grant needed).
-- Derives `was_edited` and effective `review_status` (`accepted` vs `edited`)
-- inside PostgreSQL — never trusts a client-supplied `was_edited` boolean.
-- Never updates `leads.status`, `leads.interest_level`, `leads.is_opted_out`,
-- or `leads.next_follow_up_at`.

CREATE OR REPLACE FUNCTION public.save_reviewed_ai_suggestion(
  p_lead_id                       UUID,
  p_call_log_id                   UUID,
  p_preview_jti                   UUID,
  p_source_mode                   public.ai_source_mode,
  p_model_name                    TEXT,
  p_prompt_version                TEXT,
  p_latency_ms                    INTEGER,
  p_ai_summary                    TEXT,
  p_ai_interest_level             public.interest_level,
  p_ai_interest_insufficient      BOOLEAN,
  p_ai_interest_evidence          TEXT,
  p_ai_suggested_action           TEXT,
  p_ai_suggested_follow_up_at     TIMESTAMPTZ,
  p_ai_follow_up_evidence         TEXT,
  p_ai_reasoning                  TEXT,
  p_follow_up_dropped_ungrounded  BOOLEAN,
  p_follow_up_needs_manual_time   BOOLEAN,
  p_review_action                 public.ai_review_status,
  p_reviewed_summary              TEXT,
  p_reviewed_interest_level       public.interest_level,
  p_reviewed_next_action          TEXT,
  p_reviewed_follow_up_at         TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_lead_id                    UUID;
  v_existing_row               public.ai_suggestions%ROWTYPE;
  v_inserted_row               public.ai_suggestions%ROWTYPE;
  v_next_attempt               INTEGER;
  v_reviewed_at                TIMESTAMPTZ;
  v_ai_interest_insufficient   BOOLEAN := COALESCE(p_ai_interest_insufficient, FALSE);
  v_dropped_ungrounded         BOOLEAN := COALESCE(p_follow_up_dropped_ungrounded, FALSE);
  v_needs_manual_time          BOOLEAN := COALESCE(p_follow_up_needs_manual_time, FALSE);
  v_reviewed_summary           TEXT;
  v_reviewed_interest_level    public.interest_level;
  v_reviewed_next_action       TEXT;
  v_reviewed_follow_up_at      TIMESTAMPTZ;
  v_has_edits                  BOOLEAN;
  v_effective_review_status    public.ai_review_status;
  v_was_edited                 BOOLEAN;
  v_constraint_name            TEXT;
BEGIN
  IF p_lead_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_LEAD_ID: lead_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_call_log_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CALL_LOG_ID: call_log_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_preview_jti IS NULL THEN
    RAISE EXCEPTION 'INVALID_PREVIEW_JTI: preview_jti is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_review_action IS NULL OR p_review_action NOT IN (
    'accepted'::public.ai_review_status,
    'edited'::public.ai_review_status,
    'dismissed'::public.ai_review_status
  ) THEN
    RAISE EXCEPTION 'INVALID_REVIEW_STATUS: review_action must be accepted, edited, or dismissed.'
      USING ERRCODE = '22023';
  END IF;

  -- Derive effective review_status and was_edited strictly from server values.
  IF p_review_action = 'dismissed'::public.ai_review_status THEN
    IF p_reviewed_summary IS NOT NULL
       OR p_reviewed_interest_level IS NOT NULL
       OR p_reviewed_next_action IS NOT NULL
       OR p_reviewed_follow_up_at IS NOT NULL
    THEN
      RAISE EXCEPTION 'INVALID_DISMISS_PAYLOAD: dismissed suggestions must not contain reviewed fields.'
        USING ERRCODE = '22023';
    END IF;
    v_reviewed_summary := NULL;
    v_reviewed_interest_level := NULL;
    v_reviewed_next_action := NULL;
    v_reviewed_follow_up_at := NULL;
    v_effective_review_status := 'dismissed'::public.ai_review_status;
    v_was_edited := FALSE;
  ELSE
    IF p_reviewed_summary IS NULL OR pg_catalog.char_length(pg_catalog.btrim(p_reviewed_summary)) = 0 THEN
      RAISE EXCEPTION 'INVALID_REVIEW_SUMMARY: reviewed_summary is required when approving.'
        USING ERRCODE = '22023';
    END IF;
    v_reviewed_summary := p_reviewed_summary;
    v_reviewed_interest_level := p_reviewed_interest_level;
    v_reviewed_next_action := p_reviewed_next_action;
    v_reviewed_follow_up_at := p_reviewed_follow_up_at;

    v_has_edits := (
      v_reviewed_summary IS DISTINCT FROM p_ai_summary
      OR v_reviewed_interest_level IS DISTINCT FROM p_ai_interest_level
      OR v_reviewed_next_action IS DISTINCT FROM p_ai_suggested_action
      OR v_reviewed_follow_up_at IS DISTINCT FROM p_ai_suggested_follow_up_at
    );
    v_effective_review_status := CASE
      WHEN v_has_edits THEN 'edited'::public.ai_review_status
      ELSE 'accepted'::public.ai_review_status
    END;
    v_was_edited := v_has_edits;
  END IF;

  -- Lock parent lead row to serialize attempt_number allocation and ownership checks
  -- without granting UPDATE on immutable public.call_logs.
  SELECT id INTO v_lead_id
  FROM public.leads
  WHERE id = p_lead_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LEAD_NOT_FOUND: lead does not exist.'
      USING ERRCODE = 'P0002';
  END IF;

  -- Idempotency replay check (covers cross-lead reuse since query filters only preview_jti).
  SELECT * INTO v_existing_row
  FROM public.ai_suggestions
  WHERE preview_jti = p_preview_jti;

  IF FOUND THEN
    IF v_existing_row.lead_id IS DISTINCT FROM p_lead_id
       OR v_existing_row.call_log_id IS DISTINCT FROM p_call_log_id
       OR v_existing_row.source_mode IS DISTINCT FROM p_source_mode
       OR v_existing_row.model_name IS DISTINCT FROM p_model_name
       OR v_existing_row.prompt_version IS DISTINCT FROM p_prompt_version
       OR v_existing_row.latency_ms IS DISTINCT FROM p_latency_ms
       OR v_existing_row.ai_summary IS DISTINCT FROM p_ai_summary
       OR v_existing_row.ai_interest_level IS DISTINCT FROM p_ai_interest_level
       OR v_existing_row.ai_interest_insufficient IS DISTINCT FROM v_ai_interest_insufficient
       OR v_existing_row.ai_interest_evidence IS DISTINCT FROM p_ai_interest_evidence
       OR v_existing_row.ai_suggested_action IS DISTINCT FROM p_ai_suggested_action
       OR v_existing_row.ai_suggested_follow_up_at IS DISTINCT FROM p_ai_suggested_follow_up_at
       OR v_existing_row.ai_follow_up_evidence IS DISTINCT FROM p_ai_follow_up_evidence
       OR v_existing_row.ai_reasoning IS DISTINCT FROM p_ai_reasoning
       OR v_existing_row.follow_up_dropped_ungrounded IS DISTINCT FROM v_dropped_ungrounded
       OR v_existing_row.follow_up_needs_manual_time IS DISTINCT FROM v_needs_manual_time
       OR v_existing_row.review_status IS DISTINCT FROM v_effective_review_status
       OR v_existing_row.reviewed_summary IS DISTINCT FROM v_reviewed_summary
       OR v_existing_row.reviewed_interest_level IS DISTINCT FROM v_reviewed_interest_level
       OR v_existing_row.reviewed_next_action IS DISTINCT FROM v_reviewed_next_action
       OR v_existing_row.reviewed_follow_up_at IS DISTINCT FROM v_reviewed_follow_up_at
       OR v_existing_row.was_edited IS DISTINCT FROM v_was_edited
    THEN
      RAISE EXCEPTION 'IDEMPOTENCY_KEY_MISMATCH: preview_jti was already used with a different AI suggestion or review payload.'
        USING ERRCODE = '22023';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'idempotent_replay', TRUE,
      'ai_suggestion', pg_catalog.to_jsonb(v_existing_row)
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.call_logs
    WHERE id = p_call_log_id
      AND lead_id = p_lead_id
  ) THEN
    RAISE EXCEPTION 'CALL_LOG_NOT_FOUND: call log does not belong to this lead.'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT COALESCE(pg_catalog.max(attempt_number), 0) + 1
  INTO v_next_attempt
  FROM public.ai_suggestions
  WHERE call_log_id = p_call_log_id;

  v_reviewed_at := pg_catalog.clock_timestamp();

  BEGIN
    INSERT INTO public.ai_suggestions (
      call_log_id,
      lead_id,
      attempt_number,
      preview_jti,
      source_mode,
      model_name,
      prompt_version,
      status,
      error_code,
      error_message,
      latency_ms,
      ai_summary,
      ai_interest_level,
      ai_interest_insufficient,
      ai_interest_evidence,
      ai_suggested_action,
      ai_suggested_follow_up_at,
      ai_follow_up_evidence,
      ai_reasoning,
      follow_up_dropped_ungrounded,
      follow_up_needs_manual_time,
      review_status,
      reviewed_summary,
      reviewed_interest_level,
      reviewed_next_action,
      reviewed_follow_up_at,
      was_edited,
      reviewed_at
    )
    VALUES (
      p_call_log_id,
      p_lead_id,
      v_next_attempt,
      p_preview_jti,
      p_source_mode,
      p_model_name,
      p_prompt_version,
      'succeeded'::public.ai_run_status,
      NULL,
      NULL,
      p_latency_ms,
      p_ai_summary,
      p_ai_interest_level,
      v_ai_interest_insufficient,
      p_ai_interest_evidence,
      p_ai_suggested_action,
      p_ai_suggested_follow_up_at,
      p_ai_follow_up_evidence,
      p_ai_reasoning,
      v_dropped_ungrounded,
      v_needs_manual_time,
      v_effective_review_status,
      v_reviewed_summary,
      v_reviewed_interest_level,
      v_reviewed_next_action,
      v_reviewed_follow_up_at,
      v_was_edited,
      v_reviewed_at
    )
    RETURNING * INTO v_inserted_row;
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
      IF v_constraint_name IS DISTINCT FROM 'ai_suggestions_preview_jti_unique' THEN
        RAISE;
      END IF;

      SELECT * INTO v_existing_row
      FROM public.ai_suggestions
      WHERE preview_jti = p_preview_jti;

      IF NOT FOUND THEN
        RAISE;
      END IF;

      IF v_existing_row.lead_id IS DISTINCT FROM p_lead_id
         OR v_existing_row.call_log_id IS DISTINCT FROM p_call_log_id
         OR v_existing_row.source_mode IS DISTINCT FROM p_source_mode
         OR v_existing_row.model_name IS DISTINCT FROM p_model_name
         OR v_existing_row.prompt_version IS DISTINCT FROM p_prompt_version
         OR v_existing_row.latency_ms IS DISTINCT FROM p_latency_ms
         OR v_existing_row.ai_summary IS DISTINCT FROM p_ai_summary
         OR v_existing_row.ai_interest_level IS DISTINCT FROM p_ai_interest_level
         OR v_existing_row.ai_interest_insufficient IS DISTINCT FROM v_ai_interest_insufficient
         OR v_existing_row.ai_interest_evidence IS DISTINCT FROM p_ai_interest_evidence
         OR v_existing_row.ai_suggested_action IS DISTINCT FROM p_ai_suggested_action
         OR v_existing_row.ai_suggested_follow_up_at IS DISTINCT FROM p_ai_suggested_follow_up_at
         OR v_existing_row.ai_follow_up_evidence IS DISTINCT FROM p_ai_follow_up_evidence
         OR v_existing_row.ai_reasoning IS DISTINCT FROM p_ai_reasoning
         OR v_existing_row.follow_up_dropped_ungrounded IS DISTINCT FROM v_dropped_ungrounded
         OR v_existing_row.follow_up_needs_manual_time IS DISTINCT FROM v_needs_manual_time
         OR v_existing_row.review_status IS DISTINCT FROM v_effective_review_status
         OR v_existing_row.reviewed_summary IS DISTINCT FROM v_reviewed_summary
         OR v_existing_row.reviewed_interest_level IS DISTINCT FROM v_reviewed_interest_level
         OR v_existing_row.reviewed_next_action IS DISTINCT FROM v_reviewed_next_action
         OR v_existing_row.reviewed_follow_up_at IS DISTINCT FROM v_reviewed_follow_up_at
         OR v_existing_row.was_edited IS DISTINCT FROM v_was_edited
      THEN
        RAISE EXCEPTION 'IDEMPOTENCY_KEY_MISMATCH: preview_jti was already used with a different AI suggestion or review payload.'
          USING ERRCODE = '22023';
      END IF;

      RETURN pg_catalog.jsonb_build_object(
        'idempotent_replay', TRUE,
        'ai_suggestion', pg_catalog.to_jsonb(v_existing_row)
      );
  END;

  RETURN pg_catalog.jsonb_build_object(
    'idempotent_replay', FALSE,
    'ai_suggestion', pg_catalog.to_jsonb(v_inserted_row)
  );
END;
$$;

-- ── 5. Least-Privilege Function Grants ───────────────────────────────────────

REVOKE ALL ON FUNCTION public.prevent_ai_original_mutation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_reviewed_ai_suggestion(
  UUID, UUID, UUID, public.ai_source_mode, TEXT, TEXT, INTEGER,
  TEXT, public.interest_level, BOOLEAN, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT,
  BOOLEAN, BOOLEAN, public.ai_review_status, TEXT, public.interest_level,
  TEXT, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_reviewed_ai_suggestion(
  UUID, UUID, UUID, public.ai_source_mode, TEXT, TEXT, INTEGER,
  TEXT, public.interest_level, BOOLEAN, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT,
  BOOLEAN, BOOLEAN, public.ai_review_status, TEXT, public.interest_level,
  TEXT, TIMESTAMPTZ
) TO service_role;

COMMIT;
