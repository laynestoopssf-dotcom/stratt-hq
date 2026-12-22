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
| `stoops_spokane` | *The Bearded Agent* local brand + Partner Referral Intake | `live` | `#f59e0b` gold |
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
    SupStoops[Stoops Spokane Supervisor]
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

### `stoops_spokane` — The Bearded Agent (HARD AIR-GAP)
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
| `cal` | `centravity` | `event: BOOKING_CREATED\|BOOKING_RESCHEDULED\|BOOKING_NO_SHOW`, `attendee_name`, `agency_name`, `email`, `scheduled_at` (ISO 8601) | Prospect (`cal:<email>`) to `demo_booked` or `demo_noshow` (never regresses `beta_50`/`full_mrr`), heals `demo_followup_within_24h`, queues a pre-call brief or no-show reschedule task once per event. |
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
