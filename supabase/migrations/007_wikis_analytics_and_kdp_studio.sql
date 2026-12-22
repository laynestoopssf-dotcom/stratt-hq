-- =============================================================================
-- STRATT HQ - 007 brand wikis, KDP royalty ledger, KDP Book Studio
--  * public.brand_wikis: editable per-vault Markdown injected into Supervisor + Critic prompts
--  * public.kdp_royalty_entries: imported KDP royalty / order rows (de-duplicated by row_hash)
--  * public.kdp_book_projects + kdp_book_plates: Zero-Canva book studio state
--  * private Storage bucket kdp-assets (owner-only)
--  * agent_runs.run_type gains image_generation; flash-lite ledger rows re-priced
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Brand wikis
-- -----------------------------------------------------------------------------
create table public.brand_wikis (
  id           uuid primary key default gen_random_uuid(),
  workspace_id public.workspace_slug not null references public.workspaces (id) on delete cascade,
  slug         text not null check (slug ~ '^[a-z0-9][a-z0-9-]*$'),
  title        text not null check (length(title) between 1 and 200),
  content_md   text not null check (length(content_md) <= 60000),
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (workspace_id, slug)
);

create trigger brand_wikis_set_updated_at
  before update on public.brand_wikis
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- KDP royalty ledger (Little Blueberry only)
-- -----------------------------------------------------------------------------
create table public.kdp_royalty_entries (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   public.workspace_slug not null default 'little_blueberry'
    references public.workspaces (id) on delete cascade
    check (workspace_id = 'little_blueberry'),
  report_month   text not null check (report_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  title          text not null check (length(title) between 1 and 500),
  asin           text,
  format         text not null check (format in ('Paperback', 'Hardcover', 'eBook')),
  marketplace    text not null default 'Amazon.com',
  net_units      integer not null default 0,
  kenp_read      integer not null default 0 check (kenp_read >= 0),
  currency       text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  royalty_amount numeric(10, 2) not null default 0,
  row_hash       text not null unique,
  created_at     timestamptz not null default now()
);

create index kdp_royalty_entries_month_idx on public.kdp_royalty_entries (report_month);

-- -----------------------------------------------------------------------------
-- KDP Book Studio
-- -----------------------------------------------------------------------------
create table public.kdp_book_projects (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        public.workspace_slug not null default 'little_blueberry'
    references public.workspaces (id) on delete cascade
    check (workspace_id = 'little_blueberry'),
  source_task_id      uuid references public.task_queue (id) on delete set null,
  title               text not null check (length(title) between 1 and 200),
  subtitle            text,
  author_imprint      text not null default 'The Bearded Bear',
  trim_width_in       numeric(5, 3) not null default 8.5 check (trim_width_in > 0),
  trim_height_in      numeric(5, 3) not null default 11.0 check (trim_height_in > 0),
  include_bleed       boolean not null default false,
  paper_type          text not null default 'white'
    check (paper_type in ('white', 'cream', 'standard_color', 'premium_color')),
  interior_page_count integer not null default 96 check (interior_page_count between 24 and 828 and interior_page_count % 2 = 0),
  plate_count         integer not null default 48 check (plate_count between 1 and 120),
  qr_bonus_url        text not null default 'https://littleblueberry.co/bonus' check (qr_bonus_url ~ '^https://'),
  qr_bonus_headline   text,
  cover_prompt        text,
  cover_storage_path  text,
  cover_approved      boolean not null default false,
  kdp_metadata        jsonb not null default '{}'::jsonb,
  status              text not null default 'artwork_review'
    check (status in ('draft', 'artwork_review', 'print_ready', 'uploaded_to_kdp')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- One studio project per promoted mission, so "Open in KDP Book Studio" is idempotent.
create unique index kdp_book_projects_source_task_uidx
  on public.kdp_book_projects (source_task_id) where source_task_id is not null;

create trigger kdp_book_projects_set_updated_at
  before update on public.kdp_book_projects
  for each row execute function public.set_updated_at();

create table public.kdp_book_plates (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.kdp_book_projects (id) on delete cascade,
  plate_number  integer not null check (plate_number between 1 and 120),
  caption       text,
  prompt        text not null check (length(prompt) between 1 and 2000),
  storage_path  text,
  status        text not null default 'queued'
    check (status in ('queued', 'generating', 'awaiting_layne', 'approved', 'rejected')),
  revision_note text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (project_id, plate_number)
);

create trigger kdp_book_plates_set_updated_at
  before update on public.kdp_book_plates
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- RLS, grants, Realtime (same pattern as 003/004/006: owner-only, no anon, no truncate)
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['brand_wikis', 'kdp_royalty_entries', 'kdp_book_projects', 'kdp_book_plates'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_stratt_owner())) with check ((select public.is_stratt_owner()))',
      t || '_owner_all', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke truncate, references, trigger on public.%I from anon, authenticated, service_role', t);
    execute format('alter table public.%I replica identity full', t);
  end loop;
end $$;

alter publication supabase_realtime
  add table public.brand_wikis, public.kdp_royalty_entries, public.kdp_book_projects, public.kdp_book_plates;

-- -----------------------------------------------------------------------------
-- Private Storage bucket for plates, covers, and compiled PDFs (owner-only)
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kdp-assets', 'kdp-assets', false, 52428800,
        array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy kdp_assets_owner_select on storage.objects
  for select to authenticated
  using (bucket_id = 'kdp-assets' and (select public.is_stratt_owner()));

create policy kdp_assets_owner_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'kdp-assets' and (select public.is_stratt_owner()));

create policy kdp_assets_owner_update on storage.objects
  for update to authenticated
  using (bucket_id = 'kdp-assets' and (select public.is_stratt_owner()))
  with check (bucket_id = 'kdp-assets' and (select public.is_stratt_owner()));

create policy kdp_assets_owner_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'kdp-assets' and (select public.is_stratt_owner()));

