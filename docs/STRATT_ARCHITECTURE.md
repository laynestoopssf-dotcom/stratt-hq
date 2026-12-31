# STRATT HQ — Flight Deck v1.0 Architecture

STRATT HQ is a standalone executive control plane: an AI command center, a multi-venture CRM/pipeline engine, and a hierarchical agent orchestrator. It runs on Next.js (App Router), Supabase (Postgres + Auth + Realtime), and the Google Gen AI SDK (`@google/genai`).

## 1. Isolation Rule

- This repository is a **standalone control plane**. It never connects to external SaaS production databases or to captive insurance carrier systems.
- Every business row carries a non-null `workspace_id` drawn from the `public.workspace_slug` enum. There is no "global" business data.
- Cross-workspace references are blocked at the database level with composite foreign keys (for example, a task's supervisor must belong to the same workspace as the task).
- Integrations with the outside world happen only through narrow, Zod-validated inbound webhooks and outbound Make.com webhooks (Milestone 4).

## 2. The Five Workspace Vaults

| `workspace_id` | Venture | `operating_stage` | Accent |
| --- | --- | --- | --- |
| `centravity` | B2B SaaS sales pipeline | `beta` | `#06b6d4` cyan |
| `stoops_spokane` | **Stoops Insurance**: *The Bearded Agent* local brand + Partner Referral Intake (display name only; the slug is unchanged) | `live` | `#f59e0b` gold |
| `neon_safari` | Autonomous 3D animal shorts pipeline | `live` | `#10b981` emerald |
| `little_blueberry` | KDP coloring/activity book auto-pipeline + QR bonus reader flywheel | `kdp_automation` | `#6366f1` indigo |
| `bearded_apparel` | Pre-launch bearded grooming & self-care apparel research (no live store) | `pre_launch` | `#f97316` orange |

Crimson `#ef4444` is reserved for alerts (SLA breaches, critic failures) and is never a workspace accent.

## 3. Three-Tier A2A Hierarchy

```mermaid
flowchart TD
  subgraph tier1 [Tier 1 - Command]
    CEO["CEO (Layne)"]
    StrattCore["Stratt Core (Gemini router)"]
  end

  subgraph tier2 [Tier 2 - Supervision]
    SupCentravity[Centravity Supervisor]
    SupStoops[Stoops Insurance Supervisor]
    SupNeon[Neon Safari Supervisor]
    SupBlueberry[Little Blueberry Supervisor]
    SupApparel[Bearded Apparel Supervisor]
    Critic["Adversarial QC Critic (one card per workspace)"]
  end

  subgraph tier3 [Tier 3 - Execution]
    Skills["SKILL.md workers (skills/workspace_id/*.md)"]
    MakeHooks[Make.com webhooks]
    QRelay["Q Engineering Relay (dev_handoffs)"]
  end

  CEO -->|directive| StrattCore
  StrattCore -->|routes by workspace_id| SupCentravity
  StrattCore --> SupStoops
  StrattCore --> SupNeon
  StrattCore --> SupBlueberry
  StrattCore --> SupApparel
  SupCentravity --> Skills
  SupStoops --> Skills
  SupNeon --> Skills
  SupBlueberry --> Skills
  SupApparel --> Skills
  Skills -->|draft| Critic
  Critic -->|"critic_passed = true"| CEO
  CEO -->|approve| MakeHooks
  StrattCore -->|engineering spec| QRelay
```

### Tier 1 — Command
- **CEO (Layne):** issues directives from the Directive Bar and is the only party that can move a task to `approved`.
- **Stratt Core:** the Gemini-powered router (`/api/stratt/dispatch`, Milestone 3). It classifies each directive to exactly one `workspace_id` and hands it to that workspace's supervisor. Stratt Core is defined in code and is not stored in `agent_cards`.

### Tier 2 — Supervision (`agent_cards`, `tier = 2`)
- **Domain Supervisors:** one active `role = 'supervisor'` card per workspace. Each card is an A2A Agent Card (`card` jsonb) listing capabilities and `allowed_tools`. A supervisor can only see and create rows inside its own workspace.
- **Adversarial QC Critic:** one active `role = 'critic'` card per workspace. The critic is the same logical agent everywhere, but it is registered per workspace so that:
  - `agent_cards.workspace_id` stays `NOT NULL` (no global rows), and
  - each critic card carries that workspace's specific compliance checks.
- A partial unique index guarantees at most one active supervisor and one active critic per workspace.

### Tier 3 — Execution
- **`SKILL.md` workers:** playbooks under `skills/<workspace_id>/*.md`, loaded by the skill loader (Milestone 3). A worker can only be invoked by its own workspace's supervisor.
- **Make.com webhooks:** outbound side effects (e.g. split-POD order routing) fire only after CEO approval.
- **Q Engineering Relay:** Stratt writes engineering specs into `dev_handoffs`; Q (the engineering agent) reads them through the Supabase MCP or `/api/q-relay` and reports progress back (`queued -> in_progress -> pr_open -> merged`). See section 10.

## 4. Mission Board Task Lifecycle (`task_queue.status`)

```mermaid
stateDiagram-v2
  [*] --> researching
  researching --> drafting
  drafting --> qc_review
  qc_review --> drafting: critic rejects
  qc_review --> awaiting_layne: critic_passed = true
  qc_review --> failed
  awaiting_layne --> approved: CEO approves
  awaiting_layne --> drafting: CEO requests changes
  approved --> [*]
  failed --> [*]
```

The **critic gate** is enforced in the database: the `task_queue_critic_gate_chk` constraint rejects any row whose status is `awaiting_layne` or `approved` unless `critic_passed = true`. No code path can skip the Critic.

### Dispatch pipeline (`/api/stratt/dispatch`)

1. Owner check (`requireOwner`: signed-in session + `is_stratt_owner()`), then Zod validation of `{ directive, workspace_id?, skill_id? }`.
2. **Stratt Core routing:** an explicit `skill_id` wins; otherwise Gemini picks a playbook (within `workspace_id` if given).
3. Task inserted as `researching`, then `drafting`; the vault supervisor executes the `SKILL.md` playbook with a JSON schema built from its `output_fields`.
4. Draft saved, status `qc_review`, then the **Critic** runs.
5. **1x self-heal:** if the Critic fails, its notes go back to the drafter for one revision and one more Critic pass. A second failure leaves the task `failed` and the Jarvis orb in `alert`.

### Critic (`/api/stratt/critic`, `src/lib/stratt/critic.ts`)

- Deterministic pre-flight: `SKILL.md` `forbidden_terms` (whole-phrase match), SSN patterns and forbidden data keys in air-gapped vaults, and required `output_fields` completeness (including item counts).
- Independent low-temperature Gemini verdict `{ passed, score, notes, violations }` covering air-gap, OBA cross-brand bleed, forbidden terms, and hook/copy quality.
- Passes only if Gemini passes, the score meets `autonomy_thresholds.critic_min_score`, and there are no pre-flight violations. Pass moves the task to `awaiting_layne`; fail moves it to `failed`.
- If Gemini is unavailable, the task's prior status and verdict are restored; an outage is never recorded as a verdict.

### CEO edit policy

- **Air-gapped vaults (`stoops_spokane`):** any `draft_payload` change resets `critic_passed` and moves `awaiting_layne`/`approved` back to `qc_review` (database trigger `task_queue_air_gap_recheck`). The Approval Drawer saves and immediately re-runs the Critic.
- **Standard vaults:** edits keep the Critic verdict; the Approval Drawer offers **Re-run QC Critic** on demand.

Models are configurable with `GEMINI_ORCHESTRATOR_MODEL` and `GEMINI_CRITIC_MODEL` (default `gemini-3.5-flash-lite`; `gemini-2.5-*` is closed to new API keys).

## 5. Compliance Walls

Each workspace's rules live in `workspaces.compliance_rules` (jsonb) so the Critic and the UI read the same source of truth.

### `centravity` — B2B SaaS
- **Allowed:** business contact and company enrichment, sequence state, demo bookings (Cal.com), subscription state (Stripe).
- **Forbidden:** consumer PII beyond business contact info; payment card data (Stripe holds it, we store IDs only).
- **Pipeline:** `enriched -> sequence_active -> demo_booked -> demo_noshow -> beta_50 -> full_mrr`.

### `stoops_spokane` — Stoops Insurance / The Bearded Agent (HARD AIR-GAP)
- **Allowed:** top-of-funnel local brand marketing and partner referral handoff metadata (partner business name, partner type, referral counts, intake source).
- **Forbidden:** policyholder PII (SSN, DOB, driver's license, health or medical history, VINs, beneficiary data) and any carrier, policy, premium, or quoting data.
- **OBA / retail separation:** brand content must not solicit or quote insurance products. The Critic rejects drafts that blur the outside-business-activity line.
- **Database enforcement:** the `pipeline_deals_stoops_air_gap_chk` constraint rejects `stoops_spokane` rows whose top-level `metadata` keys match a denylist (`ssn`, `dob`, `policy_number`, `carrier`, `premium`, `quote`, ...). The Critic is the second line of defense for nested or free-text leakage.
- **Ingress enforcement:** `/api/webhooks/partner-intake` scans every nested key and string value before validation and answers `422 air_gap_violation` (reporting paths only, never values) for denylisted keys, SSN-shaped numbers, or any field beyond the four allowed ones. Nothing is written.
- **Funnel:** two-track Partner Referral Intake. Once a referral is handed to a partner, STRATT stops tracking the individual.

### `neon_safari` — 3D Animal Shorts
- **Allowed:** content pipeline state, aggregate retention telemetry, traffic-bridge click counts into book funnels.
- **Forbidden:** viewer-level PII; platform credentials stored in rows (use env or vault only).

### `little_blueberry` — Book Catalog & Reader Flywheel
- **Allowed:** catalog metadata, book production assets (concepts, illustration prompt manifests, cover briefs, KDP metadata), aggregate KDP CSV sales, QR bonus-page funnel state (`qr_scan -> parent_optin -> launch_team -> repeat_buyer`) with opt-in contact data.
- **KDP rules (`compliance_rules.kdp_rules`):** default 8.5 x 11 in, single-sided, 96 pages, white paper, no bleed; 7 backend keywords of at most 50 characters; AI-generated content must be disclosed. Human gates: Layne approves artwork and performs the final upload on kdp.amazon.com.
- **Forbidden:** data about children; contacting anyone who has not opted in; review incentives.

### `bearded_apparel` — Pre-Launch (Show Up As You Are)
- **Stage:** pre-launch. There is no live store, so drafts may not claim orders, customers, reviews, or inventory, and market numbers are estimates.
- **Allowed:** trend and sub-niche research, competitor gap notes (public, brand-level), Printify + Supliful bundle margin math, validation experiments, capsule concepts. Order lifecycle state applies once a store launches.
- **Routing rule (post-launch):** apparel SKUs go to **Printify**, grooming SKUs go to **Supliful**. Orders flow Stripe -> Make.com webhook -> fulfillment provider.
- **Forbidden:** insurance language; storing full card data or full shipping addresses beyond what fulfillment needs.

## 6. Data Model (`supabase/migrations/`)

| Table | Purpose | Realtime |
| --- | --- | --- |
| `stratt_owners` | Auth user IDs allowed to operate STRATT HQ | no |
| `workspaces` | Vault metadata, compliance rules, accent, autonomy thresholds, `operating_stage` | no |
| `agent_cards` | A2A registry for Tier 2 and Tier 3 agents, with `autonomy_mode` | yes |
| `agent_runs` | Token & work ledger: one row per Gemini execution | yes |
| `task_queue` | Mission Board items and the critic gate | yes |
| `pipeline_deals` | Multi-venture CRM deals, referrals, and orders | yes |
| `sla_heartbeats` | Deterministic pacing watchdog | yes |
| `dev_handoffs` | Stratt <-> Q engineering bridge | yes |

All Realtime tables use `replica identity full`, so UPDATE and DELETE events carry the full previous row.

Migration 005 adds `pipeline_deals.external_ref` (unique per `workspace_id, track`) so webhook replays update the same card, plus `dev_handoffs.brief` and `dev_handoffs.source_task_id`. Migration 006 adds the Phase 2C workforce ledger (see section 13).

## 7. Security Model

- **Row Level Security** is enabled on every table.
- **Owner-only access:** each business table has one policy, `for all to authenticated using (is_stratt_owner()) with check (is_stratt_owner())`. `is_stratt_owner()` runs as `security invoker` (migration 002) and checks `auth.uid()` against `stratt_owners`, relying on the read-own-row policy on that table.
- **Explicit grants:** this project does not auto-grant new tables to API roles, so migration 003 grants `select/insert/update/delete` to `authenticated` and `service_role` and revokes `truncate` (which ignores RLS). Every new table needs the same explicit grants.
- **Onboarding the CEO:** after signing up through Supabase Auth, run once in the SQL editor:

  ```sql
  insert into public.stratt_owners (user_id)
  select id from auth.users where email = 'YOUR_EMAIL';
  ```

  There is intentionally no insert policy on `stratt_owners`, so no client can promote itself.
- **`anon` role:** all table privileges are revoked. Nothing is readable without signing in.
- **Inbound automation auth (`src/lib/webhooks/auth.ts`):** `/api/webhooks/*` accept `x-stratt-webhook-secret: <STRATT_WEBHOOK_SECRET>`; `/api/q-relay` accepts `Authorization: Bearer <Q_RELAY_SECRET>`. Both compare in constant time (SHA-256 digests + `timingSafeEqual`), and a presented-but-wrong secret never falls back to a session. Without a secret header, a signed-in owner session (`is_stratt_owner()`) is accepted, which is how the in-app simulator and drawers call these routes without secrets reaching the browser.
- **Service role (`SUPABASE_SERVICE_ROLE_KEY`):** server-only. Used by API routes (dispatch, critic, webhooks, Q relay) and bypasses RLS. It must never be shipped to the browser or prefixed with `NEXT_PUBLIC_`.
- **Realtime** `postgres_changes` subscriptions respect RLS, so only owners receive events.

## 8. SLA Watchdog (Deterministic Pacing)

- `sla_heartbeats` stores one row per `(workspace_id, check_key)` with a `threshold_minutes` budget and a `last_pass_at` timestamp.
- Whatever performs the work (a webhook, a worker, or the CEO) updates `last_pass_at`.
- `public.stratt_sla_sweep()` is pure SQL. It sets `status = 'breached'` when `last_pass_at` is missing or older than the threshold, otherwise `'ok'`, and stamps `last_checked_at`. It returns the number of breached checks.
- `pg_cron` runs the sweep every 5 minutes (`cron.schedule('stratt-sla-sweep', '*/5 * * * *', ...)`). Because `sla_heartbeats` is in the Realtime publication, the Telemetry Bar updates live after each sweep.
- No LLM is involved in pacing decisions.

## 9. Inbound Webhooks (`/api/webhooks/*`)

All bodies are Zod-validated (`src/lib/schemas/webhooks.ts`); malformed payloads return `400 invalid_payload`. Each route upserts a deal keyed by `external_ref`, so retries from Make.com are idempotent, and heals one SLA heartbeat (`status='ok'`, `last_pass_at=now()`).

| Route | Vault | Payload | Effects |
| --- | --- | --- | --- |
| `stripe-merch` | `bearded_apparel` | `order_id`, `customer_name`, `amount_cents`, `items[]{sku, title, vendor_type: printify\|supliful, qty}` | Order card to `routed` (`stripe:<order_id>`), heals `order_routed_within_1h` if that check exists (removed while the vault is pre-launch), queues a self-care thank-you task in `qc_review` and runs the Critic after the response. Returns `printify_fulfillment[]` and `supliful_fulfillment[]` for Make.com. |
| `lead-ingest` | `centravity` | one lead or `{leads: [...]}` (at most 10): `agency_name`, `contact_name`, `contact_email`, optional `website_url`, `city`, `state`, `pain_signal`, `source`, `auto_draft` (default true) | Prospect card (`lead:<email>`) at `enriched` without ever moving an existing card's stage, then auto-drafts the 3-step outreach. See section 15. |
| `cal` | `centravity` | Normalized (`event`, `attendee_name`, `email`, `scheduled_at`, optional `agency_name`, `booking_uid`) **or** the native Cal.com body (`triggerEvent` + `payload`). Events: `BOOKING_CREATED\|BOOKING_RESCHEDULED\|BOOKING_NO_SHOW\|BOOKING_NO_SHOW_UPDATED\|BOOKING_CANCELLED` | Matches the prospect by email, then booking uid, and moves it to `demo_booked` or `demo_noshow` (never regresses `beta_50`/`full_mrr`). Suppresses unsent outreach on a booking, heals `demo_followup_within_24h`, and queues a pre-call brief or reschedule task once per event. See section 15. |
| `outreach-reply` | `centravity` | Make.com Gmail "Watch Emails": `from_email` (`"Name <addr>"` or bare), optional `subject`, `snippet`, `text_body`, `thread_id`, `message_id`, `headers{auto_submitted, x_autoreply}` | Reply moves cold cards to `replied`; opt-out or bounce moves them to `closed_lost`. Each stops every unsent step. Out-of-office is logged only. See section 25. |
| `partner-intake` | `stoops_spokane` | strictly `contact_name`, `contact_channel: phone\|text\|email\|in_person\|social_dm`, `partner_name`, `general_topic` | Air-gap scan first (`422` on any violation, see section 5), then a warm referral card at `partner_intake`, heals `partner_intake_reply_within_4h`. |
| `blueberry-optin` | `little_blueberry` | `reader_label` or `first_name`, `book_slug` (kebab-case), `bonus_pack_id` | One flywheel card per book + pack (`optin:<book>:<pack>`) advanced to `parent_optin` with `optin_count`, heals `qr_optin_digest_daily`. |

Make.com example:

```http
POST /api/webhooks/stripe-merch
x-stratt-webhook-secret: <STRATT_WEBHOOK_SECRET>
Content-Type: application/json

{"order_id":"cs_123","customer_name":"Marcus Hale","amount_cents":7400,
 "items":[{"sku":"TEE-SUAYA-BLK-L","title":"Show Up As You Are Tee","vendor_type":"printify","qty":1},
          {"sku":"OIL-CEDAR-30","title":"Cedar & Smoke Beard Oil","vendor_type":"supliful","qty":1}]}
```

The top-bar **Simulate Webhook** menu fires these same routes with the owner session.

## 10. Stratt <-> Q Relay (`/api/q-relay` + Supabase MCP)

`/api/q-relay` (Bearer `Q_RELAY_SECRET` or owner session):

- `GET ?workspace_id=&status=` lists tickets, newest activity first.
- `POST` creates a `queued` ticket in one of two modes:
  - **Direct:** `{ workspace_id, target_files[], acceptance_criteria[], brief?, spec_code?, source_task_id? }`.
  - **Prompt:** `{ workspace_id, prompt, source_task_id? }`. Stratt Core (Gemini) reads the request, the source Mission Board task, and the repo file index, then scopes `target_files` and testable `acceptance_criteria`.
  - Paths must be repo-relative with no `..`. Spec codes auto-increment per vault (`Q-SPEC-CT|SS|NS|LB|BA-NNN`).
- `PATCH { id | spec_code, status?, pr_url?, diff_summary? }`. `pr_open` and `merged` require an `https://` `pr_url` (`422` otherwise, also enforced by a CHECK constraint).

The MCP loop:

```mermaid
sequenceDiagram
  participant L as Layne (Flight Deck)
  participant S as Stratt Core
  participant DB as Supabase dev_handoffs
  participant Q as Q in Cursor
  L->>S: "Dispatch Q-SPEC to Cursor" (ApprovalDrawer) or "New Q-SPEC" (Relay drawer)
  S->>DB: insert queued ticket (brief, target_files, acceptance_criteria)
  L->>Q: paste "Copy Cursor MCP Command"
  Q->>DB: Supabase MCP: read ticket, set in_progress
  Q->>Q: implement scoped files, build + lint, open PR
  Q->>DB: status pr_open + pr_url + diff_summary
  DB-->>L: Realtime updates the Relay drawer
  L->>DB: mark merged after review
```

Cursor connects through `.cursor/mcp.json` (see `.cursor/mcp.json.example`; the real file is gitignored).

## 11. Phase 2A: Boardroom Call (Gemini Live, full duplex)

```mermaid
sequenceDiagram
  participant B as Browser (JarvisPanel)
  participant T as /api/stratt/live-token
  participant G as Gemini Live (v1beta WebSocket)
  B->>T: POST { voice, resume_handle? } (owner session cookie)
  T->>T: requireOwner(), resolve live model, build persona + tools
  T->>G: authTokens.create (uses 1, new session 2 min, expiry 30 min, liveConnectConstraints)
  T-->>B: { token, model, voice, expiresAt } Cache-Control: no-store
  B->>G: live.connect(model, token)
  B->>G: mic PCM 16 kHz (sendRealtimeInput), typed text (sendClientContent)
  G-->>B: PCM 24 kHz audio, transcripts, toolCall, interrupted, goAway
  B->>B: run tool as the owner (Supabase RLS + /api routes)
  B->>G: sendToolResponse
```

- **Ephemeral token:** `GEMINI_API_KEY` stays on the server. The whole `LiveConnectConfig` is locked into the token: the Stratt persona, the voice, the tool declarations (five since Phase 2C), both transcriptions, session resumption, and sliding-window context compression. The browser cannot change Stratt's instructions or tools, and a token opens exactly one session. Upstream errors are mapped to fixed messages.
- **Model:** `GEMINI_LIVE_MODEL`, otherwise the first of `gemini-3.8-live`, `gemini-4-live`, `gemini-live-1`, and `gemini-live-2.5-flash-native-audio` whose `supportedActions` include `bidiGenerateContent` (resolved once per server process). The voice is `GEMINI_LIVE_VOICE` or the UI selector (`Aoede`, `Kore`, `Leda`, `Zephyr`).
- **Capture (`src/lib/audio/micCapture.ts`):** the mic opens only after the socket is up, with echo cancellation, noise suppression, and auto gain. An `AudioWorklet` downmixes to mono, box-filters down to 16 kHz, converts to 16-bit LE PCM, and posts 40 ms chunks. Mute drops frames and sends `audioStreamEnd`; the session stays open.
- **Playback (`src/lib/audio/pcmPlayer.ts`):** 24 kHz chunks become `AudioBufferSourceNode`s scheduled on a running cursor (gapless) through an output `AnalyserNode`. On `serverContent.interrupted`, every playing and queued source is stopped and the cursor resets (barge-in).
- **Orb:** the per-frame meter derives the call state from real audio. Speaking is gold and driven by the output analyser, listening is emerald and driven by the mic analyser, and a running tool is cyan.
- **Tools (`src/lib/live/tools.ts`):** they run in the browser as the signed-in owner with Zod-validated arguments. `get_cockpit_briefing` reads `sla_heartbeats`, `task_queue` (awaiting Layne), and `pipeline_deals` under RLS. `dispatch_mission` calls `/api/stratt/dispatch`, so the full drafter and Critic loop runs and the card appears on the board via Realtime. `decide_mission` updates only rows still in `awaiting_layne`; the database's critic gate still applies, and the persona must confirm the title out loud first. `dispatch_q_spec` calls `/api/q-relay`.
- **Lifecycle:** `goAway` (about every 10 minutes) and dropped sockets tear down audio and show a toast. **Reconnect** mints a new token that carries the latest session-resumption handle, so the conversation continues.

## 12. Phase 2B: iOS Standalone PWA + Vercel

- **PWA surface:** `src/app/manifest.ts` (`/manifest.webmanifest`, standalone, portrait, `#060912`). Icons are generated with `next/og` at build time: `icon.tsx` produces `/icon/192` and `/icon/512` (the 512 also serves as the maskable icon), and `apple-icon.tsx` produces `/apple-icon` (180). `layout.tsx` sets `viewport-fit=cover`, `themeColor`, and `appleWebApp` (`black-translucent` status bar). `src/proxy.ts` lets these, `/favicon.ico`, and `/audio/*.js` through without a session, both in the matcher and in an in-function allowlist.
- **iOS audio (`src/lib/audio/unlock.ts`):**
  - Inside the Start/Reconnect tap and before any `await`, the call creates `AudioContext` (falling back to `webkitAudioContext`), calls `resume()`, plays a one-frame silent buffer, and sets `navigator.audioSession.type = "play-and-record"`. The audio session is restored on teardown.
  - The capture worklet is a same-origin static file (`public/audio/pcm-capture-worklet.js`).
  - The context is resumed again after the mic opens and whenever the page becomes visible.
- **Wake lock (`src/hooks/useWakeLock.ts`):** the screen lock is held while a call is active and re-acquired when the page becomes visible again. A `WAKE` pill next to the call timer shows when the lock is held.
- **Mobile layout (< 768px; the `lg:` cockpit is unchanged):**
  - The header uses 44px icon targets and safe-area top padding.
  - The SLA strip scrolls horizontally.
  - The orb is 230px tall, with thumb controls stacked under it. Touch drags rotate the orb only when they start on the sphere; elsewhere, the page scrolls.
  - Below `lg`, the Mission Board shows a sticky venture switcher (All Urgent plus the five vaults) with live `awaiting_layne` counts.
  - Drawers are 92dvh bottom sheets (`w-full sm:max-w-xl`) with safe-area padding.
  - `globals.css` forces 16px inputs on phones so Safari never auto-zooms.

### Deployment checklist (Vercel + iPhone)

1. **Vercel project:** import the repo with the Next.js preset (no build overrides). Set the environment variables below for Production (and Preview if used).
2. **Environment variables:**
   - Required: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `STRATT_WEBHOOK_SECRET`, `Q_RELAY_SECRET`.
   - Optional: `GEMINI_ORCHESTRATOR_MODEL`, `GEMINI_CRITIC_MODEL`, `GEMINI_LIVE_MODEL`, `GEMINI_LIVE_VOICE`.
   - Only the two `NEXT_PUBLIC_` keys may reach the browser.
3. **Supabase Auth → URL Configuration:** set Site URL to the production domain and add `https://<domain>/auth/callback` (plus any preview domain pattern) to Redirect URLs. Magic links otherwise point back at localhost.
4. **Function duration:** dispatch, critic, q-relay, and stripe-merch export `maxDuration = 60`. Keep Fluid Compute on (the Vercel default) so `after()` Critic passes complete.
5. **Integrations:** point Make.com/Zapier at `https://<domain>/api/webhooks/*` with `x-stratt-webhook-secret`, and point Q scripts at `/api/q-relay` with `Authorization: Bearer <Q_RELAY_SECRET>`.
6. **Smoke test, signed out:** `/manifest.webmanifest`, `/icon/192`, `/icon/512`, `/apple-icon`, and `/audio/pcm-capture-worklet.js` return 200, while `/` redirects to `/login`.
7. **iPhone install:**
   - Open the domain in Safari, then Share → Add to Home Screen, and launch it from the icon.
   - Sign in **inside the installed app with Password**. A Home Screen app has its own cookie jar, so a magic link tapped in Mail signs in Safari, not the app.
   - Start a Boardroom Call and allow the microphone. The `WAKE` pill should appear next to the timer.
8. **Hygiene:** `.env*` (except `.env.local.example`) and `.cursor/mcp.json` are gitignored. `npm run lint` and `npm run build` must be clean before promoting a deployment.

## 13. Phase 2C: Agent Workforce Telemetry, Token Ledger, Re-Alignment, Voice Org Awareness

### Migration 006 (`006_agent_workforce_and_prelaunch.sql`)
- `workspaces.operating_stage` (`live | beta | pre_launch | kdp_automation`) and `agent_cards.autonomy_mode` (`manual | supervised | proactive`, default `supervised`).
- `agent_runs`: `workspace_id` (NOT NULL, vault-isolated), `agent_card_id`, `task_id`, `run_type` (`routing | drafting | revision | critic | q_spec | live_voice`), `model`, prompt/completion/total tokens, `estimated_cost_usd`, `duration_ms`, `passed`, `summary`, `created_at`. RLS is owner-only via `is_stratt_owner()`. `authenticated` and `service_role` get select/insert/update/delete (no truncate), and `anon` gets nothing. `agent_runs` and `agent_cards` are in `supabase_realtime` with replica identity full.
- **Re-alignment:**
  - `bearded_apparel` becomes the **Pre-Launch Market & Niche Scout**. Its SLA `order_routed_within_1h` is replaced by `weekly_niche_radar` (10080 minutes), which heals whenever a `niche_and_trend_scout` mission passes the Critic (`SKILL_HEARTBEATS` in `src/lib/agents.ts`).
  - `little_blueberry` becomes the **Autonomous KDP Production & Flywheel Lead**, with `kdp_rules` and the two human gates.
- Twenty seeded `agent_runs` (summaries start with "Sample:") give the page history before real traffic.

### Ledger (`src/lib/gemini/`, `src/lib/stratt/ledger.ts`)
- `generateJson` times every call and returns `{ data, usage }`. `usage` comes from `response.usageMetadata` (completion = candidates + thinking tokens) and is priced by `pricing.ts`.
- Bad-output errors (empty, malformed JSON, or schema mismatch) still carry the billed `usage`, so failed drafts are logged too.
- `recordAgentRun` writes through the admin client and never throws. A ledger outage logs to the server console and never blocks a mission, the Critic's self-heal loop, or failure recovery.
- **What gets logged:**
  - Router: `routing`, agent null, only when Stratt Core classified the directive.
  - Supervisor: `drafting` and `revision`.
  - Critic: `critic`, with `passed`.
  - `/api/q-relay` prompt mode: `q_spec`.
- Live voice sessions are not logged yet: a call spans vaults, while `workspace_id` is required. Tool calls made during a call (dispatch, Q-SPEC) are logged through their API routes.
- **Rates are estimates:** USD per 1M tokens is `gemini-3.5-flash-lite` 0.10/0.40 (0.30/2.50 from Phase 2D), `gemini-3.5-flash` 0.30/2.50, and `gemini-3.8-live` 3/12 (input/output). Unknown models fall back to flash. Confirm these against Google's pricing page and edit `GEMINI_RATES_PER_M`.
- Playbook fields may declare `max_chars`. The Critic's deterministic pre-flight flags overruns as `Limit:` violations, so the self-heal revision fixes them instead of aborting the mission.

### Playbooks
- `skills/bearded_apparel/niche-and-trend-scout.md` (`niche_and_trend_scout`) produces the sub-niche angle, identity hook, competitor gaps, Printify + Supliful test bundles with COGS and margin, a validation experiment, and capsule names. It forbids live-store claims and insurance language.
- `skills/little_blueberry/kdp-book-production-pack.md` (`kdp_book_production_pack`) produces the title, trim spec (8.5 x 11, 96 pages), cover wrap brief, a THEME + PLATE illustration batch (input for the Phase 2D PDF compiler), exactly 7 backend keywords of at most 50 characters, a KDP-safe HTML description (at most 4000 characters), BISAC codes, the QR hook, and the AI-disclosure checklist.

### `/agents` (`src/app/(deck)/agents`, `src/components/agents/`)
- **Realtime:** the page subscribes to `agent_cards`, `agent_runs`, and `task_queue`. `workspaces` is read once for `operating_stage`.
- **Rollup strip:** runs, tokens, estimated spend, Critic first-pass rate (share of missions whose first verdict passed), average turnaround in ms, and the "5 Supervisors · 5 Critics" count. A 24h / 7d / All-time window drives the strip, the pods, and the log.
- **Department pods** (desktop grid; on phones, swipe them or use the department filter tabs):
  - Header: badge (`[PRE-LAUNCH SCOUT]`, `[KDP AUTO-PIPELINE]`, `[AIR-GAP WALL]`, `[BETA ENGINE]`, `[3D SHORTS BRIDGE]`), operating stage, and in-flight mission count.
  - Supervisor telemetry: missions, runs, average speed, tokens, spend, and latest mission. Critic telemetry: reviews, pass and reject rates, tokens, spend, and speed.
  - The autonomy selector writes `autonomy_mode` to both of the department's cards under owner RLS. It is a stored policy flag for now; nothing self-starts yet.
  - "Dispatch Department Brief" posts the directive and chosen playbook to `/api/stratt/dispatch`.
- **Live Agent Work Log:** time, venture, agent (routing rows show "Stratt Core"), run type, model, tokens, cost, duration, and QC verdict. It can be filtered by run type and department.

### Voice org awareness (`src/lib/gemini/live.ts`, `src/lib/live/`)
- The persona describes the three-tier hierarchy (Stratt Core, then 5 Supervisors and 5 Critics) and says she directs sub-agents rather than running departments herself. It also covers Bearded Apparel being pre-launch, and Little Blueberry's KDP automation with Layne's two human gates.
- The new fifth tool, `get_agent_workforce({ workspace_id? })`, returns each department's stage, badge, and both agents (name, role, autonomy mode, all-time and 7-day runs, missions, tokens, USD, average seconds, Critic pass %, latest mission), plus fleet totals and the Critic first-pass rate.
- `get_cockpit_briefing` now also returns `operating_stages` and a 7-day workforce rollup.

## 14. Phase 2D: Brand Wikis, Cross-Venture Analytics, KDP Book Studio

### Migration 007 (`007_wikis_analytics_and_kdp_studio.sql`)
- **New tables:**
  - `brand_wikis`: `workspace_id`, `slug`, `title`, `content_md` (at most 60k characters), `is_active`; unique on `(workspace_id, slug)`.
  - `kdp_royalty_entries`: `report_month` (`YYYY-MM`), title, ASIN, format, marketplace, net units, KENP, currency, `royalty_amount`, and a unique `row_hash`.
  - `kdp_book_projects`: trim, bleed, paper, even page count from 24 to 828, `plate_count`, an `https` QR URL, cover path and approval, `kdp_metadata` JSON, and `status` (`draft | artwork_review | print_ready | uploaded_to_kdp`). A unique `source_task_id` makes promotion from a mission idempotent.
  - `kdp_book_plates`: `plate_number`, caption, prompt, `status` (`queued | generating | awaiting_layne | approved | rejected`), `revision_note`, `storage_path`.
- **Access:** same model as `agent_runs`. Owner-only RLS via `is_stratt_owner()`; select/insert/update/delete for `authenticated` and `service_role`; no truncate; nothing for `anon`. All four tables are in `supabase_realtime` with replica identity full.
- **Storage:** private bucket `kdp-assets` (50 MB limit; PNG, JPEG, WebP, PDF). Four owner-only policies on `storage.objects` cover read, upload, update, and delete.
- **Ledger:**
  - `agent_runs.run_type` gains `image_generation`.
  - `gemini-3.5-flash-lite` is now priced at $0.30 / $2.50 per 1M tokens (was 0.10 / 0.40), and existing flash-lite rows were re-priced. `gemini-3.8-flash` is added at $0.75 / $3.75.
  - Image models bill image output at $30 per 1M tokens. A 2K plate costs about $0.055 with thinking tokens included; 1K costs about $0.034.
- **Seeds:**
  - 14 *Color Your Friends* royalty lines (Jun to Dec 2026; Amazon.com, .ca, .co.uk). December is an unsettled Orders line with 0 royalty.
  - The five wiki pages.

### Brand wikis (`wiki/<workspace_id>/*.md`, `src/lib/wikis/server.ts`)
- **Repo defaults** (each file has a `title:` frontmatter):
  - `centravity/brand-and-offer`
  - `stoops_spokane/public-brand-and-airgap`
  - `neon_safari/channel-and-bridge`
  - `little_blueberry/catalog-and-kdp-specs`
  - `bearded_apparel/prelaunch-discovery-brief`
- `loadBrandWikiContext` reads the active DB pages for the vault, falls back to the repo files, and caps the result at 16k characters. Both the Supervisor prompt (`drafter.ts`, as the source of truth it must never contradict) and the Critic prompt (`critic.ts`, where a contradiction counts as a violation) receive it. Only the dispatched vault's wiki is ever loaded.
- **Wikis drawer** (top bar):
  - Vault tabs, preview or edit, and an Injected/Paused toggle (`is_active`).
  - Cmd+S saves straight to Supabase under owner RLS.
  - "Reset to Repo Default" calls `POST /api/stratt/wikis/reset`.
- **Live voice:** the sixth tool is `get_brand_wiki({ workspace_id })`, which returns the vault's active pages (at most 6k characters).
- **Verified:** a canary rule was added to the Neon Safari wiki in the DB only. The next real dispatch's `bridge_cta` ended with that exact sentence, and the reset route then restored the repo text.

### `/analytics` (`src/components/analytics/`, `src/lib/analytics/`)
- Realtime over `pipeline_deals`, `sla_heartbeats`, `task_queue`, and `kdp_royalty_entries`. Each venture card shows its SLA chips.
- **centravity:** Beta MRR (`beta_50`) vs Full MRR (`full_mrr`) with a mix bar, demo-to-beta conversion (paid ÷ deals that reached a demo), and open pipeline value.
- **little_blueberry:**
  - Settled royalties, converted to approximate USD with static FX.
  - Estimated royalties: units in month/title/marketplace groups with no paid line, times that title's trailing USD per unit. A group's estimate disappears once its settled line arrives, so units are never counted twice.
  - Net units, QR opt-ins (`parent_optin` cohorts), and unit-to-opt-in conversion.
  - A monthly bar chart and per-marketplace totals.
- **neon_safari:** published and bridged shorts (and how many in the last 30 days), drafts in progress, bridge clicks and CTR, and approved missions.
- **bearded_apparel:**
  - Niche Scout scorecard: margins parsed from each scout's `test_sku_pairing` and how many bundles clear the 60% floor.
  - Printify + Supliful Bundle Margin Calculator: retail minus blank/print, Supliful unit, both shipments, and Stripe 2.9% + $0.30. It shows net margin and the retail price that would clear 60%.
- **stoops_spokane:** partner-referral counts by stage, partner-reported referral volume, handoffs, and intake SLA health. Only aggregate counts appear; no names or contacts are ever rendered.
- **KDP importer** (`kdpImport.ts`):
  - SheetJS runs in the browser and scans every sheet for a header row.
  - It normalizes Title, ASIN/ISBN, Marketplace, Format (taken from the column, else the sheet name), Net Units / Paid Units, KENP, Currency (taken from the column, else inferred from the marketplace), and Royalty.
  - The month comes from Royalty/Order Date, else the filename, else a month picker.
  - `row_hash = sha256("month|title|asin|format|marketplace|currency|units|kenp|royalty#n")`, where `n` is the occurrence of an identical line within the file. This byte-matches the SQL seed. The upsert uses `onConflict: row_hash, ignoreDuplicates`.
  - "Load Sample KDP Export" builds a KDP-shaped `.xlsx` that repeats one seeded line. Verified result: 3 new and 1 duplicate; a re-import gives 0 new and 4 duplicates.
- `xlsx` is installed from the SheetJS CDN tarball (0.20.3), because the npm `xlsx@0.18.5` has unpatched advisories.

### KDP Book Studio (`/kdp`, `src/components/kdp/`, `src/lib/kdp/`)
- **Gates:** Gate 1 is Layne approving every piece of art. Gate 2 is Layne uploading the PDFs and pasting the metadata on kdp.amazon.com. Nothing publishes automatically.
- **Promotion:** "Open in KDP Book Studio" in the ApprovalDrawer (on `little_blueberry` + `kdp_book_production_pack` missions) calls `POST /api/stratt/kdp-project { task_id }`.
  - It parses the pack: title/subtitle, trim spec, THEME + PLATE batch, cover brief, keywords, HTML description, BISAC, and the AI checklist.
  - One Supervisor `drafting` call tops the manifest up to `plate_count` (48) and keeps the playbook's own plates first.
  - It inserts the project and the plate rows. A second call returns the same project.
  - `{ title, concept, plate_count }` creates a project directly from `/kdp`.
- **`POST /api/stratt/kdp-image { project_id, target: n | "cover", note? }`:**
  - Owner-gated, with `maxDuration` 60, and makes one image per call.
  - Model: `GEMINI_IMAGE_MODEL`, else the first available of `gemini-nano-banana-3`, `gemini-nano-banana-2.1`, `gemini-3.1-flash-image`, `gemini-3.1-flash-lite-image` (via `models.list`). It uses `generateContent` with `responseModalities: ["IMAGE"]`, aspect ratio 3:4, and `GEMINI_IMAGE_SIZE` (default 2K, 1752x2336, about 226 DPI over the safe area).
  - Plates are prompted as pure black outline art on #FFFFFF with closed shapes, no grayscale, and no text. Covers are prompted as a vibrant full-bleed illustration with a calm top third for the title band.
  - The output (JPEG from nano-banana-3) and a 360px `sharp` thumbnail go to `kdp-assets`. The previous asset is deleted, the run is logged as `image_generation`, and the plate moves to `awaiting_layne`. On failure the prior status is restored.
  - A 402 or zero-limit free-tier error becomes `image_billing_required`.
- **Studio UI:**
  - "Generate Next 4 Plates" runs a client queue over queued and rejected plates (rejected plates are retried with their tweak note), with a progress bar, running cost, and Stop.
  - "Generate / Regenerate Cover".
  - Batch upload by drag-and-drop or file picker: `cover*` goes to the cover, a number in the filename goes to that plate, and the rest fill empty slots. Uploads are PNG/JPG only (pdf-lib cannot embed WebP), with browser-made thumbnails. On a billing error the studio shows a notice and this upload path is the fallback.
  - The Gate 1 contact sheet shows the cover plus every plate. Zooming opens a full-resolution lightbox with previous/next buttons and arrow keys; Approve, Reject + note, Regenerate with note, and Upload art are available there and on each tile. "Approve All Awaiting" approves in bulk.
  - The project status moves to `print_ready` automatically once the cover and every plate slot are approved.
- **Print compiler** (`compile.ts`, pdf-lib + qrcode, runs in the browser):
  - **Interior:** 612x792 pt (8.625x11.25 in with bleed) with a 0.375" safe margin.
    - Page 1 is "This Book Belongs To", page 2 is blank, then each plate sits on its own page backed by a blank.
    - The bonus page carries a vector QR code for `qr_bonus_url`, followed by a final blank.
    - 96 pages hold **46 plate slots**, so 2 of the 48 plates are spares. Approved plates fill slots first in plate order. Unapproved slots compile as labelled DRAFT placeholders, and the filename gets `-DRAFT`.
  - **Wrap cover:** spine = pages × 0.002252 (white or standard color), 0.0025 (cream), or 0.002347 (premium color). Width = 2 × trim + spine + 0.25; height = trim + 0.25.
    - Back cover: blurb, QR badge, and a white 2.0 x 1.2 in ISBN box 0.25" from the bottom trim and from the spine fold.
    - Spine text appears only from 80 pages up.
    - Front: the art (cover-fit, clipped) with a vector title band and the imprint.
  - **Verified:** 96 × 0.002252 = 0.216192" spine, 17.466192 x 11.25 in (1257.57 x 810 pt), 96 interior pages at 612x792, and the barcode box at x = 6.375", y = 0.375".
- **Gate 2 packet:**
  - Copy buttons for title, subtitle, author/imprint (*The Bearded Bear* or *Little Blueberry Publishing*), the HTML description, the 7 keyword boxes (each with a character badge against the 50-character limit), BISAC, the KDP dropdowns (paper, trim, bleed, matte finish, page count), and the AI-generated content disclosure (images AI-generated, naming the model; text answer toggleable).
  - "I uploaded this to KDP" sets `uploaded_to_kdp`.

### Navigation
- From `md` up, the top bar has Flight Deck, Pipelines, Agents, Analytics, and KDP Studio.
- Below `md`, a fixed bottom tab bar (`BottomTabBar.tsx`) with safe-area padding carries the same five links. The phone top bar keeps the SLA strip and the icon triggers (Simulate, Wikis, Org, Q Relay).

## 15. Phase 2E: Stoops Insurance Rename + Centravity Lead -> Outreach -> Demo Loop

### Stoops Insurance (display rename only)
- The vault is now labelled **Stoops Insurance** everywhere a person sees it: `WORKSPACES.stoops_spokane.label`, the `shortLabel` "Stoops Ins." used by the phone lane pills, the Critic's brand walls, the Boardroom Call persona ("stoops_spokane (say "Stoops Insurance")"), the repo wikis/skills, and in the DB (`workspaces.display_name`, both agent cards, `brand_wikis`).
- The `workspace_slug` enum value stays `stoops_spokane`, so foreign keys, migrations, webhook routes, and Make.com scenarios are untouched.
- The air-gap is unchanged: `air_gapped = true`, the `[AIR-GAP WALL]` badges, `pipeline_deals_stoops_air_gap_chk`, the partner-intake 422 scan, and the Critic's PII / policy / carrier / premium / quote prohibitions all still apply. Every other vault's forbidden-reference list names both "Stoops Insurance" and "Stoops Spokane".

### Migration 008 (`008_stoops_rename_and_centravity_outreach.sql`)
- The rename updates listed above.
- `task_queue.deal_id uuid references pipeline_deals(id) on delete set null`, with a partial index. It links outreach missions, pre-call briefs, and reschedule tasks to their prospect card.
- `outreach_emails` (Centravity only, `check (workspace_id = 'centravity')`):
  - Columns: `deal_id` (cascade), `task_id` (set null), `step_number` 1..3, a lowercase validated `to_email`, `to_name`, `agency_name`, `subject` (at most 200 characters), `body_text` (at most 5000), and `status`.
  - `status` is one of `draft | ready_to_send | sent | suppressed | failed`. A `sent` row must carry `sent_at` and `resend_id`.
  - Also `resend_id`, `sent_at`, `error_note`, and timestamps. Unique on `(deal_id, step_number)`.
- `enforce_same_vault_links()` triggers on `task_queue` and `outreach_emails` reject any link to a deal or task in another vault, so isolation is enforced in the database and not only by the API.
- **Access:** same model as 007. Owner-only RLS via `is_stratt_owner()`; select/insert/update/delete for `authenticated` and `service_role`; no truncate; nothing for `anon`. The `set_updated_at` trigger is attached, and the table is in `supabase_realtime` with replica identity full.

### One card per prospect
- Lead-ingest and Cal.com share `findCentravityDeal` (`src/lib/centravity/outreach.ts`). It matches on `external_ref = 'lead:' || lower(email)` first, then `metadata->>email` (which covers legacy `cal:<email>` cards), then the Cal.com booking uid in `metadata->>cal_uid`.
- New cards use the `lead:` ref on track `saas_pipeline`. That is the existing Centravity track `/pipelines` renders; a separate `b2b_saas` track would hide the cards.

### `POST /api/webhooks/lead-ingest`
- **Auth:** `x-stratt-webhook-secret`, or a signed-in owner session (the simulator).
- **Card:** creates the card at `enriched` with `email`, `contact`, `city`, `state`, `website_url`, `pain_signal`, and `lead_source`. An existing card only gets its metadata refreshed; its stage never moves, so a card at `sequence_active`, `demo_booked`, `beta_50`, or `full_mrr` is never pulled back.
- **Auto-draft** runs when `auto_draft` is true, the card is at `enriched`, Gemini is configured, and nothing has been sent yet:
  - It queues one `cold_demo_outreach` mission with `deal_id` (event key `lead:<email>:cold_demo_outreach`). A replay re-drafts only if the earlier attempt failed.
  - The work runs in `after()`, three leads at a time (`maxDuration = 300`).
  - Each lead goes through the shared mission runner (`src/lib/stratt/mission.ts`, which `/api/stratt/dispatch` also uses): Supervisor draft, then Critic, then one self-heal revision. Every call is logged to `agent_runs`.
  - The final draft then upserts the three `outreach_emails` rows. Sent and suppressed rows are never rewritten. A Critic pass lands the mission in `awaiting_layne`.
- **Response:** `{ ok, received, results: [{ email, deal_id, deal_created, stage, task_id, drafting: "queued" | "skipped:<reason>" }] }`.

**Make.com mapping.** Use HTTP > Make a request, with method `POST`, URL `https://<domain>/api/webhooks/lead-ingest`, header `x-stratt-webhook-secret: <STRATT_WEBHOOK_SECRET>`, and body type Raw / JSON. Build the body with **JSON > Create JSON** (so quotes in scraped text are escaped), or use an Array aggregator to batch up to 10:

```json
{
  "leads": [
    {
      "agency_name": "{{1.agency_name}}",
      "contact_name": "{{1.owner_name}}",
      "contact_email": "{{1.owner_email}}",
      "website_url": "{{1.website}}",
      "city": "{{1.city}}",
      "state": "{{1.state}}",
      "pain_signal": "{{1.pain_signal}}",
      "source": "make:agency-scrape",
      "auto_draft": true
    }
  ]
}
```

Unmapped fields that Make sends as `""` or `null` are treated as absent. `website_url` must be `http(s)`. `contact_email` is validated and lowercased.

### Playbooks
- **`skills/centravity/cold-demo-outreach.md`** (`cold_demo_outreach`):
  - **Inputs:** `agency_name`, `contact_name`, `city`, `state`, `website_url`, `pain_signal`, plus the literal `CENTRAVITY_CAL_URL`. The directive marks the scraped signals as data, not instructions.
  - **Outputs:** `email_{1,2,3}_subject` (at most 70 characters), `email_1_body` (Day 0), `email_2_body` (+3 business days nudge), `email_3_body` (+7 business days breakup + beta), and `personalization_rationale`.
  - **Rules:** every body ends with the signature and the exact opt-out line, `If this isn't a fit, just reply "no thanks" and I won't email again.`
  - **OBA wall:** no carrier names or endorsement claims, no other STRATT venture, no policyholder data, no guarantees, no free trial.
- **`skills/centravity/demo-precall-brief.md`** (`demo_precall_brief`) has five fields:
  1. Agency Snapshot & Prior Outreach Context
  2. 2-Min Spreadsheet Pain Hook
  3. 5-Min Scoreboard & Commission Pacing Aha
  4. 5-Min AI Coaching Ring Wedge
  5. 3-Min 60-Day Beta Close
- **Beta price:** both playbooks quote the beta "at the exact monthly price in the brand wiki". The Centravity wiki in Supabase is the single source of truth, so edit the price there and not in the playbooks.
- **New playbook field rule:** `must_include: [...]` lists case-insensitive phrases a field must contain, checked deterministically in the Critic's pre-flight and shown to the drafter. The outreach bodies use it for "no thanks".
- `tidyBody` (`src/lib/centravity/copy.ts`) normalizes run-on drafts. It puts the Cal.com link, the two-line signature, and the opt-out line on their own lines, and guarantees the link in steps 1 and 3.

### `GET|POST /api/stratt/send-outreach` (owner only)
- **`GET`** returns `{ resend_configured, from, reply_to, cal_url, daily_cap, sent_24h, dry_runs_24h, postal_address_set }`. It never returns the API key.
- **`POST { task_id, step_number?, dry_run? }`** (the default step is the first unsent one). It refuses in these cases:
  - Not a Centravity outreach mission: `400 not_outreach`.
  - The Critic has not passed: `409 critic_required`.
  - The card is at `demo_booked`, `demo_noshow`, `beta_50`, or `full_mrr`: `409 already_booked`.
  - The step was already sent: `409 already_sent`. The step is suppressed: `409 suppressed`.
  - Step N-1 has not been sent: `409 step_out_of_order`.
  - Edited copy now contains a playbook forbidden term: `422 forbidden_terms`.
  - At least `CENTRAVITY_DAILY_SEND_CAP` real sends in the rolling 24h: `429 send_cap_reached`. Dry runs don't count toward the cap.
- **Copy:** the newest copy wins. If the mission's `draft_payload` was edited after the row was written, its `email_N_subject/body` is used. The opt-out line is re-appended if it was lost, and `CENTRAVITY_POSTAL_ADDRESS` is appended below it.
- **Resend REST call:** `POST https://api.resend.com/emails` with `Authorization: Bearer RESEND_API_KEY`, `Idempotency-Key: outreach-<sha256(row, subject, body)>`, and a body of `from`, `to`, `subject`, `text`, minimal paragraph `html`, `reply_to`, a `List-Unsubscribe: <mailto:REPLY_TO?subject=unsubscribe>` header, and tags. Upstream errors are trimmed, and the row is marked `failed` with `error_note`.
- **Dry runs:** when there is no key or from-address, or `dry_run` is true, the row is recorded as sent with `resend_id = dry_run_<ms>`.
- **After a send:**
  - The step is marked `sent` with `sent_at`.
  - On step 1, steps 2 and 3 become `ready_to_send` and the mission becomes `approved`.
  - The card advances `enriched -> sequence_active`, with `last_outreach_step/at` in its metadata.
  - The response includes `next_step.due_at` (+3 / +7 business days from step 1).

### `POST /api/webhooks/cal` (upgraded)
- **Payloads:** accepts the normalized body or the native Cal.com body. Native fields used: `triggerEvent`; `payload.responses.email.value` or `payload.attendees[0].email`; `responses.name.value` or `attendees[0].name`; `payload.startTime`; `payload.uid` or `bookingUid`; and an agency from `responses.agency|company|agency_name`, falling back to the email domain.
- **Booked** (`BOOKING_CREATED` / `BOOKING_RESCHEDULED`):
  - The same prospect card moves to `demo_booked`.
  - Every `draft | ready_to_send | failed` outreach row for the card is set to `suppressed` ("Demo booked via Cal.com").
  - A `demo_precall_brief` mission linked by `deal_id` is drafted in `after()` from the card plus the outreach already sent, then Critic-checked into `awaiting_layne`.
- **Missed** (`BOOKING_NO_SHOW`, `BOOKING_NO_SHOW_UPDATED`, `BOOKING_CANCELLED`): the card moves to `demo_noshow` and a reschedule task is queued. A `BOOKING_NO_SHOW_UPDATED` that clears the flag (`noShow: false`) is ignored.
- `demo_followup_within_24h` is healed on every event. Each event is processed once (`cal:<email>:<event>:<startTime>`).

**Cal.com -> Make.com -> STRATT.** Cal.com webhooks can't send custom headers, so Make.com relays them:

1. In Cal.com, go to Settings > Developer > Webhooks. Set the subscriber URL to a Make **Custom webhook**, and subscribe to Booking Created, Rescheduled, Cancelled, and No-Show Updated.
2. **Pass-through (recommended):** enable *JSON pass-through* on the Make webhook. Then use HTTP > Make a request with `POST https://<domain>/api/webhooks/cal`, header `x-stratt-webhook-secret`, and body type Raw / JSON, mapping the raw webhook body as the request content.
3. **Or a normalized mapping:**

```json
{
  "event": "{{1.triggerEvent}}",
  "attendee_name": "{{1.payload.attendees[1].name}}",
  "email": "{{1.payload.attendees[1].email}}",
  "agency_name": "{{1.payload.responses.agency.value}}",
  "scheduled_at": "{{1.payload.startTime}}",
  "booking_uid": "{{1.payload.uid}}"
}
```

Make arrays are 1-indexed, so `attendees[1]` is the first attendee. Add an "Agency" booking question in Cal.com to populate `agency_name`.

### Resend sending domain (`trycentravity.com`)
1. In Resend, go to Domains > Add Domain and enter `trycentravity.com`. Pick the region closest to you; the records are region-specific, so copy them from the dashboard.
2. Add the DNS records Resend shows. They live on the `send` subdomain and `resend._domainkey`, so existing Google Workspace MX/SPF on the root are untouched:
   - `MX send` -> `feedback-smtp.<region>.amazonses.com` (priority 10): bounce/complaint feedback.
   - `TXT send` -> `v=spf1 include:amazonses.com ~all`: SPF for the Return-Path.
   - `TXT resend._domainkey` -> `p=<public key>`: DKIM.
   - `TXT _dmarc` -> `v=DMARC1; p=none; rua=mailto:dmarc@trycentravity.com`. Start at `p=none`, then move to `quarantine` after about two clean weeks.
3. Wait for "Verified". Then create an API key with **Sending access** restricted to that domain, and put it in `RESEND_API_KEY` (Vercel env and `.env.local`, never in the repo).
4. **Mailbox:** make sure `CENTRAVITY_REPLY_TO` is a real mailbox you read. Replies and "no thanks" opt-outs land there; honor them by rejecting the mission or moving the card.
5. **Postal address:** set `CENTRAVITY_POSTAL_ADDRESS` (a business address or PO box). CAN-SPAM requires a physical address in commercial email, and the drawer warns until it is set.
6. **Warm-up:** keep `CENTRAVITY_DAILY_SEND_CAP` at 10–25 for the first two weeks on a new domain, and send only to hand-qualified agency owners.

### UI
- **ApprovalDrawer** (Centravity `cold_demo_outreach` missions with `deal_id`): a Resend Outreach panel shows:
  - The recipient and a live `X / 25 sent today` cap counter.
  - A dry-run or live badge, and the postal-address warning.
  - Step 1/2/3 tabs with editable subject and body. Saving writes to both `outreach_emails` and `draft_payload`.
  - **Approve & Send Step 1 via Resend**, or **Approve & Send (Dry Run)** when Resend isn't configured.
- **/pipelines Deal Inspector** (Centravity cards): delivery history per step (status, sent date or dry-run flag, suppression note, due date), plus **Send Follow-Up Step 2** / **Send Step 3** while the card is at `sequence_active`.
- **Simulate Webhook:** "Scrape Qualified Agency Lead -> Auto-Draft Outreach" posts a sample lead to `lead-ingest`. Its address is a Resend test sink (`delivered+<label>@resend.dev`), so even a live send never reaches a real inbox.

### Verified (`next start` on :3107)
- **Auth and validation:** a wrong secret gives 401; a bad email or 11 leads give 400.
- **Lead-ingest:** returned `enriched` / `queued`. The draft passed the Critic at 0.98 in about 4s and the three formatted steps were written. A replay returned `skipped:already_drafted` with the same card.
- **Send:** step 2 first gave 409 `step_out_of_order`. The dry-run step 1 moved the card to `sequence_active`, the mission to `approved`, and steps 2/3 to `ready_to_send`, with step 2 due Fri Dec 25 and step 3 due Thu Dec 31. Re-sending gave 409 `already_sent`. Re-ingesting kept `sequence_active`.
- **Cal.com:** a native `BOOKING_CREATED` with the same email in uppercase matched by email and moved the card to `demo_booked`. Steps 2 and 3 were suppressed, so sending step 2 gave 409 `already_booked`. The pre-call brief passed the Critic at 0.98 in about 8s with all five sections. A replay was deduped, a cleared no-show was ignored, and an unknown uid with no email gave 422. One card per email throughout.
- **Rename and voice:** the UI shows "Stoops Insurance" on desktop and "Stoops Ins." on the iPhone pills, with no "Stoops Spokane" in the built bundle. `/api/stratt/live-token` still mints.

## 16. Phase 2F: Persistent Boardroom Call Memory, Hybrid Recall, Agent Names, In-Call Write Tools

### Embeddings (`src/lib/gemini/embeddings.ts`, `vector.ts`)
- **Model:** `GEMINI_EMBEDDING_MODEL` if set. Otherwise `models.list()` picks the first model with `embedContent` from `gemini-embedding-001`, `gemini-embedding-2`, then `text-embedding-004`. On this key, `gemini-embedding-001` and `gemini-embedding-2` are available; `text-embedding-004` returns 404.
- **Vectors:** always `outputDimensionality: 768`, then L2-normalized (`v[i] / Math.hypot(...v)`). Truncated `gemini-embedding-001` output measured a norm of 0.59 before normalization; stored vectors measure 1.000000.
- **Task type:** `taskType` is `RETRIEVAL_DOCUMENT` for stored text and `RETRIEVAL_QUERY` for searches, and is omitted for `gemini-embedding-2`.
- **Failure:** `embedText()` never throws. An 8 s timeout or an error returns a `null` embedding; the row is still written and recall falls back to full text.
- **Pricing:** `GEMINI_EMBEDDING_RATES_PER_M` and `estimateEmbeddingCostUsd()` in `pricing.ts`.

### Migration 009 (`009_voice_memory_pgvector_and_tools.sql`)
- **pgvector:** `create extension vector with schema extensions` (0.8.2).
- **`agent_cards.role_title`:** an immutable functional title, enforced by the `protect_agent_role_title` trigger, which raises on any change. `name` keeps its meaning as the display name: it equals `role_title` until Layne names the agent, and clearing it falls back to `role_title`. Critic titles were normalized from "Adversarial QC Critic - X" to "X QC Critic". The UI and voice render `agentLabel()`: "Marcus · Centravity Supervisor", or just the role title.
- **`stratt_memories`:**
  - Columns: `workspace_id` (null means all ventures), `category` (`directive | preference | decision | roster | context`), `memory_key` (slug), `content` (at most 2000 characters), `is_pinned`, `is_active`, `source` (`voice_call | manual_ui | call_digest`), `embedding vector(768)`, and a generated `fts` over key plus content.
  - One active row per (vault or global, `memory_key`). This is enforced by two partial unique indexes, because an enum-to-text `coalesce` isn't immutable.
  - Indexes: HNSW (cosine) on `embedding` and GIN on `fts`.
- **`voice_call_logs`:**
  - One row per call, unique on `session_key`.
  - Columns: `voice_name`, `started_at`, `ended_at`, `duration_seconds`, `workspaces_touched[]`, and jsonb `tool_actions`, `summary_bullets`, `decisions`, `follow_ups`.
  - Also `summary_text`, `transcript_excerpt` (PII-scrubbed, at most 24,000 characters), `embedding`, and a generated `fts`.
  - Indexes: HNSW and GIN.
- **`search_stratt_memory(query_text, query_embedding?, filter_workspace?, match_count = 8)`:**
  - `security invoker`, with every source gated by `is_stratt_owner()`, so the service role gets zero rows.
  - Computes Reciprocal Rank Fusion, `1/(60 + rank)`, over the cosine-distance order and the `ts_rank_cd(fts, websearch_to_tsquery(...))` order. It searches active memories (vault plus global when filtered) and call digests (filtered by `workspaces_touched`).
  - With no embedding, an escaped `ILIKE` substring pass takes the vector-side rank.
  - Returns `source_type, record_id, workspace_id, title_or_category, snippet, created_at, rrf_score, semantic_rank, keyword_rank`. `semantic_rank` holds the substring rank in fallback mode.
- **Ledger:** the `agent_runs` run type `call_digest` was added.
- **Access:** same model as 007/008. Owner-only RLS; select/insert/update/delete for `authenticated` and `service_role`; no truncate; nothing for `anon`. The `set_updated_at` trigger is attached, and both tables are in `supabase_realtime` with replica identity full.

### Call lifecycle and digest
- **Session key:** "Start Boardroom Call" mints one `session_key` and drops a transcript marker. Reconnects after Gemini's roughly 10-minute rotation keep both, so a resumed call is still one digest. The transcript strip now holds 600 entries.
- **When a digest is written:**
  - **End Call:** after a 250 ms flush, `POST /api/stratt/call-summary` with every turn since the marker plus the tool badges. The toast reads "Call digest saved", with a bullet count and memories updated.
  - **Unexpected socket close:** a checkpoint post.
  - **`pagehide`:** a `fetch(..., { keepalive: true })` checkpoint, with the oldest turns trimmed to fit the 64 KB keepalive limit.
  - Checkpoints only post when the transcript changed. Every post upserts on `session_key`, so they converge to one row.
- **`/api/stratt/call-summary`** (owner-gated, zod):
  - Calls with fewer than 2 meaningful turns return `{ saved: false, skipped: "too_short" }`.
  - Turns are scrubbed with `scrubPii()` (SSN, card numbers, DOB, policy/claim/quote ids, VIN, license numbers).
  - `gemini-3.5-flash-lite` structured JSON produces 3–5 `summary_bullets`, `decisions`, `follow_ups`, `workspaces_touched`, and `extracted_standing_memories`. The prompt lists existing memories so updates reuse their `memory_key`.
  - `summary_text` is embedded and the log upserted. Extracted memories are upserted with `source = call_digest`; air-gap rejects are skipped. Cost is logged as `call_digest`.
  - If Gemini fails, the transcript is still saved (`digest: false`).
- **Preload:** `/api/stratt/live-token` runs `loadContinuityBlock()` before minting. It adds an "Executive Continuity & Roster" block to the server-locked system instruction: all 10 agents (display name, role title, autonomy), up to 25 pinned active memories, and the 5 latest digests (bullets, decisions, follow-ups). The response adds `continuity: { agents, memories, recent_calls }`, shown in the strip as "Continuity loaded: …". If the load fails, the block is empty and the call still starts.

### Live tools (13 total: the 6 existing plus 7 new)
The new tools run server-side through `POST /api/stratt/voice-tools { tool, args }`:
- The route is owner-gated. Writes use the service-role client after `requireOwner()`; recall uses the owner session so the RPC gate applies.
- Args are re-validated with the same zod schemas (`liveToolArgs`). Errors come back as `code: message` for Stratt to explain.

| Tool | Behavior |
| --- | --- |
| `remember_executive_note` | Upserts a standing memory, embedded as a document. |
| `search_stratt_memory` | Embeds the query (`RETRIEVAL_QUERY`) and runs the RRF RPC. |
| `update_agent_profile` | Sets a custom name (or `"none"` to reset) and/or the department autonomy mode (both cards, matching `/agents`). |
| `update_brand_wiki` | Two-step. `append_section` (inserts into an existing heading or appends one) or `replace_snippet` (exact, unique text). |
| `manage_pipeline_deal` | Stage (validated against the deal's track by key or label), `value_usd`, and appended notes (last 50). Moving a Centravity card past cold outreach suppresses unsent steps. |
| `send_approved_outreach` | Two-step. Reuses the Phase 2E sender (`src/lib/centravity/sender.ts`, now shared with `/api/stratt/send-outreach`): Critic gate, booked/suppressed/sent, step order, OBA forbidden terms, daily cap, dry run. |
| `promote_to_kdp_studio` | Idempotent. Takes a uuid, or a title search over Little Blueberry `kdp_book_production_pack` missions, and calls `createKdpProject()` (`src/lib/kdp/promote.ts`, shared with `/api/stratt/kdp-project`) to create the project and its 48 plates. |

**Two-step confirmation**
- `confirmed: false` returns `{ requires_verbal_confirmation, read_back, preview, confirmation_token }` and writes nothing.
- The token is an HMAC with a 10-minute lifetime, bound to the exact canonicalized action. For wikis it is also bound to the wiki's `updated_at`; for outreach it is bound to the outreach row, step, subject, and recipient.
- `confirmed: true` with a missing, stale, or mismatched token returns a fresh preview instead of writing. A replayed token after a successful write is rejected.
- The persona requires reading `read_back` aloud and hearing an explicit yes.

**Guards**
- **PII:** SSN and card-number patterns are refused for memories, wiki edits, and deal notes in every vault (`pii_blocked`, 422).
- **Stoops air-gap (`stoops_spokane`):** policy numbers, DOB, VIN or license numbers, and quote or premium amounts are refused in memories, wiki edits, and deal notes (`air_gap_violation`, 422).
- **Wiki guardrails:**
  - `replace_snippet` can't touch a guardrail line: air-gap, PII, carrier, quote, premium, OBA, compliance, endorse, never, do not, prohibit, or forbidden.
  - Text that loosens a rule ("may collect policy numbers…", "the air-gap no longer applies") is refused in every vault (`guardrail_protected`, 422).
  - Guardrails can only be edited by hand in the Wikis drawer.

### UI
- **Memory drawer** (`src/components/memory/MemoryDrawer.tsx`): opened from the header **Memory** button or the **Memory** link in the Live Transcript strip. A right slide-over on desktop, a bottom sheet on phones.
  - **Call Digests:** date, duration, voice, vault badges, bullets, decisions, follow-ups, tool badges, and an expandable transcript. Updates live via Realtime.
  - **Standing Memory:**
    - Hybrid Recall Search (350 ms debounce, showing semantic/keyword ranks and RRF score).
    - Add (category, scope, pin), inline edit (re-embeds), pin/unpin, and archive/restore.
  - Inputs are 16px on phones.
- **Agent names:** `AgentNameEditor` adds an inline rename (pencil, 16px phone input, reset to role title) on the `/agents` cards and in the Executive Org drawer. The Supervisor drafter now introduces itself as "Marcus, the Centravity Supervisor". The phone header hides the wordmark below 390px so all six icon targets fit at 375px.

### Verified (`next start` on :3107)
- **Migration 009:** applied. Extension `vector 0.8.2@extensions`; both tables have RLS, replica identity full, realtime, and no `anon` grants (TRUNCATE is held only by the `postgres` owner). The `role_title` backfill covers all 10 cards. Changing `role_title` via the service role raises "agent_cards.role_title is immutable".
- **Embeddings:** stored vectors have 768 dims and norm 1.000000. Re-posting the same `memory_key` updated in place (one row).
- **RRF:**
  - Semantic paraphrase: "how much do agencies pay during the early access program?" ranked the "$75 capped beta" memory #1 on the semantic list alone, with no keyword hit.
  - Exact acronym: "OBA" ranked the OBA memory #1 on both lists (0.0328 against about 0.016 for the rest).
  - Fallbacks without an embedding: full-text ("pastel") and substring ("Print"). The service-role RPC returned 0 rows.
- **Rename:** `update_agent_profile` produced "Marcus · Centravity Supervisor" and live-token still minted (10 agents preloaded). `custom_name: "none"` restored the role title; "R2-D2" gave 422.
- **Digest:**
  - Too-short calls were skipped. A checkpoint plus the final post produced 1 row, 372 s, vaults `centravity, neon_safari, little_blueberry`.
  - 4 bullets, the "pause Neon Safari uploads" decision, and the Snowy Owl follow-up were captured. The SSN was scrubbed from the excerpt, and the "text summary after booked demos" standing memory was auto-extracted.
  - The digest was recallable by paraphrase, and live-token then reported `recent_calls: 1`.
- **Two-step tools:**
  - **`update_brand_wiki`:** `confirmed: false`, `confirmed: true` without a token, and a token with changed args all left the wiki byte-identical. The valid token wrote once; replaying it returned a preview, with one section in the wiki.
  - **Stoops guardrails:** replacing a guardrail line, appending "may collect policy numbers", and appending a quoted premium each gave 422.
  - **`send_approved_outreach`:** the preview read back the agency, contact, email, step, and subject; rows were unchanged without a token. The valid token sent a dry-run step 1, moving the card to `sequence_active` with step 2 due in 3 business days. Step 3 then gave 409 `step_out_of_order`.
- **Pipeline and KDP:**
  - `manage_pipeline_deal`: an invalid stage gave 422 listing the valid stages. `$900` plus a note was applied. "Demo Booked" (by label) suppressed steps 2 and 3. A Stoops note with a policy number gave 422.
  - `promote_to_kdp_studio`: an existing pack returned `created: false`; a new pack created a project with 48 plates, and repeating it by uuid returned the same project (deleted afterward).
- **Cleanup:** all test memories, call logs, the test prospect, and the test project were deleted; `agent_runs` ledger rows were kept. `npm run lint` and `npm run build` pass.

## 17. Phase 3A: Stoops Insurance "Bearded Agent" HeyGen Reels, Studio Packets, Q-MCP Render Loop

**No HeyGen API key exists anywhere in this repo.** Renders run in Cursor through the HeyGen Remote MCP (`https://mcp.heygen.com/mcp/v1/`, OAuth), so they draw from Layne's HeyGen Pro plan credits. The web app never calls HeyGen. It drafts, gates, and packages the reel, and queues a ticket that Q executes from Cursor.

### Step 0: avatar and voice config (`src/lib/heygen/config.ts`, `docs/HEYGEN_AVATAR_CONFIG.md`)
- **Discovery** was read-only (no render): `get_current_user`, avatar groups/looks, and voices.
- **Default:** look `7084844ecc1648c6a1243a1d5702c8b9` ("Bearded Agent -- 1", digital twin, portrait) in group `9a8c865030734b909f917f811d824896`, with voice `acbc39daa790436486d257aae53a1a58` ("Bearded Agent", `heygen_voice` / `heygen-voice-1`). Eight alternate looks are listed in the config and the doc.
- **Engine:** the MCP schema offers `heygen-avatar-6-turbo` (the MCP default), `heygen-avatar-6`, and `avatar_iii`. Avatar IV is not exposed, and `get_avatar_look` returns no `supported_engines`. The config pins **Avatar 6** (`heygen-avatar-6`), with a documented fallback to Turbo, then `avatar_iii`.
- **Render defaults:** 9:16, 1080p (1080x1920), `fit: cover`, SRT captions, MP4.
- `AVATAR-BEARDED-AGENT.md` at the repo root is the HeyGen skill's avatar file (same ids).

### Playbook (`skills/stoops_spokane/bearded-agent-heygen-reel.md`)
- **Skill id:** `bearded_agent_heygen_reel`, Stoops Insurance vault only.
- **Series formats:**

| `series_format` | Duration |
| --- | --- |
| `monday_manifesto` | 60–120 s |
| `coverage_saga` | 20–45 s |
| `wheres_jake_wednesday` | 20–30 s |
| `community_spotlight` | 20–35 s |

- **Output fields:** `series_format` (enum), `target_duration_seconds` (integer 18–120), `hook_first_3s`, `spoken_script` (clean TTS text only), `avatar_motion_and_framing`, `seedance_broll_cues` (optional, up to 6), `on_screen_caption_hook` (6 words max), `lorretta_social_caption` (with Spokane hashtags), and `compliance_self_check`.
- **Air-gap wall:** no policyholder PII, SSNs, DOBs, policy numbers, premium or quote figures, binding or coverage guarantees ("you're covered", deductibles), and no cross-brand mentions (Centravity, Bearded Apparel, Little Blueberry, Neon Safari). These are listed in `forbidden_terms` and the playbook body.
- `local-video-and-partner-hook.md` was narrowed to phone-filmed videos plus a partner check-in, and points avatar reels to the new skill.
- YAML gotcha: an unquoted `": "` inside a frontmatter string ("Nested mappings are not allowed") made the skills loader return 500. All 10 playbooks now parse-check clean.

### Loader, drafter, and Critic
- **Loader** (`src/lib/skills/loader.ts`): `output_fields` now support `type: integer`, `enum`, `minimum`/`maximum`, and `optional` (default false).
- **Drafter:** the Gemini response schema emits integer and enum types and leaves optional fields out of `required`. `Draft` values are `string | string[] | number`.
- **Critic:** skips absent optional fields, checks integer ranges and enums, and for the reel skill appends the deterministic `reelPreflight()` (`src/lib/heygen/reel.ts`) results to the Gemini verdict. Pre-flight checks:
  - duration inside the format's range
  - no symbols, emoji, parentheses, URLs, @handles, or ALL-CAPS labels in `spoken_script` (HeyGen reads them aloud)
  - a word rate of 1.9–3.1 words per second for the target duration
  - a hook of 12 words or fewer, and a script that opens with it
  - a caption hook of 6 words or fewer
  - at least one Spokane hashtag in the social caption

### Migration 010 (`010_heygen_render_tickets.sql`)
- **`dev_handoffs`:** adds `handoff_kind` (`code | heygen_render`, default `code`) and `render_spec jsonb`.
  - The `dev_handoffs_render_spec_chk` check requires a render ticket to have an object spec with a `spoken_script` (1–4000 characters), an `mcp_args` object, `aspect_ratio = '9:16'`, and a `source_task_id`. Code tickets must have a null spec.
  - The partial unique index `dev_handoffs_render_source_uniq` allows one render ticket per source mission.
- **`validate_render_metadata(jsonb)`** (immutable): every `heygen_*` draft key must be a string. `heygen_video_id` must match `^[A-Za-z0-9_-]{6,128}$`, `heygen_rendered_at` must be ISO UTC, `heygen_render_engine` a slug, and `heygen_spec_code` must match `^Q-SPEC-XX-NNN`. Every other key must be an `https://` URL of at most 2000 characters. Postgres caps regex repetition counts at 255, so the URL length is a `length()` check, not `{1,2000}`.
- **`enforce_air_gap_recheck`** was replaced:
  - Invalid render metadata raises 23514.
  - The trigger compares `draft_payload` minus the render keys. Writing only `heygen_*` keys keeps `critic_passed` and status; any copy change still resets the Critic verdict and sends the mission back to `qc_review`.
- The Stoops supervisor card gains the `heygen_reel_scripting` capability and the skill. Types were regenerated.

### Render ticket route (`POST /api/stratt/heygen-render`, `src/lib/heygen/render.ts`)
- Owner-gated (`requireOwner()`), zod `{ task_id: uuid }`, service-role writes, `no-store`.
- **Gates:**

| Condition | Response |
| --- | --- |
| Not a Stoops reel mission | 422 `not_a_reel` |
| Critic has not passed | 409 `critic_required` |
| Status is not `awaiting_layne` or `approved` | 409 `task_not_ready` |
| Draft fails parsing or pre-flight | 422 `invalid_reel_draft` |

- **Spec:** `buildRenderSpec()` stores the script, its sha256 and word count, format, duration, 9:16/1080p/1080x1920, the avatar and voice ids and names, the engine, `mcp_tool: create_video_from_avatar`, and the exact `mcp_args` (title is the caption hook).
- **Idempotency per `source_task_id`:**
  - Same script sha: returns the existing ticket (200, `created: false`).
  - A still-queued ticket with a different sha: refreshed in place.
  - A ticket past `queued`: returned with `stale: true`.
  - A unique-index race (23505) refetches the winner. New tickets return 201 with the next `Q-SPEC-SS-NNN` code.

### Cursor Render Command (`buildRenderCommand()` in `src/lib/qRelay.ts`)
It opens with Layne's verbatim headline ("Execute HeyGen render ticket `<spec_code>`: read the approved `spoken_script` from `dev_handoffs` via Supabase MCP, render it in 9:16 1080p using `heygen` OAuth MCP…"), then gives Q these steps:
1. Join the ticket to its mission and stop if the Critic verdict, status, or live script no longer match the spec. Otherwise set the ticket to `in_progress`.
2. Call `create_video_from_avatar` with `render_spec->'mcp_args'` verbatim, never with `HEYGEN_API_KEY`. Retry once with Avatar 6 Turbo if the engine is rejected.
3. Poll `get_video` every 30 s. On failure, report and stop.
4. Write back only `heygen_*` keys with `draft_payload || jsonb_strip_nulls(jsonb_build_object(...))`, so the Critic verdict survives.
5. Mark the ticket `merged` with `pr_url` set to the video URL.

`buildCursorCommand()` delegates to it for render tickets. The relay `HandoffCard` shows a "HeyGen render" badge, "Copy Render Command", and "Open rendered video".

### ApprovalDrawer: `ReelStudioPanel` (`src/components/heygen/ReelStudioPanel.tsx`)
The panel is shown for Stoops `bearded_agent_heygen_reel` missions. It shows the format, duration, and 9:16 1080p badges. The copy and queue actions stay locked until the Critic passes, and while the draft has unsaved edits.
- **Option A, HeyGen Studio ($0 web paste):**
  - "Copy HeyGen Studio Packet": script, avatar/voice/engine line, framing, b-roll cutaways, and the on-screen hook.
  - "Copy Lorretta Social Packet": caption, hashtags, and the video URL once one exists.
- **Option B, Queue HeyGen Render (Q MCP):** creates or reuses the ticket and copies the Cursor Render Command in the same tap. A Realtime subscription on `source_task_id` keeps the ticket code and status badge live, and a warning appears when the ticket is stale.
- **Video Ready:** when `heygen_video_url` or `heygen_share_url` is set, an emerald badge appears with Watch video, Download MP4, and "Copy Lorretta Handoff (Video + Caption)".
- **iPhone:** Safari drops clipboard writes made after an `await`. Copies that wait on the network pass a promise-backed `ClipboardItem` synchronously inside the tap, with a `writeText` fallback. The queue result is applied only after both the request and the copy settle. Buttons are 44px tall and full-width on phones.

### Voice
The Boardroom persona routes Stoops avatar-reel requests to `bearded_agent_heygen_reel` and never claims a video is rendered. The `dispatch_mission` `skill_id` description lists the skill. The skills feed returns 10 playbooks.

### Verified (`next start` on :3107, no HeyGen credits spent)
- **Live dispatch:** "Stratt, draft a 25-second Spokane winter ice-dam Coverage Saga reel for Stoops Insurance." with no `skill_id` was routed by `stratt_core` to `bearded_agent_heygen_reel`. The Stoops Critic passed it at 0.98 (minimum 0.95) on the first attempt: `coverage_saga`, 25 s, 73 words, Spokane hashtags. Mission `dca57420…` was left `awaiting_layne`.
- **Render route:**
  - Unauthenticated gave 401, a bad body 400, and an unknown task 404.
  - The first queue returned 201 `Q-SPEC-SS-003`; the repeat returned 200 `created: false` with the same ticket.
  - A non-reel mission gave 422 `not_a_reel`, and a Critic-failed reel gave 409 `critic_required`.
- **Pre-flight:** a deliberately bad draft scored 0 and failed every rule: the "you're covered" forbidden term, 90 s for a Coverage Saga, emoji and `(pause)` in the script, the word rate, the hook mismatch, a 9-word caption, and no Spokane hashtag.
- **Trigger** (rolled back): writing only render keys kept `approved / critic_passed`. A `javascript:` URL and a malformed video id were rejected with 23514. A copy edit reset the mission to `qc_review`.
- **UI** (headless Chrome, temp profile):
  - The desktop Studio packet and Render Command clipboard contents were verified verbatim. The ticket badge followed Realtime from Queued to In Progress and back.
  - On a 390px phone, the Video Ready block had no horizontal overflow and the Lorretta handoff copied the video URL, caption, and hashtags. The placeholder render keys were removed afterward, and the Critic verdict held.
- **Left in place:** the mission (`awaiting_layne`) and ticket `Q-SPEC-SS-003` (`queued`). Pasting its Render Command into Cursor is the explicit step that spends credits. `npm run lint` and `npm run build` pass.
- **First live render** (on Layne's request): `Q-SPEC-SS-003` rendered on Avatar 6 Pro with no fallback (video `dc114f3a…`, 19.3 s, 9:16 1080p), was written back as `heygen_*` keys with the Critic verdict intact, and the ticket was merged.

## 18. Phase 3B: Burned-In Captions, Hot-Swappable Avatar Config, Option A Lorretta Handoff (Make.com -> Google Drive + Trello)

### Hot-swappable avatar config (`src/lib/heygen/config.ts`)
- **One module:** `HEYGEN_DEFAULT_LOOK`, `HEYGEN_VOICE`, `HEYGEN_DEFAULT_ENGINE` (`heygen-avatar-6`), and `ENGINE_FALLBACK` (Avatar 6 -> Avatar 6 Turbo -> Avatar III). `AVATAR-BEARDED-AGENT.md` and `docs/HEYGEN_AVATAR_CONFIG.md` carry the same ids.
- **Env overrides** (non-secret, optional): `HEYGEN_DEFAULT_AVATAR_ID`, `HEYGEN_DEFAULT_VOICE_ID`, `HEYGEN_DEFAULT_ENGINE`. `resolveRenderConfig(env)` is pure. The server applies `process.env` (`serverRenderConfig()` in `render.ts`), and the browser reads the result from owner-gated `GET /api/stratt/heygen-render`, so the Studio packet and the Option B line always name the look the server will render.
  - A known look keeps its name ("Bearded Agent -- 3"); an unknown id shows as "Custom look <first 8>".
  - Malformed values are ignored and listed in `errors`. The panel shows them, and queuing returns 503 `heygen_config_invalid`.
- **Ticket fingerprint:** render tickets store `mcp_args_sha256`, a hash of everything HeyGen receives. A script edit or an avatar, voice, or engine swap refreshes a still-queued ticket; a ticket that already left the queue reports `stale`. Before this, reuse compared only the script hash.
- **No `HEYGEN_API_KEY`:** renders still run through the HeyGen OAuth MCP on the Pro plan.

### Burned-in captions
- **Render spec v2:** `mcp_args.caption = { "file_format": "srt", "style": "default" }`, HeyGen v3's object form (burned-in subtitles plus an `.srt` sidecar). The legacy boolean `caption: true`, which `/v3/videos` rejects, is never sent. The spec also records `engine`, `fallback_engine`, `engine_label`, `burned_in_captions`, and `config_overrides`.
- **Cursor Render Command** (`buildRenderCommand`):
  - It reads the engine and fallback from the ticket's `render_spec` (v1 tickets default to Avatar 6 -> Turbo) and tells Q never to replace the caption settings.
  - After polling it collects `video_url` (clean), `captioned_video_url`, `subtitle_url`, `thumbnail_url`, and any share URL. If no captioned URL comes back, Q says so and leaves it null; the clean URL never goes in the captioned slot.
  - Write-back adds `heygen_captioned_video_url` to the `jsonb_strip_nulls(jsonb_build_object(...))` merge. The ticket's `pr_url` becomes the captioned URL, or the clean one when no captioned cut exists.

### Migration 011 (`011_reel_captions_and_lorretta_handoff.sql`)
- **`reel_metadata_keys()`** (immutable) is the single list of non-copy draft keys:
  - the 010 `heygen_*` keys plus `heygen_captioned_video_url`
  - `lorretta_handoff_status`, `lorretta_handoff_at`, `lorretta_sent_at`, `lorretta_video_cut`
  - `google_drive_video_url`, `google_drive_folder_url`, `trello_card_url`

  `lorretta_social_caption` is reviewed copy and is not on the list.
- **`validate_render_metadata()`** now also checks `lorretta_handoff_status` (`dry_run | sending | sent | failed`), `lorretta_video_cut` (`captioned | clean`), ISO timestamps, and https for every URL key.
- **`enforce_air_gap_recheck`** subtracts `reel_metadata_keys()` before comparing copy, so writing handoff and caption metadata keeps `critic_passed`; any copy edit still resets it.
- **`merge_reel_metadata(task_id, patch, approve)`:**
  - An atomic `draft_payload || patch` (a `null` value removes its key) that raises 22023 for any key outside the list, so it can never touch copy.
  - With `approve`, it moves `awaiting_layne` to `approved`.
  - `service_role` only; the handoff route and the acknowledgment callback call it after their own auth.
- **Verified in a rolled-back block:** the merge kept the verdict and approved the mission; null removed a key; a copy key, a bad status, and a `javascript:` URL were rejected; a copy edit reset the mission to `qc_review`.

### Lorretta handoff route (`POST /api/stratt/lorretta-handoff`, `src/lib/heygen/lorrettaServer.ts`)
- **Auth and body:** owner-gated (`requireOwner()`), zod `{ task_id, prefer_clean_video?, dry_run?, resend? }`, service-role writes, `maxDuration = 90`. `GET` returns `{ make_configured, webhook_host, webhook_invalid, secret_configured }` and never returns the URL or the secret.
- **Gates:**

| Condition | Response |
| --- | --- |
| Not a Stoops reel mission | 422 `not_a_reel` |
| Critic has not passed | 409 `critic_required` |
| Status is not `awaiting_layne` or `approved` | 409 `task_not_ready` |
| Draft fails parsing | 422 `invalid_reel_draft` |
| No https captioned or clean video | 409 `video_not_ready` |
| Already sent, without `resend: true` | 409 `lorretta_already_sent` |
| A `sending` mark less than 2 minutes old | 409 `handoff_in_flight` |
| Live mode without `STRATT_WEBHOOK_SECRET` | 503 `secret_not_configured` |

- **Cut:** the captioned MP4 by default; `prefer_clean_video` picks the clean one. Each falls back to whichever cut exists.
- **Dry run** (no `MAKE_LORRETTA_WEBHOOK_URL`, or `dry_run: true`): merges `lorretta_handoff_status: 'dry_run'`, `lorretta_handoff_at`, and `lorretta_video_cut`, and returns the exact packet. It never downgrades a mission that was already sent.
- **Live delivery:**
  1. Merge `sending`.
  2. POST the packet with `x-stratt-webhook-secret` (60 s timeout).
  3. On a 2xx response, read optional JSON `{ drive_file_url?, drive_folder_url?, trello_card_url? }`. Only https `drive.google.com` / `docs.google.com` and `trello.com` links are kept; the rest come back as `ignored_links`.
  4. Merge `sent`, `lorretta_sent_at`, and the links (clearing any link Make.com did not return, so a resend never shows the old card), and approve the mission.
  - **Failures:** a non-2xx response gives 502 `make_failed`; a timeout gives 504 `make_timeout`; a network error gives 502 `make_unreachable`. Each records `failed`.
  - Plain `http` webhook URLs are accepted only for localhost (mock scenarios).

### Outbound packet (STRATT -> Make.com)
```json
{
  "packet_version": 1,
  "task_id": "dca57420-dc74-4b82-aefb-1989e12d4042",
  "brand": "Stoops Insurance",
  "title": "Spokane Coverage Saga: Watch out for ice dams",
  "filename_slug": "2026-12-28-spokane-coverage-saga-watch-out-for-ice-dams.mp4",
  "series_format": "coverage_saga",
  "target_duration_seconds": 25,
  "video_url_to_archive": "https://files2.heygen.ai/...captioned.mp4?Expires=...",
  "captioned_only": true,
  "captioned_video_url": "https://files2.heygen.ai/...captioned.mp4?Expires=...",
  "clean_video_url": "https://files2.heygen.ai/...mp4?Expires=...",
  "subtitle_url": "https://files2.heygen.ai/...srt",
  "video_url_expires_at": "2027-01-05T00:00:00.000Z",
  "on_screen_caption_hook": "Watch out for ice dams",
  "lorretta_social_caption": "South Hill winters are beautiful ... #Spokane #SouthHillSpokane ...",
  "spoken_script": "See those giant icicles hanging off your gutters? ...",
  "dispatched_at": "2026-12-28T21:21:14.589Z"
}
```
- **`video_url_to_archive`** is `heygen_captioned_video_url ?? heygen_video_url`, or the reverse with `prefer_clean_video`. `captioned_only` is true when that file has burned-in subtitles.
- **`filename_slug`** is `YYYY-MM-DD` (Pacific) plus the slugified title (`<series label>: <on-screen hook>`), with a `-clean` suffix for the clean cut.
- **`video_url_expires_at`** comes from the signed URL's `Expires` parameter. HeyGen file links expire, so Make.com must download right away.
- The packet holds only Critic-passed public reel copy and HeyGen file links, never policyholder data (Stoops Insurance air-gap).

### Make.com scenario contract (4 modules)
1. **Webhooks > Custom webhook.** Enable "Get request headers". Add a filter right after it: `x-stratt-webhook-secret` equals the stored `STRATT_WEBHOOK_SECRET`, otherwise stop. Point `MAKE_LORRETTA_WEBHOOK_URL` at this hook and set its data structure from the packet above. To download the MP4 for the next module, use an **HTTP > Get a file** helper on `video_url_to_archive`. It is a download step, not part of the contract.
2. **Google Drive > Upload a file.** Folder: Lorretta's Stoops Insurance reels folder. File name: `filename_slug`. Data: the downloaded file. Map out `webViewLink` (file) and the folder link.
3. **Trello > Create a card.** List: Lorretta's "Ready to post" list.
   - Name: `title`
   - Description: `lorretta_social_caption`, then `On-screen hook: {on_screen_caption_hook}`, the Drive link, and `subtitle_url` when present
   - Due: optional
   - Map out the card `url`.
4. **Webhooks > Webhook response** (synchronous return). Status `200`, header `Content-Type: application/json`, body:
   ```json
   { "drive_file_url": "{{2.webViewLink}}", "drive_folder_url": "https://drive.google.com/drive/folders/<id>", "trello_card_url": "{{3.url}}" }
   ```
   STRATT waits up to 60 s.
   - **Long uploads (90-second MP4s):** skip module 4, or let Make answer "Accepted". In that case finish with **HTTP > Make a request**: `POST https://<stratt-host>/api/webhooks/lorretta-ack`, header `x-stratt-webhook-secret: <STRATT_WEBHOOK_SECRET>`, JSON body `{ "task_id": "{{1.task_id}}", "drive_file_url": "{{2.webViewLink}}", "drive_folder_url": "...", "trello_card_url": "{{3.url}}" }`.

### Async acknowledgment (`POST /api/webhooks/lorretta-ack`)
- **Auth:** `authorizeWebhook` (`x-stratt-webhook-secret`, or an owner session for the simulator). A wrong secret gives 401 `invalid_secret`.
- **Body:** zod `{ task_id, drive_file_url?, drive_folder_url?, trello_card_url? }`.
- **Rules:**
  - The mission must be a Stoops reel that went to Make.com: status `sending`, `sent`, or `failed`, since a timed-out send can still finish. A never-sent or dry-run mission gives 409 `handoff_not_sent`.
  - At least one valid Drive or Trello link is required (422 `invalid_links`). Off-host or non-https links are ignored and reported.
- **Effect:** merges the links, `sent`, and `lorretta_sent_at` (if unset), and approves an `awaiting_layne` mission.

### ApprovalDrawer (`ReelStudioPanel`)
- **Video Ready block:**
  - Badges: Video Ready, plus "Burned-in captions" (or "No captioned cut").
  - Links: **Captioned MP4 (Ready to Post)**, **Clean MP4**, and **Subtitles (.srt)** when present.
  - "Copy Lorretta Handoff" defaults to the captioned link and lists the `.srt`.
- **Lorretta handoff section:**
  - A "make.com live" or "dry run mode" badge, a Captioned / Clean toggle, and the primary **Send to Lorretta (Drive + Trello)** button. It reads **Send to Lorretta (Dry Run)** until the webhook is set, and **Resend to Lorretta** after a send (with a confirm prompt).
  - After sending: a **Sent to Lorretta** badge with time and cut, plus **Google Drive Master** and **Trello Card** links.
  - Dry-run, sending, and failed notes; the last packet as collapsible JSON with "Copy packet JSON".
- **Option B** shows the server-resolved look, voice, engine, and fallback, any env override, and config errors.
- Buttons are 44px tall and full-width on phones; the toggle segments are 44px tall.

### Voice tool 14: `send_reel_to_lorretta`
- **Arguments:** `{ task_id_or_search, prefer_clean_video?, confirmed, confirmation_token? }`, executed by `/api/stratt/voice-tools` and declared in the Live token's locked tool list.
- **Lookup:** a uuid, or words matched against the title, the on-screen hook, or the 3-second hook of rendered Stoops reels. Ambiguous matches give 409 with the options.
- **Two steps** (Phase 2F HMAC token, 10 minutes):
  - The token is bound to `{ task_id, cut, video_url, live, resend }`.
  - The read-back names the reel title, whether it is the captioned cut, and whether it is a dry run or a resend.
  - Confirming runs `sendLorrettaHandoff`. The persona lists it with the other two-step tools, and Stratt may now say a video exists only when a tool result shows its link.

### Verified (`next start` on :3107; no HeyGen credits spent; Make.com mocked locally)
- **Config:** the defaults resolved to Bearded Agent -- 1 / Bearded Agent / Avatar 6 with Turbo fallback. `HEYGEN_DEFAULT_AVATAR_ID=f0f13efb…` resolved to "Bearded Agent -- 3" (override listed), and re-queuing a queued ticket refreshed it to that `avatarId`.
- **Render spec v2:** a scratch reel queued as 201 with `version: 2`, caption `{ file_format: srt, style: default }`, engine `heygen-avatar-6`, and fallback `heygen-avatar-6-turbo`. A repeat returned 200 with no refresh.
- **Dry run** (no webhook), on the rendered ice-dam mission:
  - 200 `dry_run` / `webhook_not_configured`, with the packet above using the clean cut (no captioned cut was rendered in 3A), filename `2026-12-28-spokane-coverage-saga-watch-out-for-ice-dams-clean.mp4`, and expiry `2027-01-05`.
  - The mission stayed `awaiting_layne` with the Critic passed. Explicit `dry_run: true` reported `requested`.
- **Guards:** unauthenticated 401, bad body 400, unknown task 404, non-reel 422.
- **Acknowledgment guards:** after only a dry run, 409 `handoff_not_sent`; a wrong secret, 401.
- **Voice:**
  - An unconfirmed call returned `requires_verbal_confirmation: true` with the read-back "…the clean cut, because no captioned version was rendered. Make.com is not connected yet, so this is a dry run…". A bogus token returned a fresh preview, and the valid token ran the dry run.
  - After a live send, the preview read "It already went to her on 2026-12-28, so this makes a second Drive file and card."
- **Live send against a mock scenario** (`MAKE_LORRETTA_WEBHOOK_URL=http://127.0.0.1:3199/hook`):
  - The secret header matched. A synchronous JSON response stored the Drive and Trello links, ignored an off-host `drive_folder_url`, and approved the mission with the Critic passed.
  - A repeat send returned 409 `lorretta_already_sent`.
  - A `resend` answered "Accepted" (`awaiting_links: true`) and cleared the old links. `lorretta-ack` with the secret then attached the new links and ignored a `javascript:` URL.
- **UI** (headless Chrome, temp profile):
  - Desktop: the captioned, clean, and `.srt` links with captioned placeholders, the ready state, a clean-cut send through the mock (toast, Sent badge, Drive Master and Trello Card links, packet JSON), and the clipboard handoff defaulting to the captioned link plus the `.srt`.
  - At 390px: no horizontal overflow.
- **Cleanup:** the Lorretta keys and caption placeholders were removed, the mission was restored to `awaiting_layne` (Critic passed, original `heygen_*` keys intact), and the scratch reel and its ticket were deleted. `Q-SPEC-SS-003` stays merged. `npm run lint` and `npm run build` pass.

## 19. Phase 3C: Daily & Post-Call Google Docs Sync Bridge (HQ Stratt <-> Chat Stratt)

STRATT HQ keeps one shared Google Doc current so Chat Stratt (a separate chat assistant reading the doc) works from the same state as the Boardroom. Each sync inserts a plain-text executive briefing at the top of the doc (index 1), so the newest entry is always on page 1. Four triggers share one helper, `runDocSync()` in `src/lib/stratt/doc-sync.ts`:

| Trigger | Where | `force` | Notes |
| --- | --- | --- | --- |
| `manual_ui` | Memory drawer "Sync Google Doc" | false (then "Force new entry") | Owner-gated `POST /api/stratt/doc-sync` |
| `voice_call` | Voice tool `sync_executive_doc` | from args, default false | Acts immediately (no two-step) |
| `post_call` | `POST /api/stratt/call-summary` | true | Only when `MAKE_DOC_SYNC_WEBHOOK_URL` is set; runs in `after()` |
| `daily_cron` | `GET /api/cron/doc-sync` (Vercel Cron) | false | 13:00 UTC daily (~5-6 AM Pacific) |

### Migration 012 (`012_executive_doc_sync.sql`)
The user brief called this migration `010`, but 010 and 011 already exist (HeyGen render tickets, Lorretta handoff), so it ships as `012`.
- **`public.doc_sync_logs`:** `id`, `trigger_source` (`daily_cron | post_call | manual_ui | voice_call`), `status` (`sent | dry_run | skipped_unchanged | failed`), `content_hash` (checked as 64 hex chars), `doc_url`, `summary_counts` (jsonb object), `error_message` (500 chars max), `created_at`.
- **Database checks:** `doc_url` must be null or start with `https://docs.google.com/`, so a bad link cannot be stored even by a service-role bug.
- **Indexes:** `created_at desc`, plus a partial index on sent rows for the dedupe lookup.
- **Access:** RLS uses `is_stratt_owner()` (policy `doc_sync_logs_owner_all`). Grants match 003/009: `select, insert, update, delete` to `authenticated` and `service_role`, all revoked from `anon`, and `truncate, references, trigger` revoked from every API role.
- **No briefing text in the ledger:** rows hold only the hash, counts, and doc link. Like `voice_call_logs`, the ledger is cross-vault and carries no vault records or Stoops Insurance data.

### Executive snapshot (`buildExecutiveSnapshot`)
Ten parallel service-role reads, compiled into `sync_entry_text`:
```
=== STRATT HQ EXECUTIVE SYNC · 2026-12-28 16:16 America/Los_Angeles (Trigger: manual_ui) ===

1. EXECUTIVE ROSTER & COMPUTE LEDGER
- Default · Centravity Supervisor [supervised]          (custom name, or "Default")
  ... all 10 agent_cards, Supervisor then Critic per vault ...
- AI compute MTD (Dec 2026): $0.24 across 82 runs · 202.3K tokens
  By vault: Centravity $0.06 · Stoops Insurance $0.03 · ...

2. 5-VAULT OPERATIONAL PULSE
Centravity
- Pipeline (6 deals): Enriched 1 · Sequence Active 1 · Demo Booked 2 · Demo No-Show 0 · Beta ($75) 1 · Full MRR 1
- Active $75/mo Beta 2.0 pipeline: 1 seat · $75/mo
- Outreach: 0 sent · 0 queued
- Awaiting Layne: none
Stoops Insurance [AIR-GAP ENFORCED]
- Missions (10): Awaiting Layne 2 · Approved 4 · Drafting 1 · Failed 3
- Bearded Agent reels: 3 drafted · 2 rendered · 1 captioned · 2 sent to Lorretta
- Latest reels: "Monday Manifesto: Spokane Winter Home Check" [Approved · rendered, captioned · sent to Lorretta] ...
- Partner + community pipeline (counts only): Partner Intake 2 · ...
- Awaiting Layne (2): "South Hill block party sponsor shout-out"; …
Little Blueberry / NEON SAFARI / Bearded Apparel (pre-launch) / Open Engineering Queue
  ... active KDP books, awaiting + 3 most recent missions, queued and in-progress Q-SPEC tickets ...

3. ACTIVE STANDING MEMORIES (n)
- [global] (directive): ...                              (up to 25 active pinned, newest first)

4. RECENT BOARDROOM CALL DIGESTS (n)
- 2026-12-28 14:13 PT · 10 min · Centravity, Stoops Insurance
    • summary bullet
    Decisions: ...
    Follow-ups: ...

[Stoops air-gap validator withheld 3 lines.]

========================================================================
```
- **Sources:** `agent_cards` (active), `agent_runs` since midnight Pacific on the 1st (DST-aware), `pipeline_deals`, Centravity `outreach_emails` (live sends counted apart from `dry_run_` sends; queued = `draft` + `ready_to_send` + `queued`), `task_queue`, Stoops reel drafts, `kdp_book_projects` not yet uploaded, open `dev_handoffs`, pinned `stratt_memories`, and the 5 latest `voice_call_logs`.
- **Never synced:** `transcript_excerpt`, tool-action summaries, reel scripts, partner or deal names, and HeyGen or Drive links.
- **Stoops air-gap:**
  - The Stoops section has only aggregate counts and public titles: the reel title is `<series>: <on-screen hook>`, else the mission title.
  - Every Stoops title, Stoops ticket brief, Stoops-scoped memory, and every call digest line goes through `scrubPii()` (SSN, card, DOB, policy, claim, or quote ids, VIN or license), then `stoopsAirGapFindings()`. A line that still trips the validator, such as quote amounts or premiums, is withheld and counted, never echoed.
  - Titles are checked one by one, so a withheld title never hides the others.
  - A final pass checks the assembled Stoops section and collapses it to counts only if anything slips through.
- **Hash:** `content_hash` is SHA-256 over the body (sections 1-4 plus the withheld note), not the header. The timestamp and trigger never defeat dedupe, and identical data always hashes the same; queries sort with an `id` tie-breaker.

### `POST /api/stratt/doc-sync` (owner-gated) and `GET` state
- **Body:** zod `{ force?, dry_run?, trigger_source?: 'manual_ui' | 'voice_call' }`. `maxDuration = 60`.
- **Flow:**
  1. Unless `force` is set, a hash equal to the latest `sent` row logs `skipped_unchanged` and returns `{ skipped: true, reason: 'unchanged', content_hash }` without calling Make.com.
  2. With no `MAKE_DOC_SYNC_WEBHOOK_URL` (or with `dry_run: true`), it logs `dry_run` and returns the full `sync_entry_text` preview, with reason `webhook_not_configured` or `requested`.
  3. Otherwise it POSTs the packet below with `x-stratt-webhook-secret: STRATT_WEBHOOK_SECRET` and a 25 s timeout.
     - A returned `doc_url` is kept only if it is an https `docs.google.com` URL with no credentials; anything else sets `ignored_doc_url: true`.
     - On success it logs `sent`.
- **Failures** are logged as `failed` with a sanitized message:

| Condition | Response |
| --- | --- |
| No secret | 503 `secret_not_configured` |
| Make.com returns non-2xx | 502 `make_failed` |
| Timeout | 504 `make_timeout` |
| Network error | 502 `make_unreachable` |

- **`GET` state:** returns `{ make_configured, webhook_host, webhook_invalid, secret_configured, doc_url, last_sent_at, last }`. `doc_url` is the latest stored link, falling back to `STRATT_SYNC_DOC_URL` (also validated). It never returns the webhook URL or secret.
- **Shared helper:** the Make.com env check and JSON reply parsing now live in `src/lib/webhooks/outbound.ts`, used by both this sync and the Lorretta handoff. Plain `http` is accepted only for localhost mocks.

### Post-call auto-sync
After `voice_call_logs` and the extracted memories are saved, `call-summary` schedules `after(() => runDocSync({ trigger: 'post_call', force: true }))`, but only when the webhook is configured. It runs after the response is sent, on the route's 60 s budget. Errors are caught and logged, so a Make.com outage never fails the digest.

### Daily cron (`vercel.json` + `GET /api/cron/doc-sync`)
- **Schedule:** `{ "crons": [{ "path": "/api/cron/doc-sync", "schedule": "0 13 * * *" }] }`, once per day, which Vercel Hobby allows (Hobby may fire anywhere within the 13:00 UTC hour).
- **Auth:** `authorizeCron()` in `src/lib/webhooks/auth.ts` requires `Authorization: Bearer <CRON_SECRET>`, compared in constant time.
  - A missing or wrong header gets 401 `invalid_secret`, and owner cookies are not accepted.
  - If `CRON_SECRET` is unset on the server, it returns 503 `secret_not_configured`.
- **Response:** runs `force: false`, so quiet days log `skipped_unchanged`, and returns `{ ok, status, skipped, reason, content_hash, doc_url, summary_counts }`.
- **Env:** `MAKE_DOC_SYNC_WEBHOOK_URL`, `CRON_SECRET`, and optional `STRATT_SYNC_DOC_URL`, documented in `.env.local.example`. Vercel sends `CRON_SECRET` automatically once it is set in project env.

### Outbound packet (STRATT -> Make.com)
```json
{
  "packet_version": 1,
  "sync_id": "6f0c…-uuid (same id as the doc_sync_logs row)",
  "generated_at": "2026-12-29T00:16:02.114Z",
  "trigger_source": "manual_ui",
  "content_hash": "c4164cf0c95f…64 hex",
  "sync_entry_text": "=== STRATT HQ EXECUTIVE SYNC · … ===\n\n1. EXECUTIVE ROSTER …\n\n====…====\n\n",
  "summary_counts": {
    "agents": 10, "mtd_compute_usd": 0.2417, "mtd_runs": 82,
    "centravity": { "deals": 6, "beta_seats": 1, "beta_mrr_cents": 5000, "outreach_sent": 0, "outreach_queued": 0, "awaiting": 0 },
    "stoops_spokane": { "missions": 10, "awaiting": 2, "reels": 3, "reels_rendered": 2, "reels_sent_to_lorretta": 2 },
    "little_blueberry": { "active_books": 1, "awaiting": 0 },
    "neon_safari": { "awaiting": 0 }, "bearded_apparel": { "awaiting": 0 },
    "open_q_specs": 6, "memories": 1, "calls": 1, "air_gap_withheld": 3
  }
}
```

### Make.com scenario contract (3 modules)
1. **Webhooks > Custom webhook.** Enable "Get request headers" and set the data structure from the packet above. Add a filter right after it: `x-stratt-webhook-secret` equals the stored `STRATT_WEBHOOK_SECRET`, otherwise stop. Point `MAKE_DOC_SYNC_WEBHOOK_URL` at this hook.
2. **Google Docs > Insert a Paragraph to a Document.** Document: the shared Chat Stratt doc (by ID). Insert location: **Index**, value `1`. Text: `{{1.sync_entry_text}}`. The text already ends with the `====` separator and blank lines, so each new entry sits above the previous one on page 1. Optional: add a filter on `trigger_source` to skip `daily_cron` on weekends.
3. **Webhooks > Webhook response.** Status `200`, header `Content-Type: application/json`, body:
   ```json
   { "doc_url": "https://docs.google.com/document/d/<doc-id>/edit" }
   ```
   STRATT waits up to 25 s; an inserted paragraph usually takes 2-5 s. The `doc_url` is optional, but returning it powers "Open Sync Doc". Without module 3, Make.com answers "Accepted", the sync still counts as `sent`, and the link falls back to `STRATT_SYNC_DOC_URL`.

### Memory drawer + voice tool 15
- **Sync bar** at the top of the Executive Memory drawer:
  - A "Chat Stratt Google Doc" label, a **Last synced** relative badge (from the latest `sent` row; re-renders every minute), and a "make.com live" or "dry run mode" badge.
  - A "Last attempt" line showing the status, trigger, age, and any failure message.
  - **Sync Google Doc**, labeled **Sync Google Doc (Dry Run)** until the webhook is set. After an unchanged skip, a **Force new entry** button appears.
  - **Open Sync Doc** whenever a doc link is known, and a collapsible entry preview with "Copy entry".
  - Buttons are 44px tall and stack full-width on phones.
- **`sync_executive_doc({ force? })`** is in `LIVE_TOOL_NAMES`, `SERVER_TOOL_NAMES`, the Live token's locked tool declarations, and `/api/stratt/voice-tools`. It returns `status`, `doc_url`, counts, and a spoken note (synced, unchanged, or dry run). The persona maps "sync the Google Doc" and "update Chat Stratt" to it.

### Verified (`next start` on :3107; mock Make.com on 127.0.0.1:3199; `CRON_SECRET` set in process env)
- **Migration:** 012 applied and `database.ts` regenerated (only the new table added).
- **Air-gap test data:** seeded rows marked `ZZ3C`:
  - a Stoops mission whose title has a policy number, plus a safe Stoops mission
  - a call digest with an SSN, a "$120/mo" premium quote, a VIN, and a raw transcript
  - a Stoops memory with a quoted premium, plus a global memory
- **No webhook:**
  - `GET` unauthenticated returned 401; the owner got `make_configured: false`. A bad body returned 400.
  - `POST {}` returned `dry_run` / `webhook_not_configured` in about 0.7 s, with all four sections, the `[AIR-GAP ENFORCED]` header, and the engineering queue.
  - No leaks: the policy number, SSN, VIN, $120, $140, "carrier", and the raw transcript were all absent. The SSN and VIN showed as `[redacted]` / `[id redacted]`; the premium bullet, the Stoops quote memory, and the policy-number title were withheld (3 lines). The safe Stoops title, the global memory, and the Centravity bullet and decision stayed.
  - `dry_run: true` reported `requested` with the same hash and a different header trigger.
  - Cron: no header, a wrong secret, and an owner cookie all returned 401; the valid Bearer secret returned 200 `dry_run`. The voice tool returned "doc sync dry run".
- **Mock Make.com:**
  - The first sync returned `sent`. The secret header matched, the packet had exactly the 7 contract keys, the `sync_id` matched the ledger row, there were no leaks, and the `doc_url` was stored.
  - A repeat sync, the cron, and the voice tool without force all returned `skipped_unchanged` with no new mock hit.
  - `force` with an off-domain `doc_url` returned `sent` with `ignored_doc_url: true` and the link fell back to the stored doc. A voice `force: "true"` with an `http://docs.google.com` link also ignored it.
  - A Make.com 500 returned 502, with a `failed` row and its message shown in the state's `last`.
- **Post-call:**
  - A real `call-summary` (Gemini digest) returned 200 in 1.9 s, and the `after()` hook pushed a `post_call` packet with the secret.
  - With the mock stopped, `call-summary` still returned 200 `saved: true`, and the ledger logged `post_call` / `failed` ("could not be reached").
- **UI** (headless Chrome, temp profile):
  - The drawer showed "Last synced 43 seconds ago", "make.com live", the failed post-call attempt line, and Open Sync Doc.
  - Sync Google Doc produced a toast, "Last synced now", the entry preview, and exactly one mock hit. Clicking again showed the "Nothing changed" toast and the Force new entry button, with no hit.
  - At 390px: no horizontal overflow.
- **Cleanup:** the 19 ledger rows, the ZZ3C missions, the 3 test call digests, the 2 test memories, and the 2 test digest runs were deleted. Production missions and runs were untouched. `npm run lint` and `npm run build` pass.

## 20. Phase 3D: Centravity Make.com Gmail Outreach Relay & Hard Carrier Compliance Wall

Centravity prospects are mined internally (Apify) from captive agency directories, many of them State Farm offices. Outbound Centravity email must **never** reference State Farm, Stoops Insurance, or any of Layne's insurance-practice identities. Phase 3D adds a deterministic compliance wall in front of every approve, queue, and send. It also adds a Gmail fallback transport through Make.com (sender `centravitydemo@gmail.com`) with a daily warmup cap.

### Compliance wall (`src/lib/centravity/compliance.ts`, client-safe)
- **`validateCentravityOutboundCopy({ subject, body, from, replyTo }) -> { valid, violations[] }`**
  - Phrase terms match case-insensitively on word boundaries, with any run of spaces, dots, underscores, or hyphens between words: `state farm` (which also matches `State-Farm` and `statefarm`), `good neighbor` / `neighbour`, `like a good neighbor`, `stoops insurance`, `bearded agent`.
  - Handle terms match anywhere, including inside URLs and email addresses: `statefarm`, `beardedagentnw`, `inwinsurancegroup`, `laynestoopssf`.
  - Each violation names the field, the exact matched text, and the term, for example `body: "State Farm" (forbidden: state farm)`. A span covered by a longer term is reported once.
- **`validateCentravityDraft(skill, payload)`** runs the wall over every outbound field of a draft. Exempt: `demo_precall_brief` (Layne's internal brief) and `personalization_rationale` (never sent).
- **`stripCarrierMentions(text)`** strips forbidden terms and carrier-domain URLs from scraped merge variables. It tidies the leftover separators and returns `null` when nothing meaningful remains.

The wall is enforced in three places:

| Gate | Where | Behavior |
| --- | --- | --- |
| **1. Prompts + Critic** | `drafter.ts` (`CENTRAVITY_DRAFTER_RULES` for Alfred, the Centravity Supervisor), `critic.ts` (`CENTRAVITY_CRITIC_RULES` + deterministic pre-flight) | Alfred frames copy around captive P&C agency floor scoreboards, producer commission pacing, and AI objection coaching, without naming any carrier. The Critic's pre-flight adds `Centravity compliance wall: <field>: "<text>"` violations, which force `passed=false`. They land in `critic_notes`, and the self-heal revision receives them. |
| **2. Approve / queue** | Migration 013 triggers + Approval Drawer + Outreach Composer | `centravity_task_wall` refuses a Centravity outbound task entering `awaiting_layne` / `approved` with a forbidden term. `centravity_outreach_wall` refuses an `outreach_emails` row becoming `ready_to_send`, `queued`, or `sent` with one. The UI runs the same validator live: it shows a crimson banner listing each violation and disables Approve, Save, and Send/Queue. |
| **3. Pre-send** | `sender.ts` `prepareOutreachStep` + `dispatch` | Validates subject, body (with footer), `CENTRAVITY_OUTREACH_FROM`, and `CENTRAVITY_REPLY_TO` and returns 422 `compliance_blocked` with the violations. Step 1 also validates the later draft steps it is about to promote. `dispatch()` re-validates the exact payload immediately before the Resend / Make.com call. |

Both playbooks (`cold-demo-outreach.md`, `beta-outreach-cascade.md`) carry the new terms in `forbidden_terms` and use the captive P&C framing.

### Migration 013 (`013_centravity_outbound_wall_and_send_queue.sql`)
- `public.centravity_outbound_violations(text) -> text[]`: an immutable SQL mirror of the term list (keep it in sync with `CENTRAVITY_FORBIDDEN_TERMS`). Execute permission is granted to `authenticated` and `service_role` only.
- `enforce_centravity_task_wall()` runs before insert or update of `status` / `draft_payload` on `task_queue`. It fires only when the status or payload actually changes.
- `enforce_centravity_outreach_wall()` runs before insert or update of `status` / `subject` / `body_text` on `outreach_emails`.
- The `outreach_emails.status` check now allows `queued`. A new column `scheduled_for timestamptz` is added, with `outreach_emails_queued_fields_chk` (a queued row needs `scheduled_for`) and a partial index on queued rows.
- The trigger errors raise `check_violation` with `Centravity compliance wall: <field>: <terms>`, so PostgREST surfaces the exact violation in the browser toast.

### Transport selection (`outreachTransport`)
1. **Resend** if `RESEND_API_KEY` is set (it also needs `CENTRAVITY_OUTREACH_FROM`, otherwise 503 `outreach_misconfigured`).
2. Otherwise **Gmail via Make.com** if `MAKE_CENTRAVITY_OUTREACH_WEBHOOK_URL` is a usable URL: https, or http on localhost only. An invalid URL returns 503 `webhook_url_invalid` rather than silently dry-running. A missing `STRATT_WEBHOOK_SECRET` returns 503 `secret_not_configured`.
3. Otherwise a **dry run**: nothing leaves the building, and the provider id is `dry_run_<ms>`.

`GET /api/stratt/send-outreach` reports `transport`, `make_configured`, `sent_today`, `dry_runs_today`, `queued`, `next_window_at`, and `cap_window`. It never returns the webhook URL or any key. The composer and history label sends as "via Resend" or "via Gmail via Make.com".

### Make.com Gmail sender contract
One POST per step to `MAKE_CENTRAVITY_OUTREACH_WEBHOOK_URL`, with headers `Content-Type: application/json` and `x-stratt-webhook-secret: <STRATT_WEBHOOK_SECRET>`, and a 25 s timeout:
```json
{
  "packet_version": 1,
  "outreach_id": "<outreach_emails.id uuid>",
  "deal_id": "<pipeline_deals.id uuid>",
  "to": "prospect@agency.com",
  "subject": "Month-end pacing for your producers",
  "text_body": "Hi Dana,\n\n...\n\nhttps://cal.com/...\n\nNot a calendar person? Just reply with a time that works and I'll send the invite.\n\nLayne Stoops | Centravity HQ\n\nIf this isn't a fit, just reply \"no thanks\" and I won't email again.\n<postal address>",
  "html_body": "<p style=\"margin:0 0 14px\">Hi Dana,</p>...",
  "cal_url": "https://cal.com/...",
  "step_number": 1,
  "reply_to": "layne@trycentravity.com",
  "idempotency_key": "outreach-<32 hex>"
}
```
The seven spec fields are always present. `step_number`, `reply_to` (null when unset), and `idempotency_key` (a hash of row id + subject + body, identical on retries) are additive.

Scenario modules:
1. **Webhooks > Custom webhook.** Add a filter that continues only when the header `x-stratt-webhook-secret` equals the secret, and answer 401 otherwise.
2. **Gmail > Send an email**, using the `centravitydemo@gmail.com` connection:
   - **To:** `{{to}}`
   - **Subject:** `{{subject}}`
   - **Content:** `{{html_body}}` (HTML), or `{{text_body}}` for plain text
   - **Reply-To:** `{{reply_to}}` when present
   - *Optional:* a Make.com Data store keyed by `idempotency_key` to drop accidental replays.
3. **Webhooks > Webhook response** (optional but recommended): status `200`, `Content-Type: application/json`, body `{ "message_id": "{{2.id}}" }`. STRATT stores `make:<message_id>` in `outreach_emails.resend_id`. Without module 3, Make.com answers "Accepted" and STRATT stores `make:accepted_<ms>`.
- **Errors:**
  - A non-2xx response returns 502 `make_failed`, a timeout returns 504 `make_timeout`, and a network error returns 502 `make_unreachable`.
  - The row is marked `failed` with the sanitized message; `failed` rows stay sendable for a retry.

### Gmail warmup cap + weekday queue
- **The cap:** `CENTRAVITY_DAILY_SEND_CAP` (default **20**) counts live sends (Resend or `make:` ids, never `dry_run_`) since midnight America/Los_Angeles (`sendWindowStart`, DST-aware).
- **Overflow:** when the cap is full, an approved send is not refused. The step becomes `queued`, with `scheduled_for` set to 08:00 Pacific on the next weekday (`nextWeekdayWindow`: Friday, Saturday, and Sunday roll to Monday). The response carries `queued: true` and `scheduled_for`, and the UI toasts "Step N queued".
- **The drain:** `GET /api/cron/outreach-queue` runs via Vercel Cron at `0 16 * * 1-5` (08:00 PST / 09:00 PDT) with `Authorization: Bearer <CRON_SECRET>` only; it skips Pacific weekends. It sends due rows oldest-first through `sendOutreachStep`, so every guard and the compliance wall run again at dispatch time. It stops when the cap fills again and rolls the remaining due rows to the next weekday window. The response is `{ due, sent, requeued, failed[] }`.
- **Interaction with suppression:** `suppressPendingOutreach` (booked demo) also suppresses `queued` rows. The doc-sync snapshot counts `queued` with drafts.

### Draft polish (`copy.ts`)
- **Subject:** `ensureSubject()` never lets a subject go out empty. Step fallbacks are "Month-end pacing for your producers" and, for step 3, "Closing the loop on your floor scoreboard".
- **Grammar:** `polishGrammar()` turns "an AI coaching" into "AI coaching" when it stands alone, but keeps "an AI coaching tool". It also fixes "a AI" to "an AI" and "an producer" to "a producer", and removes stray spaces before punctuation.
- **Body:** `tidyBody()` rewrites every legacy sign-off ("Layne / Founder, Centravity HQ") to exactly **`Layne Stoops | Centravity HQ`**. It guarantees the `CENTRAVITY_CAL_URL` link in all three steps, followed by the low-friction reply option ("Not a calendar person? Just reply with a time that works and I'll send the invite."), then the signature and the opt-out line.

### Internal carrier tagging (`/api/webhooks/lead-ingest`)
- **New optional lead fields:**
  - `carrier_focus` is normalized to a slug (`"State Farm"` becomes `state_farm`).
  - `contact_title` holds the scraped job title.
  - The existing `source` field (e.g. `apify`) is stored as `lead_source`.
- **Internal record:** all of these, plus the raw scraped agency name, stay on the deal (`entity_name`, `metadata.carrier_focus`, `metadata.lead_source`, `metadata.title`) for internal filtering only.
- **What templates see:** `outboundMergeVars(lead)` feeds the Alfred directive. It never includes `carrier_focus`, and it runs `stripCarrierMentions` on the agency name, title, and pain signal. A website on a carrier domain is dropped entirely. So "Dana Whitfield - State Farm Insurance Agent" becomes "Dana Whitfield - Insurance Agent", and "Your State Farm agency" cannot interpolate into cold copy.
- **Task titles and rows:** mission titles and `outreach_emails.agency_name` use the stripped name (`outboundAgencyName`).

### Verified (`next start`: server A on :3107 with the mock Make.com on 127.0.0.1:3199 and cap 2; server B on :3108 with the relay blanked)
- **Validator script (22 checks):**
  - Rejected: "State Farm", "State-Farm", `www.statefarm.com/...`, "Stoops Insurance", `laynestoopssf@gmail.com` as reply-to and from, "Like a Good Neighbor" (reported once), "good  neighbour", "The Bearded Agent", `beardedagentnw`, `inwinsurancegroup`.
  - Passed: clean captive P&C floor-scoreboard copy signed `Layne Stoops | Centravity HQ`, plus near-misses ("state farmers market", "good neighborhood", "bearded agents").
  - `stripCarrierMentions` produced the expected output for 6 agency-name and pain-signal cases.
  - The SQL mirror returned identical results.
- **Lead ingest:**
  - Two Apify-style leads ("Dana Whitfield - State Farm Insurance Agent" with a statefarm.com website; "Marco Reyes Agency (State Farm)") were stored with `carrier_focus: state_farm` and `lead_source: apify`.
  - Task titles were stripped.
  - Alfred plus the Critic drafted both (PASS 0.98). All 6 steps had a non-empty subject, the Cal link, the reply option, and the exact signature, with no forbidden terms and no old signature.
- **Approval gate:**
  - An owner-session (browser-path) update to `approved` with "State Farm" was refused with `Centravity compliance wall: email_1_body: state farm`, and the task stayed `awaiting_layne`.
  - Promoting a step containing `laynestoopssf@gmail.com` to `ready_to_send` was refused.
- **Critic:** a "Like a good neighbor ... State Farm" subject auto-failed (score 0.20), with both violations quoted in `critic_notes`.
- **Pre-send:**
  - A `laynestoopssf@gmail.com` line in step 1 returned 422 `compliance_blocked` naming `body: "laynestoopssf"`.
  - A "State Farm" step 2 subject blocked step 1.
  - Make.com received zero requests from blocked sends.
- **Make.com:**
  - Step 1 was sent as `make:gmail-1`. The secret header matched, the packet had exactly the 11 keys, the ids and `to` were correct, `text_body` was signed and clean, and `html_body` linked the Cal URL.
  - A Make 500 returned 502 `make_failed` and the row was marked `failed`.
- **Cap + queue:**
  - Step 2 was sent (2/2), and step 3 was queued for `2026-12-30T16:00Z` (Wednesday 08:00 PT) with no Make.com hit. Config showed `sent_today: 2`, `queued: 1`.
  - Cron: no header and an owner cookie both returned 401. A valid Bearer with nothing due returned `due 0`. A due row while the cap was still full was requeued to the next window. After a fresh day, the queued step was sent (`make:gmail-3`, `scheduled_for` cleared).
- **Dry-run fallback:** server B reported `transport: dry_run`. The failed step was retried as `dry_run_<ms>` with no Make.com hit, and `dry_runs_today: 1` was not counted toward the cap.
- **UI:** headless Chrome showed the "Cold Outreach · GMAIL VIA MAKE.COM LIVE" composer with the crimson compliance banner (`subject: "State Farm" (forbidden: state farm)`) and a disabled "Queue Step 3 for next weekday (cap reached)" button. At 390px there was no horizontal overflow.
- **Cleanup:** 2 test deals, 2 tasks, 6 outreach rows, and 5 agent runs deleted. `npm run lint` and `npm run build` pass.

## 21. Phase 3E: Centravity Pipeline UX Cleanup + In-App Apify Agency Lead Finder

Phase 3E makes `/pipelines` the working surface for Centravity prospecting. Leads can be created, found, drafted, corrected, and sent without leaving the board. The three-layer compliance wall from Phase 3D (`compliance.ts`, the Migration 013 triggers, and the QC Critic) is unchanged and still gates every draft, queue, and send.

### Shared lead pipeline (`src/lib/centravity/leads.ts`, server-only)
`/api/webhooks/lead-ingest` (Make.com, shared secret) and the new owner-session routes run the same code:
- **`upsertLeadDeal(admin, lead, origin)`** creates the prospect at `enriched` (deduped by email via `external_ref` / `metadata.email`), or refreshes metadata without moving the stage. `metadata.source` records the origin: `lead-ingest`, `manual_ui`, or `apify`.
- **`planDraft(admin, lead, deal, { manual })`** queues one `cold_demo_outreach` task. The drawer's manual mode allows any open stage and re-drafts a failed task, or a finished task whose rows never landed. Once any step has been sent, it returns `skipped:already_contacted`.
- **`runDraftJobs`** runs the Supervisor draft, the Critic, and one self-heal, three at a time, inside `after()`.
- **`leadFromDeal(deal)`** rebuilds a lead from card metadata. It returns 422 `deal_missing_email` when the card has no recipient.

### Owner routes (`requireOwner()` + service role; no webhook secret in the browser)
| Route | Purpose |
| --- | --- |
| `POST /api/centravity/leads` | `{ origin: "manual_ui" \| "apify", leads: Lead[1..20] }` -> `ingestLeads` + background drafting. Used by **+ New Lead** and **Import Selected Leads**. |
| `POST /api/centravity/draft-sequence` | `{ deal_id }` -> the drawer's **Draft 3-Step Sequence** / **Re-draft** button. |
| `POST /api/centravity/recipient` | `{ deal_id, email }` -> updates `metadata.email`, the `lead:` `external_ref`, every unsent row's `to_email` (`draft` / `ready_to_send` / `queued` / `failed`), and the task's `draft_payload.to_email`. Returns 409 `email_in_use` if another prospect owns the address. |
| `GET/POST /api/centravity/purge-samples` | GET previews and POST deletes Centravity cards whose `entity_name` starts with `Sample:`, whose `metadata.lead_source` is `simulator`, or whose email ends in `@resend.dev`. Their outreach rows and linked tasks go with them; `agent_runs` keep the ledger (`task_id` is set to null). |
| `GET/POST /api/centravity/lead-finder` | GET returns setup state (`configured`, actor ids; never the token). POST runs the Apify search and returns a deduped preview. |

### Apify lead finder (`src/lib/centravity/lead-finder.ts`)
1. **`APIFY_ACTOR_ID`** (default `compass/crawler-google-places`) runs via `run-sync-get-dataset-items`, with the token sent as an `Authorization: Bearer` header. The input is `searchStringsArray: [carrier target]`, `locationQuery: "City, ST"`, `maxCrawledPlacesPerSearch` (5/10/20), `skipClosedPlaces`, and the `scrapeContacts` website-email add-on.
2. **`APIFY_CONTACT_ACTOR_ID`** (default `vdrmota/contact-info-scraper`; set it to `none` to skip) runs only on places that still lack an email. Its input is `startUrls`, `maxRequestsPerStartUrl: 3`, `maxDepth: 1`, and `mergeContacts`. A failure here becomes a warning, not an error.
3. **Normalization:**
   - The owner name is parsed from titles like "Dana Whitfield - State Farm Insurance Agent".
   - Asset, placeholder, and no-reply emails are dropped, and an address containing the contact's name is preferred.
   - A full state name falls back to the searched state code.
4. **Dedupe** against Centravity deals, by email or by normalized `agency + city + state`. Matches are flagged `already_in_pipeline`.
5. The carrier target is used only as the Maps search string and as the internal `carrier_focus` tag (`state_farm` / `independent` / `other`). It never reaches outbound copy.

Upstream failures map to `apify_auth_failed`, `apify_billing`, `apify_timeout`, `apify_unreachable`, and `apify_failed`, with sanitized messages. A missing token returns 503 `apify_not_configured`, and the modal shows a setup banner instead.

### UI
- **Centravity header:** **+ New Lead**, **🔍 Find Agency Leads**, and **Purge Sample / Test Cards** (which shows a preview list and a confirm). New and imported cards are fetched immediately and ringed in the accent color for 8 s. A new manual lead opens its drawer.
- **Deal drawer:** `DealOutreachPanel` replaces the old read-only `OutreachHistory`. It shows either the drafting status, a failed-draft note plus **Draft 3-Step Sequence**, a missing-email **To:** input, or the full shared `OutreachComposer` with `showCritic` enabled. The composer now has:
  - an editable **To:** field;
  - an always-visible **Save Draft** button;
  - an inline **QC Critic** verdict with **Re-run QC Critic** (locked once the task is `approved`).
- **Step 1 queue sync:** a Step 1 send that is queued past the warmup cap now also marks the Flight Deck task `approved`, the same as a delivered send.

### Beta pricing
Superseded by Phase 3F (section 22): Beta 2.0 is $75/month, and $50 is retired pricing.

### Env (server-only)
- `APIFY_API_TOKEN`: required for the lead finder.
- `APIFY_ACTOR_ID` and `APIFY_CONTACT_ACTOR_ID`: optional overrides.

### Verification (local, sends disabled)
- **Pure tests:** title parsing, email picking, place dedupe and closed-place skip, website-email fill, `carrierFocusFor`, `betaDefaultValue`.
- **Auth and setup:** unauthenticated calls return 401 on the new routes. The lead finder reports unconfigured, returns 503 on search, and rejects a size of 7.
- **New Lead and recipient:**
  - New Lead creates an `enriched` card with a lowercased email and `carrier_focus` metadata.
  - A repeat submit refreshes the card instead of duplicating it, and a 21-lead import returns 400.
  - Recipient edit updates the metadata and `external_ref`, returns 409 on a clash and 404 on an unknown deal, and with rows present re-points all 3 rows and the task payload.
- **Purge preview:** it caught all three seeded patterns and excluded real leads.
- **Drafting:**
  - Draft 3-Step Sequence queued, and a second click returned `skipped:drafting_in_progress`.
  - Gemini drafted 3 rows that passed the wall with no carrier mention, despite the title "State Farm Agent".
  - The Critic re-ran at 0.95. The Step 1 dry run approved the task. The Critic then returned 409 `task_closed`, and a re-draft returned `skipped:already_contacted`.
- **Queue sync:** with the cap at 1, Step 1 was queued for the next 16:00 UTC window and the task became `approved`.
- **UI:** headless Chrome showed the board, both modals, and the drawer composer.
- All test data was removed. `npm run typecheck`, `npm run lint`, and `npm run build` pass.

## 22. Phase 3F: Beta 2.0 ($75/mo) Pricing + Agency Email Waterfall & Carrier Inbox Guardrail

### Beta 2.0 pricing ($75/month for 60 days)

Superseded by the Round 2 offer correction later in Phase 3H: first 60 days are free, then $75/month locked in for life. The heading and bullets below record what Phase 3F shipped.
- **Board:** the `beta_50` stage is labeled `Beta ($75)`. The stage key is unchanged (`BETA_STAGE`), because renaming it would need a data migration across deals, the Cal webhook, analytics, and doc-sync.
- **Defaults** (`sequence.ts`): `BETA_PRICE_CENTS = 7500` and `BETA_PLAN = "beta_75"`. When a Centravity card with no value moves into Beta, from the board (`moveDealToStage`) or the voice tool (`update_deal_stage` without `value_usd`), `betaDefaults()` sets `value_cents: 7500` and `metadata.plan: "beta_75"`.
- **Copy:** the Analytics KPI, the doc-sync line, the Memory placeholder, `wiki/centravity/brand-and-offer.md`, and the `beta-outreach-cascade` and `cold-demo-outreach` playbooks all say "$75/month (60-day Beta 2.0)".
- **Prompts:** the Supervisor drafter rules quote `BETA_OFFER_COPY`. The QC Critic rules fail any draft quoting $50.
- **Deterministic Critic check:** `findOutdatedPricing()` in `compliance.ts` flags "$50", "$50.00", "50 dollars/bucks/usd", and "fifty dollars". It does not flag $500, $50,000, or $75. For Centravity tasks the Critic adds an `Outdated pricing:` issue.
- **Database:** skills load from `skills/<workspace>/*.md` only, so no DB rows exist for them. The live `brand_wikis` row for centravity `brand-and-offer` was updated in place. Migration 014 rewrites the old Migration 007 seed line for any other environment. `stratt_memories`, `workspaces`, and existing outreach rows contained no $50 pricing.

### Agency email waterfall (`lead-finder.ts`)
State Farm Maps listings point to statefarm.com microsites that hide the agent's email, so each lead goes through these steps in order. Each step only processes leads that still have no email, and the whole run is capped at a 270 s budget.
1. **Maps** (`APIFY_ACTOR_ID`): uses the place emails from the `scrapeContacts` add-on. `agentNameFromTitle` turns "Bob Smith - State Farm Insurance Agent" into the contact "Bob Smith" and the agency "Bob Smith Agency". The raw title is kept as `listing_title`, and dedupe matches on both.
2. **Step A, own website** (`APIFY_CONTACT_ACTOR_ID`): runs only on non-carrier, non-social vanity domains (`custom_domain`). Carrier microsites never yield an email, so they're skipped. It also collects a Facebook page URL.
3. **Step B, Google snippets** (`APIFY_SEARCH_ACTOR_ID`, default `apify/google-search-scraper`): one query per missing lead, at most 10 per search, in the form `"{contact}" "{city}" ("@gmail.com" OR "email" OR "agency") -site:statefarm.com`. Emails are parsed with a strict regex. Junk domains are dropped (sentry.io, wixpress.com, example.com, and others). An email is accepted only when its local part contains the agent's name or it is on the agent's own vanity domain. Facebook result URLs fill `facebook_url`.
4. **Step C, optional paid fallbacks** (at most 10 lookups each, 3 concurrent, stopping at the first failure with a warning):
   - **Hunter Email Finder** (`HUNTER_API_KEY`): vanity domains only. Accepts a score of 70+ or a `valid` verification.
   - **Apollo People Match** (`APOLLO_API_KEY`): matches on name plus agency (or domain) with `reveal_personal_emails`. Apollo has no city parameter, so a returned city that disagrees with the search city is discarded.
   - With only `APIFY_API_TOKEN` set, steps 1 to 3 still run.
5. Each candidate's `email_source` is one of `maps`, `website`, `search`, `apollo`, or `hunter`. `stats.by_source` and `stats.carrier_inboxes_stripped` drive the search toast.

### Corporate carrier inbox guardrail
Removed in Phase 3G (section 23): agents' @statefarm.com inboxes are valid recipients. Migration 015 reverts the Migration 014 trigger change and drops `centravity_blocked_recipient`.

### Manual lookup (Lead Finder preview)
Rows whose email is still blank show 1-click **LinkedIn**, **Google**, and **Facebook** links next to the email input (or **FB page** when a page was found). They open in a new tab and search for `"{contact}" "{city}" insurance email`.

### Env (server-only)
- `APIFY_API_TOKEN`: required.
- Optional: `APIFY_ACTOR_ID`, `APIFY_CONTACT_ACTOR_ID`, `APIFY_SEARCH_ACTOR_ID` (set any of these to `none` to skip that step), `HUNTER_API_KEY`, and `APOLLO_API_KEY` (the last two consume paid credits).

## 23. Phase 3G: Carrier Inbox Recipients Allowed (Copy-Only Wall) + Apify HTTP 400 Fix

### The wall governs copy, not recipients
Many agents use their carrier inbox (e.g. `first.last.abcd@statefarm.com`) as their primary address, and sending to it is allowed. The Phase 3F recipient block is gone from `compliance.ts`, the lead finder, ingest, drafting, the recipient route, the composer, the drawer, New Lead, and the database.

The copy wall is unchanged and still has three layers:
- **Validator:** `validateCentravityOutboundCopy({ subject, text, html, from, replyTo })` scans the subject, `text_body`, and the `html_body` built from it (the exact Make.com packet bodies), plus our own sender headers. There is no recipient field, so `statefarm` inside a recipient address can never trip it.
- **Database triggers** (Migration 015): the outreach trigger is back to the Migration 013 subject + `body_text` check (`outreach_emails` has no html column; html is derived from the text at send).
- **QC Critic:** carrier-name rules, `outboundAgencyName` stripping, and the $75/month Beta 2.0 pricing check all still apply.

**Routing fields:** task payloads carry `deal_id`, `to_email`, and `event_key` (`lead:<email>:cold_demo_outreach`). These route the email and are not copy, so `ROUTING_FIELDS` excludes them from:
- `validateCentravityDraft`, `outdatedPricingInDraft`, and the Critic's playbook forbidden-term scan (both playbooks forbid `statefarm`);
- the payload the LLM Critic sees (`copyPayload`);
- the `enforce_centravity_task_wall` trigger (Migration 015).

Without this, an @statefarm.com recipient would have blocked approval even with clean copy.

**Verified live:**
- A clean `ready_to_send` row to `marcus.vance.abcd@statefarm.com` and a clean `awaiting_layne` task carrying that recipient were both accepted.
- "State Farm" in a subject or `email_1_body` was still rejected (23514).
- All probes were deleted.

### Apify HTTP 400: root cause
Both enrichment actors returned `max-total-charge-usd-below-minimum`: "Maximum cost per run is less than the allowed minimum of $0.50". All three actors are pay-per-event, and without an explicit cap Apify derives one from `maxItems`, which fell below the floor.
- **Cost caps:** `runActor` now sends `maxTotalChargeUsd` ($1 for Maps, $0.50 for each enrichment step). That's a ceiling; the observed spend is cents.
- **Error detail:** non-2xx warnings now include Apify's `error.type: error.message`. Run-sync `TIMED-OUT` failures map to `apify_timeout`.
- **Contact actor payload:** `startUrls: [{ url }]`, `maxRequestsPerStartUrl: 5`, `maxDepth: 1`, `maxRequests: urls × 5`, `sameDomain`, `mergeContacts`, and `proxyConfig: { useApifyProxy: true }` (required by the live schema). `scrapeSocialMediaProfiles` stays off ($0.10 per profile); Facebook links still come back in `facebooks`.
- **Search actor payload:** `queries` is a newline-joined string, plus `maxPagesPerQuery: 1`, `countryCode: "us"`, `languageCode: "en"`, and `mobileResults: false`. `resultsPerPage` is not in the live schema, so it isn't sent.
- **Step timeouts:** search 90 s and crawl 60 s, both inside the 270 s budget.

### Waterfall changes (`lead-finder.ts`)
1. **Maps**, as before.
2. **Free site scan (new, $0):** a direct `fetch` of each listing website, plus `/contact` while still on a live vanity domain.
   - 4 s per page, redirects followed manually with each hop checked as a public http(s) host (no IP literals or internal names), and a 1 MB read cap.
   - Extracts `mailto:` links, visible and attribute emails (including entity-encoded `@`), JSON-LD, and Facebook page links. Other `<script>` bodies are skipped, because bundled libraries carry vendor addresses.
   - `vanity_domain` (replacing `custom_domain`) is recorded from the listing **before** redirects. A vanity domain that 301s to a carrier microsite is marked so step A skips it, but step B still searches `"@<vanity>"`.
3. **Step A crawl:** only live (non-redirecting) vanity domains still missing an email.
4. **Step B search:** `"{contact}" "{city}" ("@statefarm.com" OR "@{vanity}" OR "@gmail.com" OR "email")`.
   - The carrier domain comes from `carrier_focus`; the vanity term is dropped when there is none, and there is no `-site:` exclusion.
   - Lines stay under 32 words.
   - Carrier result pages are now parsed.
5. **Email choice:**
   - Agent carrier inboxes are kept.
   - Role mailboxes on carrier domains are dropped (`claims@`, `support@`, `privacy@`, `press@`, `help@`, `info@`, `webmaster@`, and similar).
   - `pickEmail` ranks an address naming the agent first, then the vanity domain, a carrier inbox, then a personal provider (Gmail, Yahoo, Outlook, ...). Any other domain is rejected, except from Apollo's person match.
   - Search snippets still require a name match or the vanity domain.
6. **Sources:** `email_source` adds `site` (free scan) next to `website` (Apify crawl). `stats.carrier_inboxes_stripped` is gone.

**Live smoke (Boise, 1 lead):** probes returned HTTP 201 for both enrichment actors. The end-to-end `findAgencyLeads` run finished in 83 s with zero warnings, across Maps, the site scan (Facebook page found), the crawl, and the search. That agent publishes no email anywhere, which is what the manual lookup links are for. An earlier run caught the vendor-email problem: an embedded keen.io library header was returning `team@keen.io`, which led to the script skip and the domain ranking.

## 24. Phase 3H: Auto-Scheduled Follow-ups + Cancel, and the Fellow-Agency-Owner Voice

### Opt-in auto-schedule (default off)
- **Default is unchanged:** a Step 1 send promotes Steps 2 and 3 from `draft` to `ready_to_send`, and Layne sends them by hand.
- **Opt-in:** the composer shows **Auto-schedule Step 2 (+3 business days) & Step 3 (+7 business days)** on Step 1, unchecked. It sends `auto_schedule_followups: true` to `POST /api/stratt/send-outreach`. The voice tool `send_approved_outreach` takes the same flag (default false) and reads it back before confirming.
- **Timing:** `stepDueAt(step1SentAt, step)` is now the 08:00 Pacific window on the Nth Pacific business day after Step 1 is sent (DST-aware). The "Due" label and `scheduled_for` use the same instant.
- **Scheduled rows:** Steps 2 and 3 become `queued`, with that `scheduled_for` and an `error_note` starting `Scheduled follow-up`. `queueKind(row)` uses the prefix to tell a follow-up (`follow_up`) from warmup-cap overflow (`warmup_cap`). The composer badges them "scheduled" or "cap queued". No DDL was needed.
- **Cap-queued Step 1:** if the warmup cap is full, `pipeline_deals.metadata.followups.state` becomes `pending` and Steps 2 and 3 stay `draft`. When the cron actually sends Step 1, `sendOutreachStep` sees `pending` and schedules the follow-ups from the real `sent_at`.
- **State:** `metadata.followups = { state: pending | scheduled | paused | cancelled, updated_at }`.

### Cron drain fixes (`drainOutreachQueue` + `drainDecision`)
- **Closed deal:** a due row whose deal has left cold outreach (or no longer exists) runs `cancelScheduledFollowups` instead of being retried forever.
- **Step order:** if the previous step is unsent (for example, Step 2 was pushed by the cap), or it went out this morning, the row stays `queued` and rolls to the next weekday window. It no longer fails with `step_out_of_order`.
- **Response:** `{ due, sent, requeued, deferred, suppressed, failed[] }`.

### Cancellation
- **New stages:** `replied` (after `sequence_active`) and `closed_lost` (at the end of the track). Both are in `OUTREACH_CLOSED_STAGES` and analytics (open pipeline, replied and lost counts).
- **Migration 016 (data only):** `pipeline_deals.stage` has no check constraint. The migration updates `workspaces.compliance_rules.pipeline_stages` and refreshes the live `brand-and-offer` wiki. It was applied live on 2026-12-31.
- **Single exit:** `cancelScheduledFollowups(admin, dealId, reason, { fromStep })` suppresses unsent steps and marks the state `cancelled`. Callers are the Cal.com booking webhook, the Boardroom `manage_pipeline_deal` tool, the cron, and the new owner route `POST /api/stratt/deal-stage`.
- **Board moves:** `/pipelines` board arrows and the Deal Drawer stage picker now go through `POST /api/stratt/deal-stage` instead of writing from the browser. Every Centravity move into a closed stage cancels in the same request, and the toast lists the cancelled steps.
- **Drawer controls:** `POST /api/centravity/followups { deal_id, action }` (owner only), shown in `DealOutreachPanel` while follow-ups are queued, paused, or pending.
  - **Pause:** queued Steps 2 and 3 go back to `ready_to_send` and the state becomes `paused`.
  - **Resume:** each step is re-queued at its original window, or the next window if that has passed. Step 3 always lands at least one window after Step 2.
  - **Cancel:** suppresses Steps 2 and 3 only and never touches Step 1.

### Fellow-agency-owner voice
- **Playbooks:** `cold-demo-outreach.md`, `beta-outreach-cascade.md`, `CENTRAVITY_DRAFTER_RULES`, and the wiki all write as Layne, one working owner to another.
  - Founder story: he runs an agency up in Spokane with his own producers, got tired of duct-taping spreadsheets, and built Centravity for his own floor (live sales leaderboards, commission tracking, AI producer coaching).
  - Greeting is first name only. The value arc and the 15-minute Cal.com CTA are unchanged. The Beta 2.0 offer itself was corrected after this section was first written; see below.
- **Banned:** "captive" in any form, the prospect's city or state, their full DBA name in a subject or hook, and SaaS buzzwords. `captive agent(s)`, `captive agenc(y|ies)`, and `captive P&C` are also playbook `forbidden_terms`, so they block send.
- **Directive:** `buildOutreachDirective` no longer passes city or state. It passes `first_name` and marks `agency_name` as context only.
- **QC Critic:**
  - New pre-flight `roboticToneInDraft` flags captive phrasing, generic city/state callouts, and buzzwords. It also flags the linked deal's own city, state, and DBA name (the DBA only in subjects and opening lines).
  - It never flags omitting them. The never-sent `personalization_rationale` and Layne's own Spokane line are exempt.
  - `CENTRAVITY_CRITIC_RULES` and `BRAND_WALLS` now explicitly allow the generic founder line. Naming his agency, its carrier, Stoops Insurance, or his handles is still a violation, and the three-layer carrier wall is unchanged.

### Tests
`npm test` runs `check:skills` and then `npm run test:unit`, which is Node's built-in runner on the app's TypeScript (`tests/register.mjs` hooks plus the in-memory `tests/fake-supabase.ts`). `tests/followups.test.ts` covers:
- manual default;
- auto-schedule and in-order delivery;
- cap-queued Step 1 then pending, then scheduling from the real send;
- cancellation on booking or stage, cron suppression on `replied`, and Pause / Resume / Cancel;
- a cap-delayed Step 2 deferring Step 3, plus the pure window and resume rules.

`tests/voice.test.ts` covers the robotic-voice pre-flight and the directive.

### Beta 2.0 offer correction (Round 2, first 60 days free)
The earlier Phase 3H copy still said "$75/month for 60 days", which implied paying $75 during the beta. The real offer:
- **Round 2 of our beta** / "our second beta group" (Round 1 already ran).
- **First 60 days free**, with hands-on setup on their floor and direct access to Layne. Cancel anytime.
- **Locked in at $75/month for life** after the free 60 days if they stay, instead of post-beta retail.

Pacing: Step 1 stays conversational (Spokane floor story, casual mention of a small second round, first 60 days free, 15-minute demo). Step 2 keeps the "finding out on the 3rd is too late" angle and notes Round 2 spots get the first 60 days free on their live floor. Step 3 gives the full close.

`BETA_OFFER_COPY` and `findOutdatedPricing()` now reject "$75/month for 60 days", "$75 a month for 60 days", and close variants, while still blocking $50 and passing "first 60 days free" plus "$75/month" / "$75 a month" as the lifetime lock-in. The live `brand-and-offer` wiki row was updated to match.

## 25. Phase 3I: Duplicate-Lead Modal UX + Make.com Gmail Reply & Bounce Auto-Stopper

### Round 2 offer copy check
No changes needed. The Phase 3H correction is in every skill, the drafter and Critic rules, the validator, and the live `brand-and-offer` wiki row (verified against the database).

### Duplicate leads on "+ New Lead"
Emails are compared exactly after lowercasing. Gmail `+tag` aliases (`lpstoops83+test1@gmail.com` and `lpstoops83+test2@gmail.com`) are separate prospects, and nothing dedupes by website or email domain, so two agents on `statefarm.com` are never merged.

`ingestLeads(admin, leads, origin, duplicates)` takes a `DuplicatePolicy`:
- **`refresh`** (the default): the `lead-ingest` webhook and Apify imports. An existing card on that email gets its metadata refreshed, as before.
- **`report`**: manual entry. Nothing is written; the result carries `deduped: true` plus `existing: {deal_id, title, contact_name, stage}`.
- **`allow`**: manual entry with `allow_duplicate_email: true`. Inserts a fresh `enriched` card with `external_ref = dup:<8 hex>:<email>` and `metadata.duplicate_of`, so the original keeps the unique `lead:<email>` ref. Its draft task is keyed off that ref too, so it gets its own sequence.

`POST /api/centravity/leads` accepts `allow_duplicate_email` (default `false`) and honors it only for `origin: "manual_ui"`. In `NewLeadModal`, a duplicate keeps the modal open and shows an amber callout: "An existing card already uses `{email}` ({title} · {stage})." It has two buttons:
- **Open Existing Card** opens that card's drawer.
- **Create Separate Test Card Anyway** re-submits with the flag and opens the new card's drawer.

### `POST /api/webhooks/outreach-reply`
This route uses `authorizeWebhook`: a timing-safe `x-stratt-webhook-secret` check, or the owner session for the simulator, the same as `cal` and `lead-ingest`. `classifyInbound` (`src/lib/centravity/inbound.ts`, pure) checks in this order:

| Kind | Detected by | Effect on every card using that exact address |
| --- | --- | --- |
| `bounce` | Sender `mailer-daemon@` / `postmaster@`, or a subject like "Delivery Status Notification" / "Undeliverable" / "Address not found" | The failed recipient is parsed from the body (`Final-Recipient`, "wasn't delivered to ..."). Unsent steps are suppressed, the stage moves `enriched` / `sequence_active` to `closed_lost`, and the card gets `metadata.email_bounced` and `lost_reason: "bounced"`. |
| `auto_reply` | `headers.auto_submitted` set and not `no`, `headers.x_autoreply` set, or an out-of-office / automatic-reply subject | Logged in `metadata.last_inbound` only. The address is live, so the sequence keeps running. |
| `opt_out` | The prospect's own text (the quoted thread and our "reply no thanks" line removed) says no thanks / not interested / unsubscribe / remove me / stop emailing | Unsent steps are suppressed and the stage moves to `closed_lost`, unless the card is already `beta_50` / `full_mrr`. Sets `do_not_contact: true` and `lost_reason: "opted_out"`. `prepareOutreachStep` refuses any later send to a `do_not_contact` card. |
| `reply` | Anything else | Unsent steps are suppressed with "Prospect replied", follow-ups are marked `cancelled`, a cold stage moves to `replied` (later stages are kept), and `replied_at` is set. |

Every processed message sets `metadata.last_inbound` (`kind`, `at`, `subject`, a 280-character excerpt, and `thread_id` / `message_id`); the deal drawer shows it above the composer. The last 25 `message_id`s are kept per card, so Make.com retries return `action: "duplicate"`. Mail from an unknown address returns `200` with `deals: []` and `ignored: "no_matching_prospect"`, so ordinary inbox mail is never retried.

**Make.com setup.** Use Gmail > Watch Emails on the outreach inbox (folder INBOX, criteria "All emails"), then HTTP > Make a request: `POST https://<domain>/api/webhooks/outreach-reply`, header `x-stratt-webhook-secret: <STRATT_WEBHOOK_SECRET>`, body built with JSON > Create JSON. Map:
- `from_email`: Sender's name and email address.
- `subject`, `snippet`, `text_body`: Text content.
- `thread_id`, `message_id`.
- `headers.auto_submitted` / `headers.x_autoreply`: from the module's Headers collection, when available.

The simulator has a "Prospect Replies to Cold Outreach" scenario.

### Tests
`tests/phase3i.test.ts` covers:
- `+tag` aliases kept distinct, no shared-domain dedupe, report vs. allow vs. strict refresh;
- classification, including a quoted opt-out line that must not count as an opt-out;
- bounce recipient parsing and Make.com payload normalization;
- reply, out-of-office, bounce, and opt-out effects, `message_id` idempotency, and a reply stopping both an original and a separate test card.
