-- =============================================================================
-- STRATT HQ (Flight Deck v1.0) - 001 core schema
-- Multi-venture control plane. Every business row is scoped by workspace_id.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Extensions
-- -----------------------------------------------------------------------------
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- -----------------------------------------------------------------------------
-- Types
-- -----------------------------------------------------------------------------
create type public.workspace_slug as enum (
  'centravity',
  'stoops_spokane',
  'neon_safari',
  'little_blueberry',
  'bearded_apparel'
);

create type public.task_status as enum (
  'researching',
  'drafting',
  'qc_review',
  'awaiting_layne',
  'approved',
  'failed'
);

create type public.handoff_status as enum (
  'queued',
  'in_progress',
  'pr_open',
  'merged'
);

-- -----------------------------------------------------------------------------
-- Shared trigger
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Owners (CEO access list)
-- -----------------------------------------------------------------------------
create table public.stratt_owners (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_stratt_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.stratt_owners o where o.user_id = (select auth.uid())
  );
$$;

revoke execute on function public.is_stratt_owner() from public, anon;
grant execute on function public.is_stratt_owner() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- workspaces
-- -----------------------------------------------------------------------------
create table public.workspaces (
  id                  public.workspace_slug primary key,
  display_name        text not null,
  description         text not null default '',
  theme_accent        text not null check (theme_accent ~ '^#[0-9a-fA-F]{6}$'),
  compliance_rules    jsonb not null default '{}'::jsonb,
  autonomy_thresholds jsonb not null default '{}'::jsonb,
  air_gapped          boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create trigger workspaces_set_updated_at
  before update on public.workspaces
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- agent_cards (A2A registry; Tier 1 Stratt Core lives in code)
-- -----------------------------------------------------------------------------
create table public.agent_cards (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  public.workspace_slug not null references public.workspaces (id) on delete cascade,
  agent_key     text not null check (agent_key ~ '^[a-z0-9_.-]+$'),
  tier          smallint not null,
  role          text not null,
  name          text not null,
  description   text not null default '',
  card          jsonb not null default '{}'::jsonb,
  capabilities  text[] not null default '{}',
  allowed_tools text[] not null default '{}',
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint agent_cards_tier_role_chk check (
    (tier = 2 and role in ('supervisor', 'critic'))
    or (tier = 3 and role = 'worker')
  ),
  constraint agent_cards_workspace_key_uniq unique (workspace_id, agent_key),
  constraint agent_cards_id_workspace_uniq unique (id, workspace_id)
);

create unique index agent_cards_one_active_tier2_role_idx
  on public.agent_cards (workspace_id, role)
  where is_active and tier = 2;

create trigger agent_cards_set_updated_at
  before update on public.agent_cards
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- task_queue (Mission Board)
-- -----------------------------------------------------------------------------
create table public.task_queue (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  public.workspace_slug not null references public.workspaces (id) on delete cascade,
  supervisor_id uuid,
  skill_name    text not null,
  title         text not null,
  draft_payload jsonb not null default '{}'::jsonb,
  status        public.task_status not null default 'researching',
  critic_passed boolean not null default false,
  critic_notes  text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint task_queue_supervisor_same_workspace_fk
    foreign key (supervisor_id, workspace_id)
    references public.agent_cards (id, workspace_id)
    on delete set null (supervisor_id),
  constraint task_queue_critic_gate_chk check (
    status not in ('awaiting_layne', 'approved') or critic_passed
  )
);

create index task_queue_workspace_status_idx on public.task_queue (workspace_id, status);
create index task_queue_supervisor_idx on public.task_queue (supervisor_id, workspace_id);

create trigger task_queue_set_updated_at
  before update on public.task_queue
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- pipeline_deals (multi-venture CRM / orders)
-- -----------------------------------------------------------------------------
create table public.pipeline_deals (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     public.workspace_slug not null references public.workspaces (id) on delete cascade,
  track            text not null,
  stage            text not null,
  entity_name      text not null,
  value_cents      bigint not null default 0 check (value_cents >= 0),
  metadata         jsonb not null default '{}'::jsonb,
  last_activity_at timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- stoops_spokane hard air-gap: no policyholder PII or carrier/quoting keys.
  constraint pipeline_deals_stoops_air_gap_chk check (
    workspace_id <> 'stoops_spokane'
    or not (metadata ?| array[
      'ssn', 'social_security_number', 'dob', 'date_of_birth', 'drivers_license',
      'policy_number', 'policy_id', 'policyholder', 'carrier', 'carrier_name',
      'premium', 'quote', 'quote_id', 'coverage', 'vin', 'medical',
      'health_history', 'beneficiary'
    ])
  )
);

create index pipeline_deals_board_idx on public.pipeline_deals (workspace_id, track, stage);
create index pipeline_deals_activity_idx on public.pipeline_deals (workspace_id, last_activity_at desc);

create trigger pipeline_deals_set_updated_at
  before update on public.pipeline_deals
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- sla_heartbeats (deterministic pacing watchdog)
-- -----------------------------------------------------------------------------
create table public.sla_heartbeats (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      public.workspace_slug not null references public.workspaces (id) on delete cascade,
  check_key         text not null check (check_key ~ '^[a-z0-9_.-]+$'),
  description       text not null default '',
  threshold_minutes integer not null check (threshold_minutes > 0),
  last_pass_at      timestamptz,
  last_checked_at   timestamptz,
  status            text not null default 'ok' check (status in ('ok', 'breached')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint sla_heartbeats_workspace_check_uniq unique (workspace_id, check_key)
);

create trigger sla_heartbeats_set_updated_at
  before update on public.sla_heartbeats
  for each row execute function public.set_updated_at();

create or replace function public.stratt_sla_sweep()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  breached_count integer;
begin
  update public.sla_heartbeats h
     set status = case
           when h.last_pass_at is null
             or now() - h.last_pass_at > make_interval(mins => h.threshold_minutes)
           then 'breached'
           else 'ok'
         end,
         last_checked_at = now();

  select count(*) into breached_count
    from public.sla_heartbeats
   where status = 'breached';

  return breached_count;
end;
$$;

revoke execute on function public.stratt_sla_sweep() from public, anon, authenticated;
grant execute on function public.stratt_sla_sweep() to service_role;

-- -----------------------------------------------------------------------------
-- dev_handoffs (Stratt <-> Q engineering bridge)
-- -----------------------------------------------------------------------------
create table public.dev_handoffs (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        public.workspace_slug not null references public.workspaces (id) on delete cascade,
  spec_code           text not null,
  target_files        text[] not null default '{}',
  acceptance_criteria text[] not null default '{}',
  status              public.handoff_status not null default 'queued',
  pr_url              text check (pr_url is null or pr_url ~ '^https://'),
  diff_summary        text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint dev_handoffs_workspace_spec_uniq unique (workspace_id, spec_code),
  constraint dev_handoffs_pr_url_required_chk check (
    status not in ('pr_open', 'merged') or pr_url is not null
  )
);

create index dev_handoffs_workspace_status_idx on public.dev_handoffs (workspace_id, status);

create trigger dev_handoffs_set_updated_at
  before update on public.dev_handoffs
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Row Level Security (authenticated CEO owner only; service role bypasses)
-- -----------------------------------------------------------------------------
alter table public.stratt_owners  enable row level security;
alter table public.workspaces     enable row level security;
alter table public.agent_cards    enable row level security;
alter table public.task_queue     enable row level security;
alter table public.pipeline_deals enable row level security;
alter table public.sla_heartbeats enable row level security;
alter table public.dev_handoffs   enable row level security;

create policy stratt_owners_read_self on public.stratt_owners
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy workspaces_owner_all on public.workspaces
  for all to authenticated
  using ((select public.is_stratt_owner()))
  with check ((select public.is_stratt_owner()));

create policy agent_cards_owner_all on public.agent_cards
  for all to authenticated
  using ((select public.is_stratt_owner()))
  with check ((select public.is_stratt_owner()));

create policy task_queue_owner_all on public.task_queue
  for all to authenticated
  using ((select public.is_stratt_owner()))
  with check ((select public.is_stratt_owner()));

create policy pipeline_deals_owner_all on public.pipeline_deals
  for all to authenticated
  using ((select public.is_stratt_owner()))
  with check ((select public.is_stratt_owner()));

create policy sla_heartbeats_owner_all on public.sla_heartbeats
  for all to authenticated
  using ((select public.is_stratt_owner()))
  with check ((select public.is_stratt_owner()));

create policy dev_handoffs_owner_all on public.dev_handoffs
  for all to authenticated
  using ((select public.is_stratt_owner()))
  with check ((select public.is_stratt_owner()));

revoke all on
  public.stratt_owners,
  public.workspaces,
  public.agent_cards,
  public.task_queue,
  public.pipeline_deals,
  public.sla_heartbeats,
  public.dev_handoffs
from anon;

-- -----------------------------------------------------------------------------
-- Realtime
-- -----------------------------------------------------------------------------
alter table public.task_queue     replica identity full;
alter table public.pipeline_deals replica identity full;
alter table public.dev_handoffs   replica identity full;
alter table public.sla_heartbeats replica identity full;

alter publication supabase_realtime add table
  public.task_queue,
  public.pipeline_deals,
  public.dev_handoffs,
  public.sla_heartbeats;

-- -----------------------------------------------------------------------------
-- pg_cron: SLA sweep every 5 minutes
-- -----------------------------------------------------------------------------
select cron.unschedule(jobid) from cron.job where jobname = 'stratt-sla-sweep';

select cron.schedule(
  'stratt-sla-sweep',
  '*/5 * * * *',
  $cron$select public.stratt_sla_sweep();$cron$
);

-- -----------------------------------------------------------------------------
-- Seed: workspaces
-- -----------------------------------------------------------------------------
insert into public.workspaces
  (id, display_name, description, theme_accent, compliance_rules, autonomy_thresholds, air_gapped)
values
  (
    'centravity',
    'Centravity',
    'B2B SaaS sales pipeline with Cal.com and Stripe webhook listeners.',
    '#06b6d4',
    '{
      "allowed_data": ["business_contact", "company_enrichment", "sequence_state", "demo_bookings", "stripe_subscription_ids"],
      "forbidden_data": ["consumer_pii", "payment_card_data"],
      "pipeline_stages": ["enriched", "sequence_active", "demo_booked", "demo_noshow", "beta_50", "full_mrr"],
      "integrations": ["cal_com", "stripe"]
    }'::jsonb,
    '{"critic_min_score": 0.85, "auto_advance_to_awaiting_layne": true, "ceo_approval_required_for": ["outbound_email_sequence", "pricing_change"]}'::jsonb,
    false
  ),
  (
    'stoops_spokane',
    'Stoops Spokane - The Bearded Agent',
    'Public local Spokane brand and two-track Partner Referral Intake funnel. Top-of-funnel and partner handoff only.',
    '#f59e0b',
    '{
      "air_gap": true,
      "oba_retail_separation": true,
      "allowed_data": ["brand_marketing", "partner_business_name", "partner_type", "referral_counts", "intake_source"],
      "forbidden_data": ["policyholder_pii", "ssn", "dob", "drivers_license", "health_history", "vin", "beneficiary", "carrier_data", "policy_data", "premium", "quote"],
      "tracks": ["partner_referral", "community_inbound"],
      "handoff_rule": "After partner handoff, stop tracking the individual."
    }'::jsonb,
    '{"critic_min_score": 0.95, "auto_advance_to_awaiting_layne": true, "ceo_approval_required_for": ["all_public_content", "partner_outreach"]}'::jsonb,
    true
  ),
  (
    'neon_safari',
    'Neon Safari',
    'Autonomous 3D animal shorts pipeline, retention telemetry, and traffic bridge into book funnels.',
    '#10b981',
    '{
      "allowed_data": ["content_pipeline_state", "aggregate_retention", "traffic_bridge_clicks"],
      "forbidden_data": ["viewer_pii", "platform_credentials_in_rows"],
      "integrations": ["little_blueberry_funnel_bridge"]
    }'::jsonb,
    '{"critic_min_score": 0.8, "auto_advance_to_awaiting_layne": true, "ceo_approval_required_for": ["publish_short"]}'::jsonb,
    false
  ),
  (
    'little_blueberry',
    'Little Blueberry',
    'Book catalog and off-Amazon QR bonus-page reader flywheel with KDP CSV parser stub.',
    '#6366f1',
    '{
      "allowed_data": ["catalog_metadata", "kdp_aggregate_sales", "qr_funnel_state", "opted_in_parent_contact"],
      "forbidden_data": ["child_data", "non_opted_in_contact"],
      "pipeline_stages": ["qr_scan", "parent_optin", "launch_team", "repeat_buyer"]
    }'::jsonb,
    '{"critic_min_score": 0.85, "auto_advance_to_awaiting_layne": true, "ceo_approval_required_for": ["email_to_parents", "launch_team_invite"]}'::jsonb,
    false
  ),
  (
    'bearded_apparel',
    'Bearded Apparel',
    'Show Up As You Are self-care and acceptance clothing and grooming drops with split-POD order routing.',
    '#f97316',
    '{
      "allowed_data": ["drop_metadata", "order_lifecycle_state", "sku_routing"],
      "forbidden_data": ["payment_card_data", "full_shipping_address_beyond_fulfillment"],
      "sku_routing": {"apparel": "printify", "grooming": "supliful"},
      "order_flow": ["stripe", "make_com", "fulfillment_provider"]
    }'::jsonb,
    '{"critic_min_score": 0.85, "auto_advance_to_awaiting_layne": true, "ceo_approval_required_for": ["drop_launch", "price_change"]}'::jsonb,
    false
  );

