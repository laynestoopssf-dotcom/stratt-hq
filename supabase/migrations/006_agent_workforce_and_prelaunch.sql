-- =============================================================================
-- STRATT HQ - 006 agent workforce ledger + pre-launch / KDP re-alignment
--  * workspaces.operating_stage, agent_cards.autonomy_mode
--  * public.agent_runs: per-execution token / cost / latency ledger (RLS, Realtime)
--  * Bearded Apparel -> Pre-Launch Market & Niche Scout (no live store yet)
--  * Little Blueberry -> Autonomous KDP Production & Flywheel Lead
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Operating stage per vault, autonomy mode per agent
-- -----------------------------------------------------------------------------
alter table public.workspaces
  add column operating_stage text not null default 'live'
    constraint workspaces_operating_stage_chk
    check (operating_stage in ('live', 'beta', 'pre_launch', 'kdp_automation'));

alter table public.agent_cards
  add column autonomy_mode text not null default 'supervised'
    constraint agent_cards_autonomy_mode_chk
    check (autonomy_mode in ('manual', 'supervised', 'proactive'));

update public.workspaces
   set operating_stage = case id
         when 'centravity' then 'beta'
         when 'bearded_apparel' then 'pre_launch'
         when 'little_blueberry' then 'kdp_automation'
         else 'live'
       end;

-- -----------------------------------------------------------------------------
-- agent_runs ledger
-- -----------------------------------------------------------------------------
create table public.agent_runs (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       public.workspace_slug not null references public.workspaces (id) on delete cascade,
  agent_card_id      uuid references public.agent_cards (id) on delete set null,
  task_id            uuid references public.task_queue (id) on delete set null,
  run_type           text not null
    check (run_type in ('routing', 'drafting', 'revision', 'critic', 'q_spec', 'live_voice')),
  model              text not null,
  prompt_tokens      integer not null default 0 check (prompt_tokens >= 0),
  completion_tokens  integer not null default 0 check (completion_tokens >= 0),
  total_tokens       integer not null default 0 check (total_tokens >= 0),
  estimated_cost_usd numeric(10, 6) not null default 0 check (estimated_cost_usd >= 0),
  duration_ms        integer not null default 0 check (duration_ms >= 0),
  passed             boolean,
  summary            text,
  created_at         timestamptz not null default now()
);

create index agent_runs_workspace_created_idx on public.agent_runs (workspace_id, created_at desc);
create index agent_runs_agent_created_idx on public.agent_runs (agent_card_id, created_at desc);
create index agent_runs_task_idx on public.agent_runs (task_id);

alter table public.agent_runs enable row level security;

create policy agent_runs_owner_all on public.agent_runs
  for all to authenticated
  using ((select public.is_stratt_owner()))
  with check ((select public.is_stratt_owner()));

grant select, insert, update, delete on public.agent_runs to authenticated, service_role;
revoke all on public.agent_runs from anon;
revoke truncate, references, trigger on public.agent_runs from anon, authenticated, service_role;

alter table public.agent_runs  replica identity full;
alter table public.agent_cards replica identity full;
alter publication supabase_realtime add table public.agent_runs, public.agent_cards;

-- -----------------------------------------------------------------------------
-- Bearded Apparel: pre-launch market & niche scout (no store, no orders yet)
-- -----------------------------------------------------------------------------
update public.workspaces
   set description = 'PRE-LAUNCH: market and niche research for a future bearded / grooming and self-care apparel brand. No live store, orders, or customers yet.',
       compliance_rules = compliance_rules || $json${
         "pre_launch": true,
         "allowed_data": ["public_trend_signals", "competitor_public_listings", "pod_catalog_costs", "sku_margin_models", "concept_assets"],
         "forbidden_data": ["customer_pii", "payment_card_data", "scraped_personal_profiles"],
         "pre_launch_rules": [
           "Never claim an existing store, orders, customers, reviews, or sales figures.",
           "Label every market number as an estimate with how to verify it.",
           "Margin math uses Printify (apparel) + Supliful (grooming) base costs as stated assumptions."
         ]
       }$json$::jsonb
 where id = 'bearded_apparel';

update public.agent_cards
   set name = 'Pre-Launch Market & Niche Scout',
       description = 'Bearded Apparel is pre-launch: researches bearded / grooming and self-care apparel trends, underserved sub-niches, competitor gaps, and Printify + Supliful bundle margin math before any brand goes live.',
       capabilities = array['trend_research', 'sub_niche_mapping', 'competitor_gap_analysis', 'pod_bundle_margin_math', 'validation_experiments'],
       allowed_tools = array['task_queue.write', 'gemini.generate'],
       card = card || $json${
         "operating_stage": "pre_launch",
         "mandate": "Find and validate one defensible sub-niche before any store exists.",
         "skills": ["niche_and_trend_scout", "self_care_capsule_drop"]
       }$json$::jsonb
 where id = 'a1000000-0000-4000-8000-000000000005';

