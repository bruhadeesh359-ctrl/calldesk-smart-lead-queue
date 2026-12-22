# CallDesk — Smart Lead Queue

**An AI-assisted telecaller workspace for prioritising leads, logging call outcomes, managing follow-ups, and reviewing grounded AI suggestions.**

> Built for the Finequs AI Engineer Internship Challenge. CallDesk focuses on one telecaller and one reliable workflow: know who to call next, record what happened, and preserve the context for the next interaction.

**Demo:**  
**Reviewer access:** A single shared PIN is used. The PIN will be shared privately with reviewers and is not published in this repository.

---

## Overview

Telecallers often work from long lead lists with scattered notes and missed follow-ups. CallDesk brings the daily queue, call logging, interaction history, and AI-assisted note review into one focused workspace.

The application uses synthetic lead data only. Phone numbers are masked fictional values; it does not store or expose real customer phone numbers.

## Features

- **Prioritised call queue:** surfaces overdue callbacks and eligible interested leads, with a short reason for each ranking decision.
- **Lead workspace:** shows lead name, masked phone, requested amount in INR, source, status, and scheduled follow-up.
- **Call logging:** supports `answered`, `no_answer`, `call_back`, and `not_interested`, with notes and follow-up date/time where applicable.
- **Persistent history:** stores call outcomes and lead changes in Supabase so they remain available after refresh.
- **PIN-protected access:** one shared workspace PIN, signed sessions, and server-side route protection; there is no sign-up flow.
- **Grounded Gemini assistance:** generates a concise summary, an interest assessment, supporting evidence, and a suggested next action or follow-up when the notes support it.
- **Human review:** callers can edit, approve, or dismiss suggestions. Original AI output and caller-reviewed values are stored separately.
- **Failure-safe interactions:** call drafts are retained after failed requests, and idempotency keys protect retries from duplicate call records.
- **Responsive interface:** a light fintech-style workspace with a lead drawer and AI review panel.

## Technology

| Area | Technology |
|---|---|
| Application | Next.js App Router, React, TypeScript |
| Styling and UI | Tailwind CSS and the CallDesk design system |
| Validation | Zod |
| Database | Supabase PostgreSQL |
| Server-side data access | `@supabase/supabase-js` with a server-only client |
| AI | Google Gemini Developer API via `@google/genai` |
| Automated tests | Vitest |
| Hosting target | Vercel (deployment pending) |

## Architecture

The browser communicates with protected Next.js route handlers. Authentication, business rules, ranking, AI orchestration, and privileged database access remain on the server.

```mermaid
flowchart TD
    UI[Browser UI<br/>Workspace · Lead Drawer · AI Review]
    Proxy[Next.js Proxy and Session Checks]
    API[Protected App Router APIs]
    Domain[Domain Services<br/>Ranking · Transitions · Time · Validation]
    Auth[Authentication Services<br/>PIN · Signed Session · Request Security]
    DBClient[Server-only Supabase Client]
    PG[(Supabase PostgreSQL<br/>leads · call_logs · ai_suggestions · auth_attempts)]
    RPC[Database RPCs<br/>Atomic Call Logging · AI Review Save]
    AI[Server-only Gemini Service<br/>Structured Output · Grounding Checks]
    Gemini[Gemini Developer API]

    UI --> Proxy --> API
    API --> Auth
    API --> Domain
    API --> DBClient --> PG
    API --> AI --> Gemini
    API --> RPC
    RPC --> PG
```

### Main data flows

1. **Workspace load:** the authenticated page/API retrieves selected lead fields from Supabase, validates mapped records, and applies the deterministic ranking engine.
2. **Call logging:** the browser submits a validated outcome and notes. The server calls `log_call_and_update_lead`, which writes the call record and applies the lead transition atomically.
3. **AI preview:** the server retrieves the selected call context, sends only the minimum required fields to Gemini, validates structured output, and checks evidence against the original notes. A signed, short-lived preview token binds the original AI result to the lead, call, and authenticated session.
4. **Human review:** the caller edits, approves, or dismisses the preview. The server verifies the token and submits original and reviewed values to `save_reviewed_ai_suggestion`. PostgreSQL derives the accepted/edited state and handles idempotent retries.

## Lead ranking

Ranking is performed by a pure domain function using an injected current timestamp. This makes results deterministic in tests and avoids hidden clock dependencies.

The queue follows these rules:

1. **Exclude first:** opted-out leads and leads with `not_interested` status are removed from actionable ranking.
2. **Overdue or due callbacks:** eligible callbacks at or before the current time receive the highest priority. Earlier scheduled times come first.
3. **Interested leads:** eligible interested leads are prioritised using the recorded interest level (`hot` before `warm`, followed by other eligible interested leads) and waiting time.
4. **New leads:** leads with no scheduled callback are handled FIFO by creation time.
5. **Other eligible active leads:** remaining eligible leads are ordered by waiting time and age.
6. **Upcoming callbacks:** future callbacks are displayed separately rather than mixed into the calls that are due now.