-- -----------------------------------------------------------------------------
-- Seed: agent_cards (one supervisor + one workspace-scoped critic per vault)
-- -----------------------------------------------------------------------------
insert into public.agent_cards
  (id, workspace_id, agent_key, tier, role, name, description, card, capabilities, allowed_tools)
values
  ('a1000000-0000-4000-8000-000000000001', 'centravity', 'centravity.supervisor', 2, 'supervisor',
   'Centravity Supervisor', 'Runs the B2B SaaS pipeline from enrichment to MRR.',
   '{"protocol": "a2a", "version": "1.0", "skills_dir": "skills/centravity"}'::jsonb,
   array['lead_enrichment', 'sequence_drafting', 'demo_followup'],
   array['task_queue.write', 'pipeline_deals.write', 'gemini.generate']),
  ('a1000000-0000-4000-8000-000000000002', 'stoops_spokane', 'stoops_spokane.supervisor', 2, 'supervisor',
   'Stoops Spokane Supervisor', 'Local brand content and partner referral intake. Air-gapped.',
   '{"protocol": "a2a", "version": "1.0", "skills_dir": "skills/stoops_spokane", "air_gap": true}'::jsonb,
   array['brand_content_drafting', 'partner_referral_intake'],
   array['task_queue.write', 'pipeline_deals.write', 'gemini.generate']),
  ('a1000000-0000-4000-8000-000000000003', 'neon_safari', 'neon_safari.supervisor', 2, 'supervisor',
   'Neon Safari Supervisor', 'Plans and tracks autonomous 3D animal shorts.',
   '{"protocol": "a2a", "version": "1.0", "skills_dir": "skills/neon_safari"}'::jsonb,
   array['shorts_scripting', 'retention_analysis', 'traffic_bridge'],
   array['task_queue.write', 'gemini.generate']),
  ('a1000000-0000-4000-8000-000000000004', 'little_blueberry', 'little_blueberry.supervisor', 2, 'supervisor',
   'Little Blueberry Supervisor', 'Book catalog and QR reader flywheel.',
   '{"protocol": "a2a", "version": "1.0", "skills_dir": "skills/little_blueberry"}'::jsonb,
   array['catalog_management', 'reader_flywheel', 'kdp_csv_parsing'],
   array['task_queue.write', 'pipeline_deals.write', 'gemini.generate']),
  ('a1000000-0000-4000-8000-000000000005', 'bearded_apparel', 'bearded_apparel.supervisor', 2, 'supervisor',
   'Bearded Apparel Supervisor', 'Drops, capsules, and split-POD order routing.',
   '{"protocol": "a2a", "version": "1.0", "skills_dir": "skills/bearded_apparel"}'::jsonb,
   array['drop_planning', 'sku_routing', 'order_lifecycle'],
   array['task_queue.write', 'pipeline_deals.write', 'make_com.webhook', 'gemini.generate']),
  ('a2000000-0000-4000-8000-000000000001', 'centravity', 'centravity.critic', 2, 'critic',
   'Adversarial QC Critic - Centravity', 'Independent reviewer for Centravity drafts.',
   '{"protocol": "a2a", "version": "1.0", "checks": ["no_consumer_pii", "claims_accuracy"]}'::jsonb,
   array['compliance_review'], array['task_queue.review', 'gemini.generate']),
  ('a2000000-0000-4000-8000-000000000002', 'stoops_spokane', 'stoops_spokane.critic', 2, 'critic',
   'Adversarial QC Critic - Stoops Spokane', 'Enforces the air-gap and OBA/retail separation.',
   '{"protocol": "a2a", "version": "1.0", "checks": ["air_gap_no_policyholder_pii", "no_carrier_or_quote_data", "oba_retail_separation"]}'::jsonb,
   array['compliance_review'], array['task_queue.review', 'gemini.generate']),
  ('a2000000-0000-4000-8000-000000000003', 'neon_safari', 'neon_safari.critic', 2, 'critic',
   'Adversarial QC Critic - Neon Safari', 'Independent reviewer for Neon Safari drafts.',
   '{"protocol": "a2a", "version": "1.0", "checks": ["platform_policy", "no_viewer_pii"]}'::jsonb,
   array['compliance_review'], array['task_queue.review', 'gemini.generate']),
  ('a2000000-0000-4000-8000-000000000004', 'little_blueberry', 'little_blueberry.critic', 2, 'critic',
   'Adversarial QC Critic - Little Blueberry', 'Independent reviewer for Little Blueberry drafts.',
   '{"protocol": "a2a", "version": "1.0", "checks": ["no_child_data", "opt_in_only"]}'::jsonb,
   array['compliance_review'], array['task_queue.review', 'gemini.generate']),
  ('a2000000-0000-4000-8000-000000000005', 'bearded_apparel', 'bearded_apparel.critic', 2, 'critic',
   'Adversarial QC Critic - Bearded Apparel', 'Independent reviewer for Bearded Apparel drafts.',
   '{"protocol": "a2a", "version": "1.0", "checks": ["sku_routing_correct", "no_card_data"]}'::jsonb,
   array['compliance_review'], array['task_queue.review', 'gemini.generate']);