-- -----------------------------------------------------------------------------
-- Ledger: image generation runs + corrected flash-lite pricing ($0.30 / $2.50 per 1M)
-- -----------------------------------------------------------------------------
alter table public.agent_runs drop constraint agent_runs_run_type_check;
alter table public.agent_runs add constraint agent_runs_run_type_check
  check (run_type in ('routing', 'drafting', 'revision', 'critic', 'q_spec', 'live_voice', 'image_generation'));

update public.agent_runs
   set estimated_cost_usd = round((prompt_tokens * 0.30 + completion_tokens * 2.50) / 1000000.0, 6)
 where model = 'gemini-3.5-flash-lite';

-- -----------------------------------------------------------------------------
-- Seed: Color Your Friends royalty history (row_hash matches the browser importer:
-- sha256 of "month|title|asin|format|marketplace|currency|units|kenp|royalty#occurrence")
-- -----------------------------------------------------------------------------
insert into public.kdp_royalty_entries
  (report_month, title, asin, format, marketplace, net_units, kenp_read, currency, royalty_amount, row_hash)
select m, t, a, f, mk, u, 0, c, r,
       encode(sha256(convert_to(format('%s|%s|%s|%s|%s|%s|%s|%s|%s#0', m, t, a, f, mk, c, u, 0, r::numeric(10, 2)), 'UTF8')), 'hex')
  from (values
    ('2026-06', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.com',   14, 'USD',  45.36),
    ('2026-07', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.com',   22, 'USD',  71.28),
    ('2026-08', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.com',   31, 'USD', 100.44),
    ('2026-08', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.ca',     3, 'CAD',  15.00),
    ('2026-09', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.com',   38, 'USD', 123.12),
    ('2026-09', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.ca',     4, 'CAD',  20.00),
    ('2026-09', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.co.uk',  2, 'GBP',   4.76),
    ('2026-10', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.com',   47, 'USD', 152.28),
    ('2026-10', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.ca',     6, 'CAD',  30.00),
    ('2026-10', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.co.uk',  5, 'GBP',  11.90),
    ('2026-11', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.com',   63, 'USD', 204.12),
    ('2026-11', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.ca',     9, 'CAD',  45.00),
    ('2026-11', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.co.uk',  7, 'GBP',  16.66),
    -- Current month from the Orders report: units only, royalty not settled yet (estimated in /analytics).
    ('2026-12', 'Color Your Friends', 'B0DCYF4821', 'Paperback', 'Amazon.com',   41, 'USD',   0.00)
  ) as v (m, t, a, f, mk, u, c, r)
on conflict (row_hash) do nothing;

-- -----------------------------------------------------------------------------
-- Seed: brand wikis (generated from wiki/<workspace_id>/*.md; Reset to Repo Default re-reads these files)
-- -----------------------------------------------------------------------------
insert into public.brand_wikis (workspace_id, slug, title, content_md)
values
  ('centravity', 'brand-and-offer', 'Centravity HQ - Brand & Offer', $wiki$# Centravity HQ

**Entity:** Centravity, LLC dba **Centravity HQ** - a standalone B2B software company.
**Domains:** `centravityhq.com` (marketing) and `app.centravityhq.com` (product).
**Stage:** Beta (60-day paid beta, moving to full MRR).

## What it is
B2B SaaS for **insurance agency owners** who want their team's production visible and coached every day:
- **Live production scoreboards** - who is writing what today, this week, this month, against goal.
- **Commission pacing** - where each producer and the agency will land at month-end at the current pace.
- **AI producer coaching** - daily nudges and call-prep prompts built from activity patterns, not customer data.

## Who it is for
- Independent and captive-affiliated agency owners with 3-25 producers.
- Pain: production lives in spreadsheets and carrier portals; owners find out a month is lost when it is already lost.
- Identity hook: "Run your agency off a live scoreboard, not a rear-view mirror."

## Offer ladder
1. **15-minute Cal.com demo** - a fast, screen-shared walkthrough on the owner's own goals (never their customer data).
2. **$50/mo, 60-day beta** - full product, white-glove setup, direct founder feedback channel.
3. **Full MRR tier** - standard per-agency subscription after the beta (pricing announced to beta agencies first).

## Voice
Operator to operator. Confident, specific, numbers-first, zero hype. Short sentences. Talk about pacing, visibility, and coaching rhythms - not "disruption".

## Compliance wall (OBA)
- Centravity is a **standalone LLC**, separate from any insurance practice. Never reference The Bearded Agent, Stoops Spokane, or the founder's agency work.
- **Zero carrier endorsement claims.** Never imply a carrier built, approved, partners with, or recommends Centravity. Carrier names may appear only as neutral integration facts once integrations exist.
- **Zero agency policyholder data.** The product works on producer activity and agency-entered production totals. Never ask for, import, or display policyholder names, policy numbers, premiums tied to individuals, or claims data.
- No guarantees of revenue or commission outcomes.
$wiki$),
  ('stoops_spokane', 'public-brand-and-airgap', 'The Bearded Agent - Public Brand & Air-Gap Wall', $wiki$# The Bearded Agent (Stoops Spokane)

**What this vault is:** the *public, community-facing* local brand of a Spokane insurance agent, plus warm partner relationships. It is top-of-funnel only. All actual insurance work happens outside STRATT HQ in licensed, carrier-approved systems.

## Content franchises
- **Monday Manifesto** - a short, upbeat Monday video or post: one practical life-in-Spokane idea, a local shout-out, and a friendly sign-off.
- **Spokane Coverage Saga** - story-driven local explainers about *situations* (new homeowners, first winter on the South Hill, moving to Spokane Valley) told as community stories. General education only, never product pitches or numbers.
- **Where's Jake Wednesday** - local spotlight series featuring a Spokane small business, coffee shop, trail, or event.

Voice: neighborly, bearded-guy-next-door warmth, humble, funny, proudly Spokane. Never salesy.

## Partner referral relationships (two tracks)
1. **Realtors** - Spokane-area agents who want a responsive, friendly contact to introduce to their clients.
2. **Mortgage lenders / loan officers** - lenders who need fast, courteous introductions before closing.

STRATT tracks only the *relationship* (partner name, company, stage, last check-in) and drafts partner-facing content such as check-in messages, co-marketing ideas, and thank-yous.

## HARD AIR-GAP WALL
Top-of-funnel community content and warm partner handoff **only**. Strictly forbidden anywhere in this vault - drafts, deals, notes, or prompts:
- Any personal data about a consumer: names tied to insurance needs, addresses, phone, email, **DOB**, **SSN**, driver's license, VIN.
- **Policy numbers**, carrier account numbers, claims details.
- **Underwriting promises** ("you'll qualify", "we can cover that").
- **Premium quotes**, rates, savings claims, or price comparisons.
- Carrier names used to solicit, or any implied carrier endorsement.

The handoff ends at "a partner introduced someone and Layne will reach out directly outside STRATT". If someone shares protected data, stop, do not repeat or store it, and redirect to a direct conversation.
$wiki$),
  ('neon_safari', 'channel-and-bridge', 'NEON SAFARI TV - Channel & Bridge', $wiki$# NEON SAFARI TV

**Platforms:** YouTube Shorts and TikTok.
**Format:** high-retention 3D animal micro-stories (15-45 seconds), glowing neon-lit animal characters in a playful safari world.

## Retention formula
1. **3-second visual hook (max):** open mid-action on a striking visual (a glowing baby elephant sneezing confetti, a neon chameleon changing colors mid-blink). No logos, no slow intros.
2. **Mid-clip curiosity shift:** around the halfway mark, twist the expectation (the tiny animal saves the big one, the shadow belongs to someone unexpected) to stop the swipe.
3. **Seamless loop ending:** the final frame flows back into the first so replays feel natural and count toward retention.

## Production notes
- One clear animal hero per short; simple readable silhouettes.
- Captions: big, short, high-contrast; at most six words on screen at a time.
- Music: upbeat, royalty-free, kid-friendly.
- Every short is family-safe: no peril that frightens toddlers, no mean humor, no brand-name products.

## Bridge to Little Blueberry (the only allowed cross-venture link)
- Family-safe CTA at the end or in the pinned comment: "Color this friend! Free coloring pages for your kids - link in bio."
- The link goes to Little Blueberry's **QR bonus coloring pack** page, where a *parent* opts in by email.
- Never target or collect anything from children; CTAs speak to parents and grown-ups.
- Never reference insurance, Centravity, Stoops Spokane, or Bearded Apparel.

## KPIs
Shorts velocity (drafted -> rendered -> published per week), average view duration, loop rate, and bridge clicks to the bonus pack.
$wiki$),
  ('little_blueberry', 'catalog-and-kdp-specs', 'Little Blueberry - Catalog & KDP Specs', $wiki$# Little Blueberry Publishing

A children's **coloring and activity** publishing house on Amazon KDP, plus an off-Amazon QR bonus-pack reader flywheel.

**Imprints:** *The Bearded Bear* (default author/imprint on covers) and *Little Blueberry Publishing*.

## Catalog anchor
**Color Your Friends** - the flagship coloring book: 48 illustrations on 96 single-sided `8.5" x 11"` white-paper pages (each illustration backed by a blank page so markers never bleed through). Every new title follows the same proven format unless Layne says otherwise.

## KDP print geometry (paperback)
- **Trim:** 8.5 x 11 in (612 x 792 pt). Interior safe margin 0.375 in. With bleed the interior page is 8.625 x 11.25 in.
- **Spine width per page:** white paper `0.002252"`, cream `0.0025"`, premium color `0.002347"`. A 96-page white interior has a `0.216192"` spine.
- **Full wrap cover:** width = `trim width x 2 + spine + 0.25"` and height = `trim height + 0.25"` (`0.125"` bleed on all four outer edges). 96 pages white = `17.466" x 11.25"`.
- **Spine text** only at **80 pages or more**; below that the spine stays blank.
- **Barcode reserve:** a clean white `2.0" x 1.2"` box on the lower-right of the back cover, `0.25"` from the bottom trim and the spine fold. Nothing important may sit there.

## Amazon metadata rules
- **7 backend keyword slots**, each at most **50 characters**; no repeats of title words, no competitor or trademarked character names, no "bestseller" or "free".
- HTML description uses only KDP-allowed tags (`p, b, i, u, br, ul, ol, li, h4, h5, h6`).
- **AI-generated content disclosure is mandatory**: images made with image models are declared as AI-generated in the KDP content questionnaire. Text written with AI assistance is declared too.
- **Upload pacing:** at most **3 new titles per 24 hours** to stay clear of KDP's volume-spam signals.

## Human gates (everything else is automated)
1. **Gate 1 - Artwork approval:** Layne approves every plate and the cover in the KDP Book Studio contact sheet.
2. **Gate 2 - Upload:** Layne uploads the finished interior and cover PDFs and pastes the metadata on kdp.amazon.com.

## QR bonus-pack flywheel
Every interior ends with a **Bonus Coloring Pack QR page**. A grown-up scans it, lands on the off-Amazon bonus page, and opts in with a *parent* email to receive free printable pages. Funnel: `qr_scan -> parent_optin -> launch_team -> repeat_buyer`.
- Collect parent email only - never a child's name, age, photo, birthday, or email (COPPA).
- Never offer anything in exchange for a review or ask for star ratings.
$wiki$),
  ('bearded_apparel', 'prelaunch-discovery-brief', 'Bearded Apparel - Pre-Launch Discovery Brief', $wiki$# Bearded Apparel - PRE-LAUNCH DISCOVERY VAULT

**Status:** no live clothing brand, storefront, orders, customers, or reviews exist yet. Everything here is research and validation before a launch decision.

## Mission
Find and validate one underserved niche at the intersection of:
- **Bearded lifestyle** - identity, beard pride, everyday beard life.
- **Grooming** - beard oil, balm, wash, and care rituals.
- **"Show Up As You Are"** - self-care and personal-acceptance themes for men who rarely see themselves in grooming or apparel marketing.

## Bundle economics (Printify apparel + Supliful beard care)
- Pair one **Printify** garment (tee, hoodie, beanie, dad cap) with one **Supliful** grooming SKU (oil, balm, wash).
- **Landed COGS** = garment blank + print + garment shipping + grooming unit + grooming shipping.
- **Fees** = Stripe processing (about 2.9% + $0.30 per order) plus packaging.
- **Target: 60%+ gross bundle margin** at the planned retail price. Bundles under 50% are rejected unless they are deliberate loss-leaders with a stated reason.
- Every cost is an estimate until confirmed in the Printify and Supliful catalogs.

## Validation before launch
Low-cost tests with a budget cap, success metric, and kill criteria, for example:
- Waitlist landing page with two capsule concepts (A/B).
- Creator seeding with 3-5 bearded micro-creators.
- A $100-$300 paid social test measuring waitlist cost per sign-up.
- Pre-order interest poll in beard-care communities (no personal data stored).

## Brand voice (draft)
Warm, confident, a little funny, never macho. Acceptance over perfection: "Show up as you are."

## Compliance wall
- **Zero insurance cross-marketing:** never mention insurance, The Bearded Agent, Stoops Spokane, or Centravity.
- Never claim a store, orders, customers, sales, or reviews exist.
- Grooming copy stays cosmetic: no medical, hair-growth, or "clinically proven" claims.
- No personal data about individuals; competitors are referenced only by public, brand-level information.
$wiki$)
on conflict (workspace_id, slug) do nothing;
