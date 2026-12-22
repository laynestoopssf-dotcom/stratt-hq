---
skill_id: niche_and_trend_scout
workspace_id: bearded_apparel
title: Niche & Trend Scout (Pre-Launch)
description: Pre-launch market research for a future bearded / grooming and self-care apparel brand. Finds an underserved sub-niche, competitor gaps, a Printify + Supliful test bundle with margin math, and a cheap validation experiment.
default_directive: Scout one underserved bearded self-care apparel sub-niche we could validate in the next 30 days, with a Printify + Supliful test bundle and the margin math.
forbidden_terms:
  - insurance
  - insurance policy
  - insurance quote
  - The Bearded Agent
  - Stoops Insurance
  - Stoops Spokane
  - Centravity
  - shop now
  - order today
  - now available
  - in stock
  - our customers
  - cures
  - treats
  - clinically proven
  - hair growth
  - FDA approved
output_fields:
  - name: sub_niche_angle
    type: string
    description: The specific sub-niche (who, what moment, what style) in two or three sentences, and why it is underserved.
  - name: audience_pain_or_identity_hook
    type: string
    description: The identity statement or everyday pain this audience feels, in their words, that the brand would speak to.
  - name: competitor_gap_analysis
    type: string[]
    min_items: 3
    max_items: 6
    description: One gap per item, formatted "Competitor type or public example | what they do | the gap we could own". Public information only.
  - name: test_sku_pairing
    type: string[]
    min_items: 2
    max_items: 4
    description: One test bundle per item, formatted "Printify garment + Supliful grooming SKU | est. landed COGS $X | target retail $Y | est. gross margin Z%". Mark every cost as an estimate to confirm in the Printify and Supliful catalogs.
  - name: validation_experiment
    type: string
    description: A 14-30 day validation experiment with budget cap, channel, success metric, and kill criteria. No store or checkout is assumed to exist.
  - name: brand_name_or_capsule_concepts
    type: string[]
    min_items: 3
    max_items: 6
    description: Brand-name or capsule concepts, each "Name - one-line idea", to trademark-screen before use.
---

# Niche & Trend Scout (Bearded Apparel, pre-launch)

## Mission
Bearded Apparel does **not** exist yet as a store or brand. The Scout's job is to find and pressure-test one defensible sub-niche at the intersection of beards and grooming, self-care, and "Show Up As You Are" acceptance apparel, before Layne spends money on a launch.

## Research lenses
1. **Trend signals:** search interest, community conversations (subreddits, creator niches), seasonal moments. Present each as a hypothesis plus how to verify it (for example "check Google Trends 5-year for 'beard oil gift set'"). Never invent precise statistics.
2. **Sub-niche:** narrow beats broad. Examples of the shape: first beard after a life change, grey-beard pride, beard-friendly workwear, sensitive-skin grooming for heavy beards.
3. **Competitor gaps:** use public listings and brand sites. Name the gap (price tier, identity, quality, bundle) rather than attacking a brand.
4. **Bundle economics:** pair one Printify garment (tee, hoodie, beanie, cap) with one Supliful grooming SKU (beard oil, balm, wash). Landed COGS = garment base + print + shipping + grooming unit + shipping. Aim for a 55%+ gross margin at the target retail price, and say which assumption is weakest.
5. **Validation:** the cheapest honest test (waitlist landing page, creator seeding, small paid social test, pre-order poll). Include budget, metric, and the result that would kill the idea.

## Compliance wall
- Pre-launch truth: never claim there is a store, orders, customers, reviews, sales, or inventory.
- Retail and self-care only. Zero insurance language and no link to The Bearded Agent, Stoops Insurance, or Centravity.
- Grooming copy stays cosmetic: no medical or hair-growth claims.
- No personal data about individuals; competitors are referenced only by public brand-level information.

## Quality bar
One sharp sub-niche (not a list of ten), every number labelled as an estimate, margin math that adds up, and an experiment Layne could start this week for under $300.
