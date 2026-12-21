# CallDesk — Requirements Traceability Matrix

**Project:** CallDesk — Smart Lead Queue (Finequs AI Engineer Internship Challenge)  
**Document Status:** Revision 2 — updated per architecture review (no application code written yet)  
**Evaluation Weights:** Working core & reliability (35%) · Product judgement & usability (25%) · Engineering quality & security (20%) · AI integration & reasoning (10%) · Clarity & ownership (10%)

> **Original Assignment PDF Status:** **Cross-checked against the exact 3-page Finequs Engineering Internship Challenge PDF** supplied directly in this conversation (`01 / 03` The opportunity, `02 / 03` What to build, `03 / 03` Ground rules and submission) on `2026-12-21`. *(Note: the PDF was attached in chat rather than saved in `docs/Finequs-Internship-Challenge-Updated.pdf`.)* All requirements below reconcile the PDF verbatim with the Master Project Brief and Revision 2 engineering decisions.

## Priority Definitions

- **P0 (Mandatory):** Explicit Finequs assignment requirements, four mandatory demonstrations, persistent storage, PIN & server-side endpoint protection, API/Gemini failure handling, and submission requirements.
- **P1 (Optional Enhancement):** Helpful filters, secondary overview counters, extra auth UX, DB-backed brute-force throttling, extra audit tooltips, and convenience features. Built **only** after all P0 items pass within the 6–8 hour budget.

---

## 1. Explicit Assignment Requirements (P0)

### 1.1 Lead Management

| Req ID | Requirement | Priority | Implementation Surface | Verification Method |
| --- | --- | --- | --- | --- |
| LM-01 | Seed at least 30 fictional leads (target 35) | P0 | `scripts/seed.ts`, `src/lib/db/seed-data.ts`, Supabase `leads` table (35 leads, relative UTC timestamps anchored at seed time) | Run `npm run db:seed` twice; verify idempotency, row count = 35, and bucket counts (21 actionable / 8 upcoming / 6 excluded) |
| LM-02 | Display customer name | P0 | `leads.customer_name`, `GET /api/workspace`, `GET /api/leads/[id]`, `LeadTable`, `NextCallQueue`, `LeadDrawer` | API response check + UI render check |
| LM-03 | Display synthetic masked phone number (never store or generate real phone numbers) | P0 | `leads.phone_masked` (`+91 XXXXX 0101` .. `+91 XXXXX 0135`, CHECK `^\+91 XXXXX [0-9]{4}$`). No `phone_e164` column exists | Schema review + verify API JSON & DOM contain only synthetic masked values |
| LM-04 | Display requested loan amount in INR (informational only; never used in ranking) | P0 | `leads.requested_amount_inr` (`BIGINT` whole rupees), `src/lib/domain/format.ts` (`Intl.NumberFormat('en-IN')`, `tabular-nums`) | Unit test for INR formatting (`₹1,50,000`, `₹12,50,000`); ranking unit test proves amount never affects order |
| LM-05 | Display lead source | P0 | `leads.source` enum (`website_form`, `partner_referral`, `inbound_missed_call`, `social_campaign`, `existing_customer`, `branch_walk_in`) + label map | API check + UI badge check |
| LM-06 | Display current status | P0 | `leads.status` enum (`new`, `attempted`, `contacted`, `callback_scheduled`, `interested`, `not_interested`) + `StatusBadge` | Transition unit test + UI check |
| LM-07 | Display scheduled follow-up date/time (IST) | P0 | `leads.next_follow_up_at` (`TIMESTAMPTZ` UTC in DB), `src/lib/domain/time.ts` (`Asia/Kolkata` display/input) | Unit test across UTC/IST midnight (`18:30Z` = `00:00+05:30` next day) |
| LM-08 | Searchable and usable lead management | P0 | Search input (matches customer name, source label, last 4 masked digits) + core bucket tabs (`All`, `Actionable`, `Upcoming`, `Excluded`) & status filter | Manual & query-filter check against Supabase data |
| LM-09 | Separate lead status, interest level, call outcome, callback schedule, and opt-out | P0 | Distinct columns: `leads.status`, `leads.interest_level`, `call_logs.outcome`, `leads.next_follow_up_at`, `leads.is_opted_out` | Schema review + test confirming `not_interested` clears active `interest_level` and `next_follow_up_at` while preserving history |