update public.agent_cards
   set description = 'Reviews pre-launch research: no live-store claims, margin math adds up, trend claims are framed as hypotheses, zero insurance bleed.',
       card = card || $json${
         "checks": ["no_live_store_claims", "margin_math_consistent", "trend_claims_are_hypotheses", "no_insurance_bleed", "no_card_data"]
       }$json$::jsonb
 where id = 'a2000000-0000-4000-8000-000000000005';

delete from public.sla_heartbeats
 where workspace_id = 'bearded_apparel' and check_key = 'order_routed_within_1h';

insert into public.sla_heartbeats
  (workspace_id, check_key, description, threshold_minutes, last_pass_at, last_checked_at, status)
values
  ('bearded_apparel', 'weekly_niche_radar',
   'Pre-launch: at least one niche & trend radar brief clears the Critic every 7 days.',
   10080, now(), now(), 'ok')
on conflict (workspace_id, check_key) do update
  set threshold_minutes = excluded.threshold_minutes,
      description = excluded.description,
      last_pass_at = excluded.last_pass_at,
      last_checked_at = excluded.last_checked_at,
      status = excluded.status;

update public.task_queue
   set skill_name = 'niche_and_trend_scout',
       title = 'Sample: Niche radar - beard-care self-care sub-niches with weak competition',
       status = 'researching',
       critic_passed = false,
       draft_payload = '{}'::jsonb,
       critic_notes = 'Sample pre-launch research mission for the Niche Scout.'
 where id = 'b1000000-0000-4000-8000-000000000010';

-- -----------------------------------------------------------------------------
-- Little Blueberry: autonomous KDP production & flywheel lead
-- -----------------------------------------------------------------------------
update public.workspaces
   set description = 'KDP maximum automation: book concepts, illustration prompt manifests, cover briefs, KDP metadata, and QR bonus funnels are produced by agents. Layne approves artwork and performs the final upload on kdp.amazon.com.',
       compliance_rules = compliance_rules || $json${
         "allowed_data": ["catalog_metadata", "kdp_aggregate_sales", "qr_funnel_state", "opted_in_parent_contact", "book_production_assets"],
         "kdp_rules": {
           "human_gates": ["artwork_approval", "final_kdp_upload"],
           "default_format": "8.5 x 11 in, single-sided, 96 pages, white paper, no bleed",
           "backend_keyword_slots": 7,
           "backend_keyword_max_chars": 50,
           "ai_content_disclosure_required": true
         }
       }$json$::jsonb
 where id = 'little_blueberry';

update public.agent_cards
   set name = 'Autonomous KDP Production & Flywheel Lead',
       description = 'Automates KDP book production: concepts, 48-illustration prompt manifests, cover briefs, 7-slot backend keywords, HTML descriptions, and QR bonus funnels, so Layne only approves artwork and does the final kdp.amazon.com upload.',
       capabilities = array['book_concepting', 'illustration_prompt_manifests', 'cover_briefs', 'kdp_metadata_seo', 'qr_bonus_funnel', 'kdp_csv_parsing'],
       card = card || $json${
         "operating_stage": "kdp_automation",
         "human_gates": ["artwork_approval", "final_kdp_upload"],
         "next_phase": "2D automated interior PDF compiler",
         "skills": ["kdp_book_production_pack", "bonus_pack_funnel_and_kdp_seo"]
       }$json$::jsonb
 where id = 'a1000000-0000-4000-8000-000000000004';

update public.agent_cards
   set description = 'Reviews KDP production packs: metadata limits, AI-content disclosure, COPPA (no child data), and no review incentives.',
       card = card || $json${
         "checks": ["kdp_keyword_limits", "ai_content_disclosure", "no_child_data", "opt_in_only", "no_review_incentives"]
       }$json$::jsonb
 where id = 'a2000000-0000-4000-8000-000000000004';