Tie-breaking is deterministic: the relevant scheduled/contact timestamp is compared first, followed by lead creation time and the lead UUID. Loan amount is informational only and is **never** used in ranking or tie-breaking. The UI displays a concise reason for a lead's position or exclusion.

## Call logging and persistence

The four supported call outcomes are:

- `answered`
- `no_answer`
- `call_back`
- `not_interested`

Call notes are required for outcomes other than `no_answer`. A `call_back` requires a valid future follow-up date/time. The UI accepts follow-up times in `Asia/Kolkata` and the database stores timestamps as UTC.

Call logging uses the `log_call_and_update_lead` PostgreSQL RPC. A client request ID makes retries idempotent: replaying the same request does not create another call record, while reusing the key with a different payload is rejected. Call history is retained independently of later AI generation failures.

Lead status, interest level, call outcome, callback schedule, and opt-out state are separate concepts. AI suggestions do not automatically change official lead status or schedule a callback.

## Gemini AI and human review

The application uses the Gemini Developer API through the server-side `@google/genai` SDK. The model is configured with `GEMINI_MODEL`; the current demo configuration uses `gemini-4-hydrogen`.

The AI service requests structured output and validates it with Zod before returning a preview. It can provide:

- A one-line call summary.
- `hot`, `warm`, or `cold` interest when supported by the notes, otherwise `insufficient_evidence`.
- An evidence phrase from the original notes.
- A suggested next action when supported.
- A suggested follow-up timestamp only when the notes provide a sufficiently clear date and time.

The prompt treats call notes as untrusted input. The service does not send full phone numbers, loan amounts, session data, or database credentials to Gemini. Evidence is checked against the supplied notes. Ambiguous phrases such as “later today” or “tomorrow afternoon” are not converted into invented clock times.

The caller remains in control:

- The original AI result is retained in immutable `ai_*` fields.
- Caller-approved or edited values are stored separately in `reviewed_*` fields.
- Review states distinguish pending, accepted, edited, and dismissed suggestions.
- A signed preview token binds the original response to the relevant lead, call, and session.
- The database RPC enforces idempotent saves and derives whether a suggestion was edited.

`AI_MODE=gemini` does not silently fall back to mock output when Gemini fails. Mock mode is explicit (`AI_MODE=mock`) and mock suggestions are labelled in the UI. The application handles provider errors, quota responses, timeouts, blocked/empty responses, malformed JSON, and grounding failures without deleting saved call notes.

## Security and privacy

- One shared PIN is verified server-side; there is no public sign-up or registration endpoint.
- Sessions are HMAC-SHA256 signed and held in `HttpOnly` cookies. Production cookies use `Secure`, `SameSite=Lax`, and the `__Host-` prefix.
- Protected pages and API routes independently verify the session. Mutation endpoints validate request origin and JSON content type where applicable.
- Supabase privileged access and the Gemini API key are server-only. Secret variables must never use the `NEXT_PUBLIC_` prefix.
- Row Level Security is enabled on the application tables. Privileged database functions use `SECURITY INVOKER`, an empty search path, and restricted execution grants.
- Original AI audit fields are protected by a database trigger; AI review operations do not update lead status or callback fields.
- The dataset contains synthetic records and masked fictional phone values only. Do not add real borrower records or confidential company data.

## Local setup

### Prerequisites

- Node.js compatible with the project and npm.
- A Supabase project.
- A Gemini Developer API key for live Gemini mode. Explicit mock mode can be used for local UI/testing when configured.

### 1. Clone and install

```bash
git clone <YOUR_GITHUB_REPOSITORY_URL>
cd calldesk-smart-lead-queue
npm ci
```

### 2. Configure environment variables

Create a local environment file from the example:

```bash
cp .env.example .env.local
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env.local
```

