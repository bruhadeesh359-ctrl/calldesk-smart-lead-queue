-- CallDesk — Initial Supabase PostgreSQL Migration (Phase 3A — Hardened)
-- Safe, non-destructive schema creation. Do NOT drop existing schemas or data.
-- Execute once in the Supabase SQL Editor after human review.
--
-- Design notes:
-- - All timestamps stored as TIMESTAMPTZ in UTC (caller UI displays Asia/Kolkata).
-- - Synthetic masked phone numbers ONLY (no complete phone numbers stored).
-- - Distinct concepts kept separate: status, interest_level, call outcome,
--   next_follow_up_at, and is_opted_out.
-- - Automatic Data API table grants are disabled in the target Supabase project,
--   so least-privilege grants are explicitly configured for `service_role` only.
-- - RLS is enabled on all 4 tables with zero permissive policies for `anon` or
--   `authenticated`.
-- - Uses built-in pg_catalog.gen_random_uuid() (PostgreSQL 13+; no pgcrypto needed).
-- - All functions pin SET search_path = '' and use fully qualified names.
-- - log_call_and_update_lead uses SECURITY INVOKER (service_role already holds
--   all required privileges) and records server-side occurred_at.

-- ── 1. Domain Enums ──────────────────────────────────────────────────────────

CREATE TYPE public.lead_source AS ENUM (
  'website_form',
  'partner_referral',
  'inbound_missed_call',
  'social_campaign',
  'existing_customer',
  'branch_walk_in'
);

CREATE TYPE public.lead_status AS ENUM (
  'new',
  'attempted',
  'contacted',
  'callback_scheduled',
  'interested',
  'not_interested'
);

CREATE TYPE public.interest_level AS ENUM ('hot', 'warm', 'cold');

CREATE TYPE public.call_outcome AS ENUM (
  'answered',
  'no_answer',
  'call_back',
  'not_interested'
);

CREATE TYPE public.ai_source_mode AS ENUM ('gemini', 'mock');
CREATE TYPE public.ai_run_status AS ENUM ('succeeded', 'failed');
CREATE TYPE public.ai_review_status AS ENUM (
  'pending',
  'accepted',
  'edited',
  'dismissed'
);

-- ── 2. Tables ────────────────────────────────────────────────────────────────

-- 2a. Leads (synthetic masked phone ONLY)
CREATE TABLE public.leads (
  id                     UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  seed_key               TEXT UNIQUE,
  customer_name          TEXT NOT NULL,
  masked_phone           TEXT NOT NULL,
  requested_amount_inr   BIGINT NOT NULL,
  source                 public.lead_source NOT NULL,
  status                 public.lead_status NOT NULL DEFAULT 'new',
  interest_level         public.interest_level,
  next_follow_up_at      TIMESTAMPTZ,
  is_opted_out           BOOLEAN NOT NULL DEFAULT FALSE,
  opted_out_at           TIMESTAMPTZ,
  opt_out_reason         TEXT,
  last_contacted_at      TIMESTAMPTZ,
  last_call_outcome      public.call_outcome,
  call_attempt_count     INTEGER NOT NULL DEFAULT 0,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT leads_customer_name_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(customer_name)) BETWEEN 2 AND 120
  ),
  CONSTRAINT leads_masked_phone_check CHECK (
    masked_phone ~ '^\+91 XXXXX [0-9]{4}$'
  ),
  CONSTRAINT leads_requested_amount_check CHECK (
    requested_amount_inr > 0 AND requested_amount_inr <= 1000000000
  ),
  CONSTRAINT leads_opt_out_reason_check CHECK (
    opt_out_reason IS NULL OR pg_catalog.char_length(opt_out_reason) <= 300
  ),
  CONSTRAINT leads_call_attempt_count_check CHECK (
    call_attempt_count >= 0
  ),
  CONSTRAINT leads_callback_scheduled_requires_time CHECK (
    status <> 'callback_scheduled' OR next_follow_up_at IS NOT NULL
  ),
  CONSTRAINT leads_not_interested_clean CHECK (
    status <> 'not_interested'
    OR (next_follow_up_at IS NULL AND interest_level IS NULL)
  ),
  CONSTRAINT leads_opt_out_clean CHECK (
    (is_opted_out = TRUE
      AND opted_out_at IS NOT NULL
      AND next_follow_up_at IS NULL)
    OR
    (is_opted_out = FALSE
      AND opted_out_at IS NULL
      AND opt_out_reason IS NULL)
  )
);