update public.task_queue
   set skill_name = 'kdp_book_production_pack',
       title = 'Sample: KDP production pack - "Snowy Owl Says Goodnight" bedtime coloring book',
       status = 'qc_review',
       critic_passed = false,
       critic_notes = 'Sample KDP production pack awaiting the Critic.',
       draft_payload = $json${
         "book_title_and_subtitle": "Snowy Owl Says Goodnight: A Calm Bedtime Coloring Book for Kids Ages 3-6",
         "target_age_and_trim_spec": "Ages 3-6. 8.5 x 11 in, single-sided pages, 96 pages, white paper, no bleed, matte cover.",
         "cover_wrap_art_brief": "Front: a round snowy owl in a knit scarf on a crescent moon, soft navy night sky, big friendly title lettering. Back: three small sample line-art plates and the QR bonus badge. Spine left blank for KDP-generated text.",
         "illustration_prompt_batch": [
           "THEME | Winter bedtime in the forest, thick clean outlines, no shading, generous white space",
           "PLATE 01 | Snowy owl yawning on a pine branch under falling snowflakes",
           "PLATE 02 | Owl tucking a baby rabbit into a leaf blanket",
           "PLATE 03 | Moon peeking through tall pine trees with three stars",
           "PLATE 04 | Fox curled up asleep in a snowy den",
           "PLATE 05 | Owl reading a bedtime book to forest friends",
           "PLATE 06 | Cozy log cabin window with a candle and a sleeping cat",
           "PLATE 07 | Snowman wearing pajamas and a nightcap"
         ],
         "kdp_7_backend_keywords": [
           "bedtime coloring book for toddlers",
           "owl coloring pages for kids ages 3-6",
           "calm down activity book preschool",
           "winter animals coloring book kids",
           "simple thick line coloring for kids",
           "goodnight routine gift for toddlers",
           "forest animal coloring book easy"
         ],
         "amazon_html_description": "<p><b>Wind down with Snowy Owl.</b> Forty-eight calm, thick-line pages made for little hands at bedtime.</p><ul><li>Single-sided pages so markers never bleed through</li><li>Big, simple shapes for ages 3-6</li><li>A free printable bonus pack inside (scan the QR code)</li></ul>",
         "bisac_categories": ["JUV002190 JUVENILE FICTION / Animals / Birds", "JUV051000 JUVENILE FICTION / Imagination & Play"],
         "qr_bonus_page_hook": "Scan for 10 free printable snowy-night coloring pages, sent to a parent's email.",
         "kdp_ai_disclosure_checklist": [
           "Disclose AI-generated images in the KDP content questionnaire",
           "Layne approves every plate before it enters the interior PDF",
           "Confirm no trademarked characters appear in any plate",
           "Layne performs the final upload on kdp.amazon.com"
         ]
       }$json$::jsonb
 where id = 'b1000000-0000-4000-8000-000000000007';