### 1.2 Call Logging

| Req ID | Requirement | Priority | Implementation Surface | Verification Method |
| --- | --- | --- | --- | --- |
| CL-01 | Support exact four outcomes: `Answered`, `No answer`, `Call back`, `Not interested` | P0 | DB enum `call_outcome` (`answered`, `no_answer`, `call_back`, `not_interested`), Zod enum, segmented control in `CallLogForm` | Zod test rejecting invalid outcomes + DB enum check + UI check |
| CL-02 | Enter rough call notes (blank allowed **only** for `No answer`; meaningful notes required otherwise) | P0 | `call_logs.notes`, client + Zod check + DB CHECK `outcome = 'no_answer' OR char_length(btrim(notes)) > 0` | Unit & API tests: blank `no_answer` succeeds (`201`); blank `answered`/`call_back`/`not_interested` rejected (`400`) |
| CL-03 | Schedule future follow-up date/time when applicable (IST input → UTC storage) | P0 | `CallLogForm` IST datetime picker; `call_back` **requires** `followUpAtUtc > nowUtc`; `answered`/`no_answer` accept optional future follow-up; `not_interested` disables/clears it | Unit test for IST→UTC + API & DB CHECK rejecting missing or past follow-up on `call_back` |
| CL-04 | Save call history durably, atomically, and idempotently | P0 | `call_logs` (`client_request_id UUID UNIQUE`) + Supabase RPC `log_call_and_update_lead` | Retry same `client_request_id` returns existing row (`200`, no duplicate); call log and lead update commit together |
| CL-05 | Completed attempt consumes old overdue callback timestamp | P0 | `src/lib/domain/transitions.ts` + RPC: `no_answer` and `answered` **clear** old `next_follow_up_at` unless a new future follow-up is supplied; `no_answer` moves `new`/`attempted`/`callback_scheduled` → `attempted` | Unit tests for `no_answer` and `answered` on overdue `callback_scheduled` leads (both with and without new follow-up) |
| CL-06 | Review previous interactions chronologically | P0 | `GET /api/leads/[id]` returns `callLogs` ordered `occurred_at DESC, created_at DESC` → `CallHistoryTimeline` | Inspect seeded multi-call lead + add new call and verify order |
| CL-07 | See updated lead information after page refresh | P0 | Server fetch from Supabase on reload (`GET /api/workspace`, `GET /api/leads/[id]`) | Log call → hard-refresh browser → verify status, follow-up, queue position, and history persist |

### 1.3 Gemini AI Assistance

