-- Phase 3H: Centravity follow-up stages + fellow-agency-owner voice.
-- Data only and idempotent. pipeline_deals.stage has no check constraint, so the new "replied" and
-- "closed_lost" stages need no DDL; this records them on the vault and refreshes the live brand wiki.

-- 1. Vault stage list (mirror of WORKSPACES.centravity in src/lib/workspaces.ts).
update public.workspaces
set compliance_rules = jsonb_set(
      compliance_rules,
      '{pipeline_stages}',
      '["enriched", "sequence_active", "replied", "demo_booked", "demo_noshow", "beta_50", "full_mrr", "closed_lost"]'::jsonb
    )
where id = 'centravity';

-- 2. Live brand wiki = repo default wiki/centravity/brand-and-offer.md (founder story + owner-to-owner voice).
update public.brand_wikis
set content_md = $wiki$# Centravity HQ

**Entity:** Centravity, LLC dba **Centravity HQ** - a standalone B2B software company.
**Domains:** `centravityhq.com` (marketing) and `app.centravityhq.com` (product).
**Stage:** Beta (Round 2: first 60 days free, then $75/month locked in for life).

## What it is
B2B SaaS for **insurance agency owners** who want their team's production visible and coached every day:
- **Live sales leaderboards** - who is writing what today, this week, this month, against goal.
- **Commission tracking** - where each producer stands between commission statements, and where the agency lands at month-end at the current pace.
- **AI producer coaching** - daily nudges and call-prep prompts built from activity patterns, not customer data.

## Founder story
Layne runs an agency up in Spokane with his own team of producers. He got tired of duct-taping spreadsheets together just to see daily pacing and where everyone stood between commission statements, so he built Centravity for his own floor. Now he is opening a small second round of beta for a few other agency owners.

## Who it is for
- Agency owners running a team of 3-25 producers.
- Pain: production lives in spreadsheets; owners find out where the month landed when the commission statement shows up, after it is too late to fix.

## Offer ladder
1. **15-minute Cal.com demo** - a fast, screen-shared walkthrough on the owner's own goals (never their customer data).
2. **Beta 2.0, Round 2 of our beta** - first 60 days free, with hands-on setup on their floor and direct access to Layne. Cancel anytime. If they stay after the free 60 days, they are locked in at $75/month for life.
3. **Full retail after beta closes** - the higher standard per-agency subscription for agencies that join after Round 2. Round 2 agencies that stay keep the $75/month lifetime lock-in.

## Voice
One working agency owner talking to another. Conversational, grounded, specific, zero hype. Short sentences.
- Greet by first name, casually ("Hey Marcus," or "Marcus,"). Never stuff the prospect's agency or DBA name into a subject or the opening lines.
- Never say "captive" in any form ("captive agent", "captive agency", "captive P&C"), and never call out the prospect's city or state ("your agency in Boise", "agents in ID"). That reads as a scraped lead list, not a peer.
- No SaaS buzzwords: unlock, supercharge, streamline, game-changer, seamless, next-level.
- Talk about daily pacing, where producers stand between statements, and coaching rhythms - not "disruption".

## Compliance wall (OBA)
- Centravity is a **standalone LLC**, separate from any insurance practice. Layne may say he runs his own agency in Spokane; never name that agency, its carrier, Stoops Insurance, The Bearded Agent, or his personal handles.
- **Zero carrier endorsement claims.** Never imply a carrier built, approved, partners with, or recommends Centravity. Carrier names may appear only as neutral integration facts once integrations exist.
- **Zero agency policyholder data.** The product works on producer activity and agency-entered production totals. Never ask for, import, or display policyholder names, policy numbers, premiums tied to individuals, or claims data.
- No guarantees of revenue or commission outcomes.
$wiki$,
    updated_at = now()
where workspace_id = 'centravity'
  and slug = 'brand-and-offer';