-- 2b. Call Logs (immutable history persisted atomically BEFORE Gemini runs)
CREATE TABLE public.call_logs (
  id                      UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  lead_id                 UUID NOT NULL REFERENCES public.leads(id) ON DELETE RESTRICT,
  client_request_id       UUID NOT NULL,
  outcome                 public.call_outcome NOT NULL,
  notes                   TEXT NOT NULL DEFAULT '',
  requested_follow_up_at  TIMESTAMPTZ,
  occurred_at             TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),

  -- Explicitly named for safe CONSTRAINT_NAME inspection in RPC exception handler
  CONSTRAINT call_logs_client_request_id_unique UNIQUE (client_request_id),
  -- Enables composite FK from ai_suggestions so call_log_id and lead_id cannot diverge
  CONSTRAINT call_logs_id_lead_unique UNIQUE (id, lead_id),
  CONSTRAINT call_logs_notes_length_check CHECK (
    pg_catalog.char_length(notes) <= 4000
  ),
  CONSTRAINT call_logs_notes_required_except_no_answer CHECK (
    outcome = 'no_answer' OR pg_catalog.char_length(pg_catalog.btrim(notes)) > 0
  ),
  CONSTRAINT call_logs_callback_requires_future_time CHECK (
    outcome <> 'call_back'
    OR (requested_follow_up_at IS NOT NULL AND requested_follow_up_at > occurred_at)
  ),
  CONSTRAINT call_logs_not_interested_no_followup CHECK (
    outcome <> 'not_interested' OR requested_follow_up_at IS NULL
  ),
  CONSTRAINT call_logs_optional_followup_must_be_future CHECK (
    requested_follow_up_at IS NULL OR requested_follow_up_at > occurred_at
  )
);

