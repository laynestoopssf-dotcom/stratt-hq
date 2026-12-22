# STRATT HQ — Flight Deck v1.0 Architecture

STRATT HQ is a standalone executive control plane: an AI command center, a multi-venture CRM/pipeline engine, and a hierarchical agent orchestrator. It runs on Next.js (App Router), Supabase (Postgres + Auth + Realtime), and the Google Gen AI SDK (`@google/genai`).

## 1. Isolation Rule

- This repository is a **standalone control plane**. It never connects to external SaaS production databases or to captive insurance carrier systems.
- Every business row carries a non-null `workspace_id` drawn from the `public.workspace_slug` enum. There is no "global" business data.
- Cross-workspace references are blocked at the database level with composite foreign keys (for example, a task's supervisor must belong to the same workspace as the task).
- Integrations with the outside world happen only through narrow, Zod-validated inbound webhooks and outbound Make.com webhooks (Milestone 4).

## 2. The Five Workspace Vaults

| `workspace_id` | Venture | Accent |
| --- | --- | --- |
| `centravity` | B2B SaaS sales pipeline | `#06b6d4` cyan |
| `stoops_spokane` | *The Bearded Agent* local brand + Partner Referral Intake | `#f59e0b` gold |
| `neon_safari` | Autonomous 3D animal shorts pipeline | `#10b981` emerald |
| `little_blueberry` | Book catalog + QR bonus-page reader flywheel | `#6366f1` indigo |
| `bearded_apparel` | `Show Up As You Are` apparel & grooming drops | `#f97316` orange |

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
- **Q Engineering Relay:** Stratt writes engineering specs into `dev_handoffs`; Q (the engineering agent) reads them through `/api/q-relay` and reports progress back (`queued -> in_progress -> pr_open -> merged`).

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

Models are configurable with `GEMINI_ORCHESTRATOR_MODEL` and `GEMINI_CRITIC_MODEL` (default `gemini-2.5-flash`).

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
- **Funnel:** two-track Partner Referral Intake. Once a referral is handed to a partner, STRATT stops tracking the individual.

### `neon_safari` — 3D Animal Shorts
- **Allowed:** content pipeline state, aggregate retention telemetry, traffic-bridge click counts into book funnels.
- **Forbidden:** viewer-level PII; platform credentials stored in rows (use env or vault only).

### `little_blueberry` — Book Catalog & Reader Flywheel
- **Allowed:** catalog metadata, aggregate KDP CSV sales, QR bonus-page funnel state (`qr_scan -> parent_optin -> launch_team -> repeat_buyer`) with opt-in contact data.
- **Forbidden:** data about children; contacting anyone who has not opted in.

### `bearded_apparel` — Show Up As You Are
- **Allowed:** drop and capsule metadata, order lifecycle state, SKU routing decisions.
- **Routing rule:** apparel SKUs go to **Printify**, grooming SKUs go to **Supliful**. Orders flow Stripe -> Make.com webhook -> fulfillment provider.
- **Forbidden:** storing full card data or full shipping addresses beyond what fulfillment needs.

## 6. Data Model (`supabase/migrations/`)

| Table | Purpose | Realtime |
| --- | --- | --- |
| `stratt_owners` | Auth user IDs allowed to operate STRATT HQ | no |
| `workspaces` | Vault metadata, compliance rules, accent, autonomy thresholds | no |
| `agent_cards` | A2A registry for Tier 2 and Tier 3 agents | no |
| `task_queue` | Mission Board items and the critic gate | yes |
| `pipeline_deals` | Multi-venture CRM deals, referrals, and orders | yes |
| `sla_heartbeats` | Deterministic pacing watchdog | yes |
| `dev_handoffs` | Stratt <-> Q engineering bridge | yes |

All Realtime tables use `replica identity full`, so UPDATE and DELETE events carry the full previous row.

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
- **Service role (`SUPABASE_SERVICE_ROLE_KEY`):** server-only. Used by API routes (dispatch, critic, webhooks, Q relay) and bypasses RLS. It must never be shipped to the browser or prefixed with `NEXT_PUBLIC_`.
- **Realtime** `postgres_changes` subscriptions respect RLS, so only owners receive events.

## 8. SLA Watchdog (Deterministic Pacing)

- `sla_heartbeats` stores one row per `(workspace_id, check_key)` with a `threshold_minutes` budget and a `last_pass_at` timestamp.
- Whatever performs the work (a webhook, a worker, or the CEO) updates `last_pass_at`.
- `public.stratt_sla_sweep()` is pure SQL. It sets `status = 'breached'` when `last_pass_at` is missing or older than the threshold, otherwise `'ok'`, and stamps `last_checked_at`. It returns the number of breached checks.
- `pg_cron` runs the sweep every 5 minutes (`cron.schedule('stratt-sla-sweep', '*/5 * * * *', ...)`). Because `sla_heartbeats` is in the Realtime publication, the Telemetry Bar updates live after each sweep.
- No LLM is involved in pacing decisions.