-- -----------------------------------------------------------------------------
-- Historical sample runs so /agents has comparisons on day one.
-- Cost = tokens x per-1M rates mirrored from src/lib/gemini/pricing.ts.
-- -----------------------------------------------------------------------------
with rates (model, input_per_m, output_per_m) as (
  values
    ('gemini-3.5-flash-lite', 0.10::numeric, 0.40::numeric),
    ('gemini-3.5-flash',      0.30::numeric, 2.50::numeric)
),
samples (workspace_id, agent_card_id, task_id, run_type, model, prompt_tokens, completion_tokens, duration_ms, passed, summary, ago) as (
  values
    ('centravity'::public.workspace_slug, null::uuid, 'a2708ca0-2619-4b17-a81a-06aa42a32d8a'::uuid, 'routing', 'gemini-3.5-flash-lite', 640, 42, 710, null::boolean, 'Sample: Stratt Core routed to beta_outreach_cascade', interval '2 hours 6 minutes'),
    ('centravity', 'a1000000-0000-4000-8000-000000000001', 'a2708ca0-2619-4b17-a81a-06aa42a32d8a', 'drafting', 'gemini-3.5-flash-lite', 2180, 1240, 4380, null, 'Sample: Beta outreach sequence draft (4 touches)', interval '2 hours 5 minutes'),
    ('centravity', 'a2000000-0000-4000-8000-000000000001', 'a2708ca0-2619-4b17-a81a-06aa42a32d8a', 'critic', 'gemini-3.5-flash-lite', 3110, 236, 2140, true, 'Sample: PASS 0.91 - claims accurate, no consumer PII', interval '2 hours 4 minutes'),
    ('centravity', 'a1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'drafting', 'gemini-3.5-flash-lite', 1720, 880, 3620, null, 'Sample: Demo no-show re-engagement draft', interval '3 days 4 hours'),
    ('centravity', 'a2000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'critic', 'gemini-3.5-flash-lite', 2460, 198, 1890, true, 'Sample: PASS 0.88', interval '3 days 4 hours'),
    ('stoops_spokane', 'a1000000-0000-4000-8000-000000000002', '707f596a-f3a6-4745-a6aa-bc546faaf00e', 'drafting', 'gemini-3.5-flash-lite', 2420, 1010, 4110, null, 'Sample: Monday Manifesto video script draft', interval '21 hours'),
    ('stoops_spokane', 'a2000000-0000-4000-8000-000000000002', '707f596a-f3a6-4745-a6aa-bc546faaf00e', 'critic', 'gemini-3.5-flash-lite', 3380, 312, 2460, false, 'Sample: FAIL 0.62 - quote language crossed the air-gap', interval '21 hours'),
    ('stoops_spokane', 'a1000000-0000-4000-8000-000000000002', '707f596a-f3a6-4745-a6aa-bc546faaf00e', 'revision', 'gemini-3.5-flash-lite', 3560, 1050, 4720, null, 'Sample: Self-heal revision after Critic rejection', interval '20 hours 58 minutes'),
    ('stoops_spokane', 'a2000000-0000-4000-8000-000000000002', '707f596a-f3a6-4745-a6aa-bc546faaf00e', 'critic', 'gemini-3.5-flash-lite', 3410, 288, 2380, false, 'Sample: FAIL 0.81 - below the 0.95 air-gap bar', interval '20 hours 57 minutes'),
    ('stoops_spokane', 'a1000000-0000-4000-8000-000000000002', '64c39efa-6192-489b-97a5-29e29d6dd308', 'drafting', 'gemini-3.5-flash-lite', 2390, 990, 3980, null, 'Sample: Small-business spotlight script draft', interval '4 hours 12 minutes'),
    ('stoops_spokane', 'a2000000-0000-4000-8000-000000000002', '64c39efa-6192-489b-97a5-29e29d6dd308', 'critic', 'gemini-3.5-flash-lite', 3290, 214, 2210, true, 'Sample: PASS 0.96 - air-gap clean', interval '4 hours 11 minutes'),
    ('neon_safari', 'a1000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000002', 'drafting', 'gemini-3.5-flash-lite', 1640, 760, 3150, null, 'Sample: 30s snow leopard short script', interval '1 day 2 hours'),
    ('neon_safari', 'a1000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000006', 'drafting', 'gemini-3.5-flash-lite', 1580, 690, 2960, null, 'Sample: Axolotl retention drop-off diagnosis', interval '2 days 6 hours'),
    ('neon_safari', 'a2000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000006', 'critic', 'gemini-3.5-flash', 2240, 260, 6120, true, 'Sample: PASS 0.87 (stronger critic model)', interval '2 days 6 hours'),
    ('little_blueberry', 'a1000000-0000-4000-8000-000000000004', 'b1000000-0000-4000-8000-000000000007', 'drafting', 'gemini-3.5-flash-lite', 3920, 2310, 6840, null, 'Sample: KDP production pack for "Snowy Owl Says Goodnight"', interval '35 minutes'),
    ('little_blueberry', 'a1000000-0000-4000-8000-000000000004', 'b1000000-0000-4000-8000-000000000008', 'drafting', 'gemini-3.5-flash-lite', 1480, 620, 2890, null, 'Sample: November KDP royalty reconciliation', interval '5 days 3 hours'),
    ('little_blueberry', 'a2000000-0000-4000-8000-000000000004', 'b1000000-0000-4000-8000-000000000008', 'critic', 'gemini-3.5-flash-lite', 2110, 176, 1760, true, 'Sample: PASS 0.93 - aggregate data only', interval '5 days 3 hours'),
    ('bearded_apparel', 'a1000000-0000-4000-8000-000000000005', 'bc52b982-5b92-4bda-84ae-2620451ea60a', 'drafting', 'gemini-3.5-flash-lite', 2260, 1120, 4260, null, 'Sample: Self-care capsule concept draft', interval '6 hours 20 minutes'),
    ('bearded_apparel', 'a2000000-0000-4000-8000-000000000005', 'bc52b982-5b92-4bda-84ae-2620451ea60a', 'critic', 'gemini-3.5-flash-lite', 3040, 224, 2080, true, 'Sample: PASS 0.90 - zero insurance bleed', interval '6 hours 19 minutes'),
    ('bearded_apparel', 'a2000000-0000-4000-8000-000000000005', 'b1000000-0000-4000-8000-000000000009', 'critic', 'gemini-3.5-flash-lite', 2870, 341, 2290, false, 'Sample: FAIL 0.74 - copy implied a live store before launch', interval '1 day 1 hour')
)
insert into public.agent_runs
  (workspace_id, agent_card_id, task_id, run_type, model, prompt_tokens, completion_tokens, total_tokens,
   estimated_cost_usd, duration_ms, passed, summary, created_at)
select s.workspace_id, s.agent_card_id, s.task_id, s.run_type, s.model, s.prompt_tokens, s.completion_tokens,
       s.prompt_tokens + s.completion_tokens,
       round((s.prompt_tokens * r.input_per_m + s.completion_tokens * r.output_per_m) / 1000000, 6),
       s.duration_ms, s.passed, s.summary, now() - s.ago
  from samples s
  join rates r using (model);