-- -----------------------------------------------------------------------------
-- Seed: task_queue
-- -----------------------------------------------------------------------------
insert into public.task_queue
  (id, workspace_id, supervisor_id, skill_name, title, draft_payload, status, critic_passed, critic_notes)
values
  ('b1000000-0000-4000-8000-000000000001', 'centravity', 'a1000000-0000-4000-8000-000000000001',
   'demo_noshow_followup', 'Sample: Re-engage demo no-shows from last week',
   '{"channel": "email", "audience_stage": "demo_noshow", "draft": "Sample follow-up draft."}'::jsonb,
   'awaiting_layne', true, 'Sample: no PII issues, claims verified.'),
  ('b1000000-0000-4000-8000-000000000002', 'neon_safari', 'a1000000-0000-4000-8000-000000000003',
   'shorts_script', 'Sample: Script a 30s short on snow leopards',
   '{"format": "vertical_30s", "bridge_cta": "little_blueberry_bonus_page"}'::jsonb,
   'qc_review', false, null);

-- -----------------------------------------------------------------------------
-- Seed: pipeline_deals
-- -----------------------------------------------------------------------------
insert into public.pipeline_deals
  (id, workspace_id, track, stage, entity_name, value_cents, metadata, last_activity_at)
values
  ('c1000000-0000-4000-8000-000000000001', 'centravity', 'saas_pipeline', 'demo_booked',
   'Sample: Acme Logistics', 49900,
   '{"source": "outbound_sequence", "seats": 10, "sample": true}'::jsonb,
   now() - interval '2 hours'),
  ('c1000000-0000-4000-8000-000000000002', 'stoops_spokane', 'partner_referral', 'partner_intake',
   'Sample: Northside Mortgage Partners', 0,
   '{"partner_type": "mortgage_broker", "referral_count": 3, "intake_source": "partner_form", "sample": true}'::jsonb,
   now() - interval '1 day');

