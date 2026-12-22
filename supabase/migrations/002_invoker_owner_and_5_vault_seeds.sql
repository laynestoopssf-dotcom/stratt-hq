-- =============================================================================
-- STRATT HQ - 002 invoker owner check, owner whitelist, 5-vault seeds
-- =============================================================================

-- -----------------------------------------------------------------------------
-- is_stratt_owner(): run with the caller's permissions.
-- The stratt_owners_read_self policy lets a signed-in user see only their own
-- row, which is all this check needs.
-- -----------------------------------------------------------------------------
create or replace function public.is_stratt_owner()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1 from public.stratt_owners o where o.user_id = (select auth.uid())
  );
$$;

grant select on public.stratt_owners to authenticated;

-- -----------------------------------------------------------------------------
-- Owner whitelist
-- -----------------------------------------------------------------------------
insert into public.stratt_owners (user_id)
select id from auth.users where email = 'laynestoopssf@gmail.com'
on conflict (user_id) do nothing;

-- -----------------------------------------------------------------------------
-- Seed: task_queue (every venture, spread across statuses)
-- -----------------------------------------------------------------------------
insert into public.task_queue
  (id, workspace_id, supervisor_id, skill_name, title, draft_payload, status, critic_passed, critic_notes)
values
  ('b1000000-0000-4000-8000-000000000003', 'centravity', 'a1000000-0000-4000-8000-000000000001',
   'lead_enrichment', 'Sample: Enrich 40 mid-market logistics leads',
   '{"segment": "mid_market_logistics", "target_count": 40, "sources": ["apollo", "linkedin"]}'::jsonb,
   'researching', false, null),

  ('b1000000-0000-4000-8000-000000000004', 'stoops_spokane', 'a1000000-0000-4000-8000-000000000002',
   'brand_content_drafting', 'Sample: "Bearded Agent" Spokane farmers market reel',
   '{"channel": "instagram_reel", "hook": "Spokane neighbors, show up as you are.", "cta": "Follow for local spotlights", "mentions_insurance_products": false}'::jsonb,
   'awaiting_layne', true, 'Sample: air-gap clean, no product solicitation, OBA separation respected.'),
  ('b1000000-0000-4000-8000-000000000005', 'stoops_spokane', 'a1000000-0000-4000-8000-000000000002',
   'partner_referral_intake', 'Sample: Onboard two South Hill realtor partners',
   '{"partner_types": ["realtor", "realtor"], "intake_form": "partner_v1", "fields_collected": ["business_name", "partner_type", "preferred_contact_channel"]}'::jsonb,
   'drafting', false, null),

  ('b1000000-0000-4000-8000-000000000006', 'neon_safari', 'a1000000-0000-4000-8000-000000000003',
   'retention_analysis', 'Sample: Diagnose 3s drop-off on axolotl short',
   '{"video_id": "ns_short_014", "avg_view_pct": 0.41, "drop_second": 3, "hypothesis": "Hook too slow"}'::jsonb,
   'approved', true, 'Sample: analysis sound; recommended hook rewrite approved.'),

  ('b1000000-0000-4000-8000-000000000007', 'little_blueberry', 'a1000000-0000-4000-8000-000000000004',
   'reader_flywheel', 'Sample: Launch-team invite email for "Snowy Owl Says Goodnight"',
   '{"audience": "opted_in_parents", "subject": "Join the Snowy Owl launch team?", "bonus": "printable coloring pages"}'::jsonb,
   'qc_review', false, null),
  ('b1000000-0000-4000-8000-000000000008', 'little_blueberry', 'a1000000-0000-4000-8000-000000000004',
   'kdp_csv_parsing', 'Sample: Reconcile November KDP royalties',
   '{"period": "2026-11", "titles": 4, "status_note": "CSV parser stub pending Q-SPEC-LB-001"}'::jsonb,
   'failed', false, 'Sample: blocked until the KDP CSV parser ships.'),

  ('b1000000-0000-4000-8000-000000000009', 'bearded_apparel', 'a1000000-0000-4000-8000-000000000005',
   'drop_planning', 'Sample: "Show Up As You Are" winter capsule launch copy',
   '{"capsule": "SUAYA-W26", "skus": {"apparel": ["hoodie_charcoal", "beanie_moss"], "grooming": ["beard_oil_cedar"]}}'::jsonb,
   'awaiting_layne', true, 'Sample: SKU routing verified (apparel -> Printify, grooming -> Supliful).'),
  ('b1000000-0000-4000-8000-000000000010', 'bearded_apparel', 'a1000000-0000-4000-8000-000000000005',
   'order_lifecycle', 'Sample: Investigate order stuck before routing',
   '{"order_ref": "BA-1007", "stuck_stage": "paid", "minutes_since_payment": 180}'::jsonb,
   'researching', false, null)
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- Seed: pipeline_deals (each venture's own tracks and stages)
-- stoops_spokane rows hold partner business metadata only (air-gap).
-- -----------------------------------------------------------------------------
insert into public.pipeline_deals
  (id, workspace_id, track, stage, entity_name, value_cents, metadata, last_activity_at)
values
  -- centravity: saas_pipeline
  ('c1000000-0000-4000-8000-000000000003', 'centravity', 'saas_pipeline', 'enriched',
   'Sample: Cascade Freight Co.', 0,
   '{"source": "apollo", "employees": 120, "sample": true}'::jsonb, now() - interval '5 hours'),
  ('c1000000-0000-4000-8000-000000000004', 'centravity', 'saas_pipeline', 'sequence_active',
   'Sample: Inland Cold Storage', 0,
   '{"sequence": "logistics_v2", "step": 3, "sample": true}'::jsonb, now() - interval '1 day'),
  ('c1000000-0000-4000-8000-000000000005', 'centravity', 'saas_pipeline', 'beta_50',
   'Sample: Palouse Distribution', 5000,
   '{"plan": "beta_50", "stripe_subscription_id": "sub_sample_001", "sample": true}'::jsonb, now() - interval '3 days'),
  ('c1000000-0000-4000-8000-000000000006', 'centravity', 'saas_pipeline', 'full_mrr',
   'Sample: Riverside 3PL', 49900,
   '{"plan": "growth", "stripe_subscription_id": "sub_sample_002", "sample": true}'::jsonb, now() - interval '6 days'),

  -- stoops_spokane: partner_referral + community_inbound
  ('c1000000-0000-4000-8000-000000000007', 'stoops_spokane', 'partner_referral', 'partner_qualified',
   'Sample: South Hill Realty Group', 0,
   '{"partner_type": "realtor", "referral_count": 0, "intake_source": "partner_form", "sample": true}'::jsonb, now() - interval '8 hours'),
  ('c1000000-0000-4000-8000-000000000008', 'stoops_spokane', 'partner_referral', 'handoff_complete',
   'Sample: Kendall Yards Auto Service', 0,
   '{"partner_type": "auto_shop", "referral_count": 5, "intake_source": "event", "sample": true}'::jsonb, now() - interval '4 days'),
  ('c1000000-0000-4000-8000-000000000009', 'stoops_spokane', 'community_inbound', 'inbound_inquiry',
   'Sample: Perry District Block Party', 0,
   '{"channel": "instagram_dm", "topic": "event_sponsorship", "sample": true}'::jsonb, now() - interval '2 hours'),

  -- neon_safari: shorts_pipeline
  ('c1000000-0000-4000-8000-000000000010', 'neon_safari', 'shorts_pipeline', 'scripted',
   'Sample: Snow Leopard Night Hunt', 0,
   '{"format": "vertical_30s", "sample": true}'::jsonb, now() - interval '6 hours'),
  ('c1000000-0000-4000-8000-000000000011', 'neon_safari', 'shorts_pipeline', 'published',
   'Sample: Axolotl Smile Science', 0,
   '{"views": 18400, "avg_view_pct": 0.41, "sample": true}'::jsonb, now() - interval '2 days'),
  ('c1000000-0000-4000-8000-000000000012', 'neon_safari', 'shorts_pipeline', 'bridged',
   'Sample: Owl Moon Lullaby', 0,
   '{"views": 52300, "bridge_clicks": 610, "bridge_target": "little_blueberry", "sample": true}'::jsonb, now() - interval '5 days'),

  -- little_blueberry: reader_flywheel (aggregate cohorts, no child data)
  ('c1000000-0000-4000-8000-000000000013', 'little_blueberry', 'reader_flywheel', 'qr_scan',
   'Sample: Snowy Owl - December QR cohort', 0,
   '{"cohort_size": 212, "book": "snowy_owl_says_goodnight", "sample": true}'::jsonb, now() - interval '3 hours'),
  ('c1000000-0000-4000-8000-000000000014', 'little_blueberry', 'reader_flywheel', 'parent_optin',
   'Sample: Snowy Owl - opted-in parents', 0,
   '{"cohort_size": 64, "optin_rate": 0.30, "sample": true}'::jsonb, now() - interval '1 day'),
  ('c1000000-0000-4000-8000-000000000015', 'little_blueberry', 'reader_flywheel', 'repeat_buyer',
   'Sample: Bedtime Trio repeat buyers', 89700,
   '{"cohort_size": 30, "avg_order_cents": 2990, "sample": true}'::jsonb, now() - interval '9 days'),

  -- bearded_apparel: orders + drops
  ('c1000000-0000-4000-8000-000000000016', 'bearded_apparel', 'orders', 'paid',
   'Sample: Order BA-1007', 6800,
   '{"items": [{"sku": "hoodie_charcoal", "type": "apparel", "provider": "printify"}, {"sku": "beard_oil_cedar", "type": "grooming", "provider": "supliful"}], "sample": true}'::jsonb,
   now() - interval '3 hours'),
  ('c1000000-0000-4000-8000-000000000017', 'bearded_apparel', 'orders', 'in_production',
   'Sample: Order BA-1004', 3400,
   '{"items": [{"sku": "beanie_moss", "type": "apparel", "provider": "printify"}], "sample": true}'::jsonb,
   now() - interval '1 day'),
  ('c1000000-0000-4000-8000-000000000018', 'bearded_apparel', 'drops', 'sampling',
   'Sample: SUAYA Winter 26 Capsule', 0,
   '{"capsule": "SUAYA-W26", "sku_count": 3, "sample": true}'::jsonb, now() - interval '2 days')
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- Seed: sla_heartbeats (every venture; bearded_apparel order routing stays breached)
-- -----------------------------------------------------------------------------
insert into public.sla_heartbeats
  (id, workspace_id, check_key, description, threshold_minutes, last_pass_at)
values
  ('d1000000-0000-4000-8000-000000000003', 'stoops_spokane', 'partner_intake_reply_within_4h',
   'Sample: every new partner intake gets a reply within 4 hours.', 240, now() - interval '1 hour'),
  ('d1000000-0000-4000-8000-000000000004', 'neon_safari', 'short_published_every_48h',
   'Sample: a new short is published at least every 48 hours.', 2880, now() - interval '20 hours'),
  ('d1000000-0000-4000-8000-000000000005', 'little_blueberry', 'qr_optin_digest_daily',
   'Sample: the QR opt-in digest runs at least daily.', 1440, now() - interval '30 hours'),
  ('d1000000-0000-4000-8000-000000000006', 'centravity', 'stripe_webhook_heartbeat_1h',
   'Sample: a Stripe webhook is received at least hourly.', 60, now() - interval '10 minutes')
on conflict (id) do nothing;

select public.stratt_sla_sweep();