-- 2c. AI Suggestions (immutable original ai_* + separate caller-reviewed reviewed_*)
CREATE TABLE public.ai_suggestions (
  id                            UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  call_log_id                   UUID NOT NULL,
  lead_id                       UUID NOT NULL REFERENCES public.leads(id) ON DELETE RESTRICT,
  attempt_number                INTEGER NOT NULL,
  source_mode                   public.ai_source_mode NOT NULL,
  model_name                    TEXT,
  prompt_version                TEXT NOT NULL,
  status                        public.ai_run_status NOT NULL,
  error_code                    TEXT,
  error_message                 TEXT,
  latency_ms                    INTEGER,

  -- Immutable original AI output (protected by trigger below)
  ai_summary                    TEXT,
  ai_interest_level             public.interest_level,
  ai_suggested_action           TEXT,
  ai_suggested_follow_up_at     TIMESTAMPTZ,
  ai_follow_up_evidence         TEXT,
  follow_up_dropped_ungrounded  BOOLEAN NOT NULL DEFAULT FALSE,
  follow_up_needs_manual_time   BOOLEAN NOT NULL DEFAULT FALSE,

  -- Caller-approved / edited final version (stored separately)
  review_status                 public.ai_review_status NOT NULL DEFAULT 'pending',
  reviewed_summary              TEXT,
  reviewed_interest_level       public.interest_level,
  reviewed_next_action          TEXT,
  reviewed_follow_up_at         TIMESTAMPTZ,
  was_edited                    BOOLEAN NOT NULL DEFAULT FALSE,
  reviewed_at                   TIMESTAMPTZ,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT ai_suggestions_call_lead_fk FOREIGN KEY (call_log_id, lead_id)
    REFERENCES public.call_logs(id, lead_id) ON DELETE CASCADE,
  CONSTRAINT ai_suggestions_unique_attempt UNIQUE (call_log_id, attempt_number),
  CONSTRAINT ai_suggestions_attempt_positive CHECK (attempt_number >= 1),
  CONSTRAINT ai_suggestions_prompt_version_check CHECK (
    pg_catalog.char_length(pg_catalog.btrim(prompt_version)) > 0
  ),
  CONSTRAINT ai_suggestions_latency_check CHECK (latency_ms IS NULL OR latency_ms >= 0),
  CONSTRAINT ai_suggestions_error_message_length CHECK (
    error_message IS NULL OR pg_catalog.char_length(error_message) <= 400
  ),
  CONSTRAINT ai_suggestions_ai_summary_length CHECK (
    ai_summary IS NULL OR pg_catalog.char_length(ai_summary) <= 240
  ),
  CONSTRAINT ai_suggestions_ai_action_length CHECK (
    ai_suggested_action IS NULL OR pg_catalog.char_length(ai_suggested_action) <= 280
  ),
  CONSTRAINT ai_suggestions_ai_evidence_length CHECK (
    ai_follow_up_evidence IS NULL OR pg_catalog.char_length(ai_follow_up_evidence) <= 240
  ),
  CONSTRAINT ai_suggestions_reviewed_summary_length CHECK (
    reviewed_summary IS NULL OR pg_catalog.char_length(reviewed_summary) <= 240
  ),
  CONSTRAINT ai_suggestions_reviewed_action_length CHECK (
    reviewed_next_action IS NULL OR pg_catalog.char_length(reviewed_next_action) <= 280
  ),
  CONSTRAINT ai_suggestions_run_state CHECK (
    (status = 'succeeded'
      AND error_code IS NULL
      AND error_message IS NULL
      AND ai_summary IS NOT NULL
      AND ai_interest_level IS NOT NULL
      AND ai_suggested_action IS NOT NULL)
    OR
    (status = 'failed'
      AND error_code IS NOT NULL
      AND ai_summary IS NULL
      AND ai_interest_level IS NULL
      AND ai_suggested_action IS NULL
      AND ai_suggested_follow_up_at IS NULL
      AND ai_follow_up_evidence IS NULL
      AND follow_up_dropped_ungrounded = FALSE
      AND follow_up_needs_manual_time = FALSE)
  ),
  -- A timestamp requires supporting evidence; evidence alone is allowed for partial phrases.
  CONSTRAINT ai_suggestions_timestamp_requires_evidence CHECK (
    ai_suggested_follow_up_at IS NULL OR ai_follow_up_evidence IS NOT NULL
  ),
  -- Strict grounding-flag invariants (mutually exclusive by evidence nullability).
  CONSTRAINT ai_suggestions_follow_up_grounding CHECK (
    (follow_up_needs_manual_time = FALSE
      OR (status = 'succeeded'
        AND ai_suggested_follow_up_at IS NULL
        AND ai_follow_up_evidence IS NOT NULL))
    AND
    (follow_up_dropped_ungrounded = FALSE
      OR (status = 'succeeded'
        AND ai_suggested_follow_up_at IS NULL
        AND ai_follow_up_evidence IS NULL))
  ),
  -- Strict review lifecycle: failed runs can ONLY remain pending.
  CONSTRAINT ai_suggestions_review_state CHECK (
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
      AND reviewed_interest_level IS NOT NULL
      AND reviewed_next_action IS NOT NULL
      AND reviewed_at IS NOT NULL
      AND was_edited = FALSE)
    OR
    (review_status = 'edited'
      AND status = 'succeeded'
      AND reviewed_summary IS NOT NULL
      AND reviewed_interest_level IS NOT NULL
      AND reviewed_next_action IS NOT NULL
      AND reviewed_at IS NOT NULL
      AND was_edited = TRUE)
  )
);