-- -----------------------------------------------------------------------------
-- Seed: sla_heartbeats (one fresh, one stale so the sweep shows a breach)
-- -----------------------------------------------------------------------------
insert into public.sla_heartbeats
  (id, workspace_id, check_key, description, threshold_minutes, last_pass_at)
values
  ('d1000000-0000-4000-8000-000000000001', 'centravity', 'demo_followup_within_24h',
   'Sample: every demo gets a follow-up within 24 hours.', 1440, now() - interval '3 hours'),
  ('d1000000-0000-4000-8000-000000000002', 'bearded_apparel', 'order_routed_within_1h',
   'Sample: every paid order is routed to Printify or Supliful within 1 hour.', 60, now() - interval '3 hours');

-- -----------------------------------------------------------------------------
-- Seed: dev_handoffs
-- -----------------------------------------------------------------------------
insert into public.dev_handoffs
  (id, workspace_id, spec_code, target_files, acceptance_criteria, status, diff_summary)
values
  ('e1000000-0000-4000-8000-000000000001', 'little_blueberry', 'Q-SPEC-LB-001',
   array['src/lib/kdp/parse-csv.ts'],
   array['Parses a KDP royalties CSV into per-title totals', 'Rejects rows without an ASIN'],
   'queued', null),
  ('e1000000-0000-4000-8000-000000000002', 'bearded_apparel', 'Q-SPEC-BA-001',
   array['src/app/api/webhooks/stripe-merch/route.ts'],
   array['Routes apparel SKUs to Printify', 'Routes grooming SKUs to Supliful', 'Validates payload with zod'],
   'in_progress', 'Sample: scaffolding SKU splitter.');

-- Compute initial SLA status from the seeded timestamps.
select public.stratt_sla_sweep();

-- -----------------------------------------------------------------------------
-- After signing up, grant yourself access (run once in the SQL editor):
--   insert into public.stratt_owners (user_id)
--   select id from auth.users where email = 'YOUR_EMAIL';
-- -----------------------------------------------------------------------------