| Req ID | Requirement | Priority | Implementation Surface | Verification Method |
| --- | --- | --- | --- | --- |
| AI-01 | Generate one-line call summary | P0 | `src/lib/ai/gemini.ts` (`@google/genai`), `ai_suggestions.ai_summary` | Unit test (mocked SDK) + live Gemini smoke test (when key provided) |
| AI-02 | Generate interest level (`hot`, `warm`, `cold`) | P0 | `GeminiSuggestionSchema.interest_level`, `ai_suggestions.ai_interest_level` | Zod schema test + UI edit test |
| AI-03 | Generate suggested next action | P0 | `GeminiSuggestionSchema.suggested_next_action`, `ai_suggestions.ai_suggested_action` | Unit test + live Gemini smoke test |
| AI-04 | Suggest follow-up date/time **only** when explicitly supported with a concrete date and time | P0 | System prompt + `ai_follow_up_source_phrase` + `src/lib/ai/grounding.ts`. Ambiguous phrases (`"call sometime next week"`, `"tomorrow morning"`, `"Friday morning"`) **must return `null`** timestamp; source phrase is displayed for caller review | Unit tests covering: (a) explicit `"tomorrow at 4 PM IST"`, (b) `"call sometime next week"` → `null`, (c) `"tomorrow morning"` → `null` timestamp (phrase shown), (d) ungrounded phrase dropped, (e) past timestamp dropped |
| AI-05 | Never invent facts; use only supplied notes and minimal non-PII lead context | P0 | `src/lib/ai/prompt.ts` (first name, loan amount, source, status, attempt count, outcome, notes, `occurred_at_ist`; no phone value) | Inspect serialized prompt payload + qualitative check on test notes |
| AI-06 | Structured, validated JSON output | P0 | `responseMimeType: "application/json"`, `responseSchema`, strict `zod.safeParse()` | Unit tests for malformed JSON, truncated output, missing fields, invalid ISO datetime |
| AI-07 | Allow caller to review and edit every suggestion field | P0 | `AiAssistancePanel` editable fields + `PATCH /api/ai-suggestions/[id]/review` | Demo #3 walkthrough + check `was_edited = true` |
| AI-08 | Never automatically update official lead status or schedule an unapproved follow-up | P0 | `PATCH /api/ai-suggestions/[id]/review` never writes `leads.status` or `leads.is_opted_out`; applying `interest_level` or `next_follow_up_at` requires explicit unchecked opt-in toggles (and is blocked on `not_interested` / opted-out leads) | Test asserting `leads.status` and `leads.next_follow_up_at` stay unchanged on AI generation and on default approval |
| AI-09 | Persist original AI suggestion and caller-approved version separately | P0 | Immutable `ai_*` columns + separate `reviewed_*` columns + `was_edited` + `review_status` in `ai_suggestions` | DB inspection + refresh test after editing (Demo #3) |
| AI-10 | Clearly identify mock AI mode (never silently fall back on Gemini failure) | P0 | Explicit `AI_MODE=mock` only; `source_mode = 'mock'` stored in DB; amber header badge & inline banner inside `AiAssistancePanel` | Run in `AI_MODE=mock`, inspect UI badges & DB row; verify `AI_MODE=gemini` error does not return mock data |
| AI-11 | AI unavailable when call notes are empty | P0 | UI disables AI button when `notes` is blank; `POST /api/calls/[callId]/ai-assist` returns `422 EMPTY_NOTES` without calling Gemini | Blank `no_answer` call test confirms button disabled & endpoint returns `422` |
| AI-12 | Verify configured `GEMINI_MODEL` via actual API smoke test | P0 | Configurable `GEMINI_MODEL` env var; smoke-test checklist before claiming live Gemini works | Document exact smoke-test result (or clearly mark unverified if key not yet supplied) |

### 1.4 Next-Call Prioritisation

| Req ID | Requirement | Priority | Implementation Surface | Verification Method |
| --- | --- | --- | --- | --- |
| RQ-01 | Deterministic ranking with injectable current time (`nowUtc`) | P0 | Pure `rankLeads(leads, nowUtc)` in `src/lib/domain/ranking.ts` (zero internal `Date.now()` / `new Date()`) | Vitest tests with fixed `nowUtc` + repeat-run equality |
| RQ-02 | Loan amount must **NOT** affect ranking priority | P0 | `requested_amount_inr` excluded from every tier comparator and explanation | Unit test: identical-tier ₹1.5L older lead outranks ₹45L newer lead |
| RQ-03 | Tier 1: Overdue & due-now callbacks (exact boundary, no grace period) | P0 | `< nowUtc` overdue, `=== nowUtc` due now. Sort: `next_follow_up_at ASC`, `created_at ASC`, `id ASC` | Unit tests at `now - 1ms`, `now`, `now + 1ms` + tie-breaks |
| RQ-04 | Tier 2: Interested leads (`hot` before `warm`, longest waiting, oldest lead, UUID) | P0 | `next_follow_up_at IS NULL` & (`status = 'interested'` or `interest_level IN ('hot','warm')`). Sort: `hot` > `warm` > unrated-interested, `last_contacted_at ASC` (`null` first), `created_at ASC`, `id ASC` | Unit tests for hot vs warm, null vs recent `last_contacted_at`, `created_at`, `id` |
| RQ-05 | Tier 3: New leads (FIFO: oldest created first, UUID) | P0 | `next_follow_up_at IS NULL`, `status = 'new'`, `interest_level IS NULL`. Sort: `created_at ASC`, `id ASC` | Unit test verifying FIFO regardless of loan amount |
| RQ-06 | Tier 4: Other eligible leads (longest waiting, oldest lead, UUID) | P0 | Remaining eligible (`attempted`, `contacted`, or `cold` with `next_follow_up_at IS NULL`). Sort: `last_contacted_at ASC` (`null` first), `created_at ASC`, `id ASC` | Unit test |
| RQ-07 | Exclude `not_interested` and `opted_out` before ranking | P0 | Hard filter (`is_opted_out` checked first, then `status === 'not_interested'`) → `excluded` array with reason | Unit test for opted-out + overdue + hot lead + Demo #2 |
| RQ-08 | Keep future callbacks distinguishable from due calls | P0 | `next_follow_up_at > nowUtc` → separate `upcoming` bucket (`next_follow_up_at ASC`, `created_at ASC`, `id ASC`), rendered in dedicated **"Scheduled Later"** section | Unit test + UI check |
| RQ-09 | Explain why each lead appears (or is excluded) using actual comparison rules, **and explain how ties are handled** (PDF p. 2) | P0 | `primaryReason`, `secondarySignals[]`, `exclusionReason` in UI (never cites loan amount) + concise tie-breaking summary in UI legend/info disclosure & README short note | Unit test asserting explanation text + UI & README check covering exact tie-break order |

---

## 2. Mandatory Demonstrations (P0)

| Demo ID | Scenario | Priority | Pass Criteria |
| --- | --- | --- | --- |
| DEMO-01 | An overdue callback | P0 | Seeded overdue callback appears `#1` with `"Overdue by ..."` IST label; logging `No answer` or `Answered` clears the old overdue time (or logging `Call back` moves it to Upcoming); persists across hard refresh |
| DEMO-02 | A not-interested lead excluded from recommendations | P0 | Seeded `not_interested` leads (4) and `opted_out` leads (2) absent from Actionable Queue and Upcoming Callbacks; visible in Lead Table under `All`/`Excluded` with explicit exclusion reason and **no contradictory `hot`/`warm` badge** |
| DEMO-03 | An AI suggestion edited by the caller | P0 | Log call with explicit date/time note → generate AI suggestion → edit fields → approve → hard refresh → confirm `ai_*` retains original, `reviewed_*` stores edits (`was_edited = true`), and `leads.status` was not changed by AI |
| DEMO-04 | An API failure that does not lose previously entered and saved call notes | P0 | Save call first → confirm in history & after refresh → trigger Gemini failure (invalid key, or dev/test-only failure simulation) → verify error banner + `Retry AI Analysis` + `ai_suggestions.status = 'failed'` + saved call note intact after refresh → retry creates attempt #2 without duplicating call |

---

## 3. Reliability, Security & Database Integrity (P0)

| Req ID | Requirement | Priority | Implementation Surface | Verification Method |
| --- | --- | --- | --- | --- |
| RL-01 | Save call notes and outcomes before requesting Gemini | P0 | Sequential calls: `POST /api/leads/[id]/calls` → `POST /api/calls/[callId]/ai-assist` | DevTools network sequence + Demo #4 |
| RL-02 | Gemini failure never deletes or invalidates saved call | P0 | Independent `ai_suggestions` table; AI route never writes `call_logs` or `leads` | Unit + integration check |
| RL-03 | Handle quota, network, timeout, invalid JSON, incomplete response | P0 | Typed error mapper + 12s `AbortController` + Zod validation + `ai_suggestions.status = 'failed'` | Unit tests for each error class |
| RL-04 | Call-save failure retains unsaved draft + explicit Retry | P0 | `CallLogForm` keeps inputs + `clientRequestId` on error | Simulate failed `POST /calls` → verify text retained → retry succeeds once |
| RL-05 | Database integrity constraints | P0 | CHECK constraints: `callback_scheduled` → non-null `next_follow_up_at`; `not_interested` → null `next_follow_up_at` AND null `interest_level`; `opted_out` → null `next_follow_up_at`; `call_back` → future `requested_follow_up_at`; blank notes only for `no_answer` | Verify each constraint rejects invalid SQL / API inputs |
| SC-01 | Single shared PIN, no sign-up, server-verified | P0 | `POST /api/auth/login`, SHA-256 + `crypto.timingSafeEqual` against `APP_PIN`, no registration route | Auth test + verify `/signup` returns 404 |
| SC-02 | Signed HTTP-only cookie, `Secure` in prod, expiration | P0 | Web Crypto HMAC-SHA256 cookie (`__Host-calldesk_session` in prod, `calldesk_session` in local HTTP), `HttpOnly`, `SameSite=Lax`, 8h TTL | Inspect `Set-Cookie` + tampered/expired cookie returns `401` |
| SC-03 | Protected pages and data endpoints | P0 | Next.js `middleware.ts` / `proxy.ts` + defense-in-depth `requireSession()` in every protected Route Handler & Server Component | Unauthenticated requests to `/` and every `/api/*` data route return redirect / `401` |
| SC-04 | No secrets in client code or Git; server-only Supabase & Gemini | P0 | `import 'server-only'`, zero `NEXT_PUBLIC_*` secrets, `.gitignore` excludes `.env*` (except `.env.example`), scan `.next/static` after build | Grep `.next/static` for secret names/values + `git status` check |
| SC-05 | Supabase RLS restrictions | P0 | RLS enabled on all tables with zero permissive `anon`/`authenticated` policies; server uses `SUPABASE_SERVICE_ROLE_KEY` exclusively | SQL review + verify anon key cannot read rows |
| SC-06 | Dev/test-only AI failure simulation guard | P0 | Simulation header rejected completely when `NODE_ENV === 'production'` or `VERCEL === '1'` or flag ≠ `'true'` | Unit test asserting prod environment ignores header |

---

## 4. Core UI Requirements (P0)

| Req ID | Requirement | Priority | Planned Component |
| --- | --- | --- | --- |
| UX-01 | Refined light-theme fintech SaaS aesthetic (navy `#0F172A`, subtle blue `#1D4ED8`, `#F8FAFC` canvas, `#FFFFFF` surfaces, `Inter` + `tabular-nums`, no excessive gradients/charts) | P0 | `globals.css`, `layout.tsx` |
| UX-02 | Minimal PIN login screen | P0 | `/login`, `LoginCard` |
| UX-03 | Application header (brand, IST clock, explicit `Mock AI` badge when active, refresh, sign out) | P0 | `WorkspaceHeader` |
| UX-04 | Clear daily lead overview strip (core counts: overdue, upcoming today, actionable, excluded) | P0 | `DailyOverviewStrip` |
| UX-05 | Next-best-call queue + separate Upcoming Callbacks section | P0 | `NextCallQueue`, `UpcomingCallbacksSection` |
| UX-06 | Today's lead table with search & core filtering | P0 | `LeadTableToolbar`, `LeadTable` |
| UX-07 | Side drawer with lead controls, call log form, AI assistance panel, and chronological history (no multi-page navigation; no contradictory active `hot`/`warm` badge on `not_interested` leads) | P0 | `LeadDrawer`, `LeadControlBar`, `CallLogForm`, `AiAssistancePanel`, `CallHistoryTimeline` |
| UX-08 | Responsive on ordinary laptop displays (`1280×720`, `1440×900`) | P0 | Early UI milestone (Phase 2) visual check |

---

## 5. Submission Requirements (P0 — Verified Against PDF p. 3)

| Req ID | Requirement (Verbatim Scope from PDF p. 3) | Priority | Planned Deliverable | Status |
| --- | --- | --- | --- | --- |
| SUB-01 | **Live demo link and PIN** — provide working demo and **share the PIN privately** (never commit PIN in Git/README). If hosting is blocked, provide local run instructions + short walkthrough video instead | P0 | Deployed Vercel URL (with Supabase + env vars) + private PIN handoff note; fallback local run instructions if hosting blocked | Ready for Phase 6 |
| SUB-02 | **GitHub repository** — public with synthetic data only (or private with reviewer access), setup instructions, **env variable names (no secrets)**, and **any known limitations** | P0 | Clean repo, `README.md`, `.env.example`, `.gitignore`, verified secret scan on `.next/static` & Git history | Ready for Phase 6 |
| SUB-03 | **Short note (1–2 pages or README section)** covering all 6 required topics: (1) ranking logic & tie handling, (2) architecture with a simple diagram, (3) AI integration & failure handling, (4) trade-offs, (5) AI tools used, (6) what you would improve next | P0 | Dedicated section in `README.md` (with Mermaid architecture diagram) or `docs/submission-note.md` | Ready for Phase 6 |
| SUB-04 | **AI coding tools disclosure** — disclose use of AI coding tools and be ready to explain key decisions, logic, and code (individual assessment) | P0 | Explicit disclosure inside `SUB-03` short note / `README.md` | Ready for Phase 6 |
| SUB-05 | **Mock AI / quota-block documentation** — if Gemini access is blocked by quotas or account restrictions, document the issue and use a clearly labelled mock AI response | P0 | `AI_MODE=mock` badge + explicit note in `README.md` only if live Gemini is blocked | Ready for Phase 4 & 6 |

---

## 6. Optional Engineering Improvements (P1 — Pick At Most One per PDF p. 2)

> **PDF Guidance (p. 2):** *"Your call: the UI, ranking logic, technology and **one optional improvement**."* Rather than building all items below, select **one** highest-value improvement if P0 finishes early (recommended candidate: **OPT-06 — Original AI vs Caller-Edited comparison readout** or **OPT-03 — Inline `401` re-auth modal preserving unsaved drafts**), and list the rest under *"What I would improve next"* in the submission note (`SUB-03`).

| Req ID | Feature | Priority | Notes / Reason It Is P1 |
| --- | --- | --- | --- |
| OPT-01 | Optional extra filters (Source dropdown, Interest dropdown) & click-to-filter KPI tiles | P1 | Search + bucket/status filter covers P0 usability |
| OPT-02 | Extra overview metric (`Calls Logged Today`) | P1 | Nice daily context, not explicitly required |
| OPT-03 | Inline `401` PIN re-auth modal (`ReauthModal`) preserving unsaved call draft on session expiry | P1 | Strong reliability candidate; P0 fallback keeps draft in memory and shows clear re-login prompt |
| OPT-04 | DB-backed `auth_attempts` table (5 fails / 15 min → `429`) | P1 | Strengthens single-PIN brute-force protection across serverless instances |
| OPT-05 | Explicit `Origin`/`Host` CSRF check & security headers (`next.config.ts`) | P1 | Defense-in-depth alongside `SameSite=Lax` (headers are quick to add in Phase 5) |
| OPT-06 | Collapsible `"Original AI vs Edited"` comparison view & URL `?lead=<id>` drawer persistence | P1 | Directly reinforces Demo #3 transparency; simple `"Original AI output"` readout satisfies P0 |
| OPT-07 | Tie-break explanation tooltip (`tieBreakNote`) | P1 | Extra polish; primary reason + UI tie-break summary covers P0 |
| OPT-08 | `beforeunload` warning for dirty unsaved call notes | P1 | Small convenience safeguard |

---

## 7. Explicitly Out of Scope (Not Implemented)

- Actual telephone calling, telephony integration, or click-to-dial
- Audio recording, speech-to-text, or automatic call transcription
- Multiple user roles, RBAC, sign-up, or registration
- Loan processing, underwriting, EMI, or eligibility calculations
- Multi-step AI agents, RAG, or vector databases
- Unrelated analytics dashboards or charts
- Creating or deleting leads in v1 (35 seeded leads + manage/search/log)
- Local JSON database fallback / dual-backend repository abstraction
- Full/real customer phone numbers (`phone_e164`)