Fill in the values locally. Never commit `.env.local` or paste secret values into issue trackers, logs, or screenshots.

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SECRET_KEY` | Server-side Supabase secret key |
| `APP_PIN` | Shared telecaller/reviewer PIN |
| `SESSION_SECRET` | Random signing secret for sessions and domain-separated preview tokens (at least 32 characters) |
| `GEMINI_API_KEY` | Gemini Developer API key; required for live Gemini mode |
| `GEMINI_MODEL` | Gemini model ID; demo configuration: `gemini-4-hydrogen` |
| `AI_MODE` | `gemini` or explicitly labelled `mock` |
| `GEMINI_TIMEOUT_MS` | Gemini request timeout in milliseconds; the application currently permits up to `25000` |
| `SESSION_TTL_HOURS` | Optional session lifetime; default is 8 hours and the accepted range is 1–24 |
| `APP_TIMEZONE` | Optional application timezone; default is `Asia/Kolkata` |
| `ENABLE_AI_FAILURE_SIMULATION` | Optional development/test failure simulation flag; disabled in production |

Use `.env.example` and `src/lib/env.ts` as the source of truth if configuration names or defaults change. `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY`, `APP_PIN`, and `SESSION_SECRET` are confidential server-side values.

### 3. Set up the database

For a **new** Supabase project, apply the SQL migrations in order using the project's SQL Editor or the repository's configured migration workflow:

1. `supabase/migrations/0001_init.sql`
2. `supabase/migrations/0002_ai_review_fields.sql`

Then run the seed validation and seed script:

```bash
npm run db:seed -- --dry-run
npm run db:seed
```

The seed data is synthetic and the seed script is designed to be idempotent. Review the script and target database before running it. **For an already provisioned CallDesk demo database, both migrations have already been applied and the demo dataset is already populated: do not rerun the migrations or seed as part of normal startup.**

### 4. Start the application

```bash
npm run dev
```

Open `http://localhost:3000` and sign in using the locally configured `APP_PIN`.

## Useful commands

```bash
npm run dev          # Start the local development server
npm run build        # Create a production build
npm run start        # Run the production build locally
npm run lint         # Run ESLint
npm run typecheck    # Run TypeScript checks
npm run test         # Run the Vitest suite
npm run test:watch   # Run Vitest in watch mode
npm run db:seed -- --dry-run  # Validate seed data without database writes
npm run db:seed      # Seed the configured Supabase database
```

## Finequs acceptance scenarios

The project is designed to demonstrate the four scenarios listed in the challenge:

1. **Overdue callback:** open the workspace and show an overdue callback at the top of the actionable queue, with the ranking reason visible. Record the outcome and verify that the callback/lead state persists after refresh.
2. **Not-interested lead:** find a `not_interested` lead and show that it is excluded from actionable and upcoming recommendations, while its exclusion reason remains visible in the lead list.
3. **AI suggestion corrected by the caller:** open a lead with saved call notes, generate a Gemini suggestion, edit at least one field, approve it, refresh, and show the original AI values separately from the reviewed values.
4. **API failure without lost notes:** enter and save a call first. Simulate or encounter a subsequent API failure and show that the saved call history remains intact and unsaved form drafts are preserved for retry.

Use synthetic data only. Do not place actual calls.

## Known limitations and trade-offs

The current implementation is an assessment-focused single-telecaller MVP, not a general multi-tenant lending platform. Known limitations include:

- Login attempt counters use a read-modify-upsert flow; simultaneous failed logins can race. An atomic database increment would strengthen this.
- Session logout clears the browser cookie, but a previously copied signed token remains valid until expiry. There is no per-session server-side revocation store.
- Outside Vercel, untrusted forwarding headers are ignored; without a configured trusted proxy, clients share a fallback rate-limit bucket.
- Direct live probes using `anon` and `authenticated` JWTs, and catalog-level role/grant verification, remain additional database security checks. Application table RLS and function grants were reviewed and checked during development.
- Gemini response latency can vary. The application uses a configurable timeout and preserves saved call notes when generation fails.
- The lead table currently renders the filtered dataset without pagination or virtualisation. This is suitable for the seeded assessment dataset but should be revisited for thousands of leads.
- The lead drawer does not yet provide a complete keyboard focus trap.
- The earlier empty Gemini response was instrumented with non-sensitive diagnostics; its exact live finish reason/token cause has not yet been captured in a subsequent diagnostic request.

## AI tools and development disclosure

AI-assisted development tools were used for planning, implementation assistance, debugging, test design, and code review. These included **ChatGPT** and **Google Antigravity IDE**. The application itself uses the **Gemini Developer API** for call-note analysis. These are distinct uses: development assistance does not replace the runtime Gemini integration.

The implementation and design decisions should be reviewed and understood by the project author, who is responsible for explaining the code and trade-offs during evaluation.

## Future improvements

Potential next improvements include atomic login rate-limit increments, server-side session revocation, trusted-proxy configuration for self-hosted deployments, direct `anon`/`authenticated` database probes, pagination for larger lead volumes, a full drawer focus trap, and expanded live integration/security tests.

---

## Demo and submission

- **Live demo URL:** Pending deployment.
- **Reviewer PIN:** Shared privately with Finequs reviewers; not stored in this repository.
- **Repository:** Add the GitHub URL after the repository is created and pushed.

The application is intended to be deployed using a free-tier host where available. If hosting is unavailable, use the local setup instructions above and provide a short walkthrough.


## Live Demo

**Application:** https://calldesk-smart-lead-queue.vercel.app/login

**Access:** Reviewer PIN will be shared privately with the Finequs team.