-- 2d. Auth Attempts (SHA-256 hashed IP key ONLY — never raw IP addresses)
CREATE TABLE public.auth_attempts (
  key_hash       TEXT PRIMARY KEY,
  failed_count   INTEGER NOT NULL DEFAULT 0,
  window_start   TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  locked_until   TIMESTAMPTZ,

  CONSTRAINT auth_attempts_key_hash_sha256 CHECK (
    key_hash ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT auth_attempts_failed_count_check CHECK (
    failed_count >= 0
  )
);

-- ── 3. Indexes ───────────────────────────────────────────────────────────────

-- Ranking queue retrieval (eligible active leads ordered across Tiers 1–4)
CREATE INDEX idx_leads_active_callbacks
  ON public.leads (next_follow_up_at ASC, created_at ASC, id ASC)
  WHERE is_opted_out = FALSE
    AND status <> 'not_interested'
    AND next_follow_up_at IS NOT NULL;

CREATE INDEX idx_leads_active_unscheduled
  ON public.leads (status, interest_level, last_contacted_at ASC, created_at ASC, id ASC)
  WHERE is_opted_out = FALSE
    AND status <> 'not_interested'
    AND next_follow_up_at IS NULL;

CREATE INDEX idx_leads_created_at
  ON public.leads (created_at ASC, id ASC);

-- Call history retrieval (chronological per lead)
CREATE INDEX idx_call_logs_lead_occurred
  ON public.call_logs (lead_id, occurred_at DESC, created_at DESC);

-- AI suggestion retrieval (latest attempt per call and per lead)
CREATE INDEX idx_ai_suggestions_call_attempt
  ON public.ai_suggestions (call_log_id, attempt_number DESC);

CREATE INDEX idx_ai_suggestions_lead_created
  ON public.ai_suggestions (lead_id, created_at DESC);

-- Auth lockout cleanup / lookups
CREATE INDEX idx_auth_attempts_locked_until
  ON public.auth_attempts (locked_until)
  WHERE locked_until IS NOT NULL;

-- ── 4. Integrity Triggers ────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.set_leads_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_leads_set_updated_at
  BEFORE UPDATE ON public.leads
  FOR EACH ROW
  EXECUTE FUNCTION public.set_leads_updated_at();

-- Guarantee original AI suggestion columns can never be overwritten during review edits.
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
    OR NEW.source_mode IS DISTINCT FROM OLD.source_mode
    OR NEW.model_name IS DISTINCT FROM OLD.model_name
    OR NEW.prompt_version IS DISTINCT FROM OLD.prompt_version
    OR NEW.status IS DISTINCT FROM OLD.status
    OR NEW.error_code IS DISTINCT FROM OLD.error_code
    OR NEW.error_message IS DISTINCT FROM OLD.error_message
    OR NEW.latency_ms IS DISTINCT FROM OLD.latency_ms
    OR NEW.ai_summary IS DISTINCT FROM OLD.ai_summary
    OR NEW.ai_interest_level IS DISTINCT FROM OLD.ai_interest_level
    OR NEW.ai_suggested_action IS DISTINCT FROM OLD.ai_suggested_action
    OR NEW.ai_suggested_follow_up_at IS DISTINCT FROM OLD.ai_suggested_follow_up_at
    OR NEW.ai_follow_up_evidence IS DISTINCT FROM OLD.ai_follow_up_evidence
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

CREATE TRIGGER trg_ai_suggestions_immutable_original
  BEFORE UPDATE ON public.ai_suggestions
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_ai_original_mutation();

-- ── 5. Atomic Call Persistence RPC ───────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.log_call_and_update_lead(
  p_lead_id                 UUID,
  p_client_request_id       UUID,
  p_outcome                 public.call_outcome,
  p_notes                   TEXT,
  p_requested_follow_up_at  TIMESTAMPTZ DEFAULT NULL,
  p_reopen_confirmed        BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_existing_call    public.call_logs%ROWTYPE;
  v_inserted_call    public.call_logs%ROWTYPE;
  v_lead             public.leads%ROWTYPE;
  v_updated_lead     public.leads%ROWTYPE;
  v_notes            TEXT := COALESCE(p_notes, '');
  v_occurred_at      TIMESTAMPTZ;
  v_next_status      public.lead_status;
  v_next_interest    public.interest_level;
  v_next_follow_up   TIMESTAMPTZ;
  v_constraint_name  TEXT;
BEGIN
  IF p_lead_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_LEAD_ID: lead_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_REQUEST_ID: client_request_id is required.'
      USING ERRCODE = '22023';
  END IF;

  IF p_outcome IS NULL THEN
    RAISE EXCEPTION 'INVALID_OUTCOME: call outcome is required.'
      USING ERRCODE = '22023';
  END IF;

  -- Idempotency replay check before locking or inserting
  SELECT * INTO v_existing_call
  FROM public.call_logs
  WHERE client_request_id = p_client_request_id;

  IF FOUND THEN
    IF v_existing_call.lead_id IS DISTINCT FROM p_lead_id
       OR v_existing_call.outcome IS DISTINCT FROM p_outcome
       OR v_existing_call.notes IS DISTINCT FROM v_notes
       OR v_existing_call.requested_follow_up_at IS DISTINCT FROM p_requested_follow_up_at
    THEN
      RAISE EXCEPTION 'IDEMPOTENCY_KEY_MISMATCH: client_request_id was already used with a different call payload.'
        USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_lead
    FROM public.leads
    WHERE id = p_lead_id;

    RETURN pg_catalog.jsonb_build_object(
      'idempotent_replay', TRUE,
      'call_log', pg_catalog.to_jsonb(v_existing_call),
      'lead', pg_catalog.to_jsonb(v_lead)
    );
  END IF;

  -- Validate notes before locking or mutating state
  IF pg_catalog.char_length(v_notes) > 4000 THEN
    RAISE EXCEPTION 'INVALID_NOTES: call notes exceed 4000 characters.'
      USING ERRCODE = '22023';
  END IF;

  IF p_outcome <> 'no_answer'::public.call_outcome
     AND pg_catalog.char_length(pg_catalog.btrim(v_notes)) = 0
  THEN
    RAISE EXCEPTION 'INVALID_NOTES: call notes are required for this outcome.'
      USING ERRCODE = '22023';
  END IF;

  -- Validate static follow-up presence rules before locking
  IF p_outcome = 'not_interested'::public.call_outcome
     AND p_requested_follow_up_at IS NOT NULL
  THEN
    RAISE EXCEPTION 'FOLLOW_UP_NOT_ALLOWED: follow-up cannot be scheduled when marking Not Interested.'
      USING ERRCODE = '22023';
  END IF;

  IF p_outcome = 'call_back'::public.call_outcome
     AND p_requested_follow_up_at IS NULL
  THEN
    RAISE EXCEPTION 'FOLLOW_UP_REQUIRED: Call back outcome requires a future follow-up date and time.'
      USING ERRCODE = '22023';
  END IF;

  -- Lock the target lead row for the remainder of the transaction
  SELECT * INTO v_lead
  FROM public.leads
  WHERE id = p_lead_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LEAD_NOT_FOUND: lead does not exist.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_lead.is_opted_out THEN
    RAISE EXCEPTION 'LEAD_OPTED_OUT: cannot log a call for an opted-out lead.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_lead.status = 'not_interested'::public.lead_status
     AND p_outcome <> 'not_interested'::public.call_outcome
     AND NOT COALESCE(p_reopen_confirmed, FALSE)
  THEN
    RAISE EXCEPTION 'LEAD_NOT_INTERESTED_REOPEN_REQUIRED: explicit confirmation required to reopen a not interested lead.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Capture accurate post-lock server event timestamp shared by call_logs and leads
  v_occurred_at := pg_catalog.clock_timestamp();

  -- Validate follow-up future-time rule against the post-lock server timestamp
  IF p_requested_follow_up_at IS NOT NULL
     AND p_requested_follow_up_at <= v_occurred_at
  THEN
    RAISE EXCEPTION 'FOLLOW_UP_NOT_IN_FUTURE: follow-up date and time must be strictly in the future.'
      USING ERRCODE = '22023';
  END IF;

  -- Compute next lead state matching src/lib/domain/transitions.ts
  v_next_follow_up := CASE
    WHEN p_outcome = 'not_interested'::public.call_outcome THEN NULL
    ELSE p_requested_follow_up_at
  END;

  v_next_interest := CASE
    WHEN p_outcome = 'not_interested'::public.call_outcome THEN NULL
    ELSE v_lead.interest_level
  END;

  v_next_status := CASE
    WHEN p_outcome = 'not_interested'::public.call_outcome THEN 'not_interested'::public.lead_status
    WHEN v_lead.status = 'interested'::public.lead_status THEN 'interested'::public.lead_status
    WHEN p_outcome = 'call_back'::public.call_outcome OR v_next_follow_up IS NOT NULL THEN 'callback_scheduled'::public.lead_status
    WHEN p_outcome = 'answered'::public.call_outcome THEN 'contacted'::public.lead_status
    WHEN v_lead.status = 'contacted'::public.lead_status THEN 'contacted'::public.lead_status
    ELSE 'attempted'::public.lead_status
  END;

  -- Insert call log; handle ONLY the intended client_request_id unique conflict
  BEGIN
    INSERT INTO public.call_logs (
      lead_id,
      client_request_id,
      outcome,
      notes,
      requested_follow_up_at,
      occurred_at
    )
    VALUES (
      p_lead_id,
      p_client_request_id,
      p_outcome,
      v_notes,
      v_next_follow_up,
      v_occurred_at
    )
    RETURNING * INTO v_inserted_call;
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
      IF v_constraint_name <> 'call_logs_client_request_id_unique' THEN
        RAISE;
      END IF;

      SELECT * INTO v_existing_call
      FROM public.call_logs
      WHERE client_request_id = p_client_request_id;

      IF NOT FOUND THEN
        RAISE;
      END IF;

      IF v_existing_call.lead_id IS DISTINCT FROM p_lead_id
         OR v_existing_call.outcome IS DISTINCT FROM p_outcome
         OR v_existing_call.notes IS DISTINCT FROM v_notes
         OR v_existing_call.requested_follow_up_at IS DISTINCT FROM p_requested_follow_up_at
      THEN
        RAISE EXCEPTION 'IDEMPOTENCY_KEY_MISMATCH: client_request_id was already used with a different call payload.'
          USING ERRCODE = '22023';
      END IF;

      SELECT * INTO v_lead
      FROM public.leads
      WHERE id = p_lead_id;

      RETURN pg_catalog.jsonb_build_object(
        'idempotent_replay', TRUE,
        'call_log', pg_catalog.to_jsonb(v_existing_call),
        'lead', pg_catalog.to_jsonb(v_lead)
      );
  END;

  -- Atomically update lead state; never move last_contacted_at / last_call_outcome backwards.
  UPDATE public.leads
  SET
    status = v_next_status,
    interest_level = v_next_interest,
    next_follow_up_at = v_next_follow_up,
    last_contacted_at = CASE
      WHEN v_lead.last_contacted_at IS NULL OR v_occurred_at >= v_lead.last_contacted_at
        THEN v_occurred_at
      ELSE v_lead.last_contacted_at
    END,
    last_call_outcome = CASE
      WHEN v_lead.last_contacted_at IS NULL OR v_occurred_at >= v_lead.last_contacted_at
        THEN p_outcome
      ELSE v_lead.last_call_outcome
    END,
    call_attempt_count = call_attempt_count + 1
  WHERE id = p_lead_id
  RETURNING * INTO v_updated_lead;

  RETURN pg_catalog.jsonb_build_object(
    'idempotent_replay', FALSE,
    'call_log', pg_catalog.to_jsonb(v_inserted_call),
    'lead', pg_catalog.to_jsonb(v_updated_lead)
  );
END;
$$;

-- ── 6. Row Level Security & Explicit Least-Privilege Grants ──────────────────

ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_attempts ENABLE ROW LEVEL SECURITY;

-- Zero permissive policies created for anon or authenticated (default deny-all).

-- Explicitly revoke public/client access as defense-in-depth.
REVOKE ALL ON TABLE public.leads FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.call_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.ai_suggestions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.auth_attempts FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.set_leads_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_ai_original_mutation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.log_call_and_update_lead(
  UUID, UUID, public.call_outcome, TEXT, TIMESTAMPTZ, BOOLEAN
) FROM PUBLIC, anon, authenticated;

-- Explicit grants for server-side service_role (automatic table grants disabled).
GRANT USAGE ON SCHEMA public TO service_role;

GRANT SELECT, INSERT, UPDATE ON TABLE public.leads TO service_role;
GRANT SELECT, INSERT ON TABLE public.call_logs TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_suggestions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.auth_attempts TO service_role;

GRANT EXECUTE ON FUNCTION public.log_call_and_update_lead(
  UUID, UUID, public.call_outcome, TEXT, TIMESTAMPTZ, BOOLEAN
) TO service_role;
