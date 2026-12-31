---
skill_id: beta_outreach_cascade
workspace_id: centravity
title: Beta Outreach Cascade
description: Agency-owner pain-point hook, landing page angle, and a 3-step Beta 2.0 ($75/month, 60 days) sequence ending in a 15-minute Cal.com demo.
default_directive: Build a beta outreach cascade for captive P&C agency owners who find out the month is lost on the 28th.
forbidden_terms:
  - endorsed by
  - carrier-approved
  - carrier approved
  - official partner of
  - State Farm
  - statefarm
  - good neighbor
  - like a good neighbor
  - Bearded Agent
  - beardedagentnw
  - inwinsurancegroup
  - laynestoopssf
  - Allstate
  - Farmers Insurance
  - American Family
  - The Bearded Agent
  - Stoops Insurance
  - Bearded Apparel
  - guaranteed revenue
  - guaranteed results
output_fields:
  - name: pain_point_hook
    type: string
    description: One or two sentence opener naming a specific, felt operational pain for agency owners.
  - name: landing_page_angle
    type: string
    description: Headline + subhead + 3 bullet benefits for the beta landing page, as plain text.
  - name: sequence
    type: string[]
    min_items: 3
    max_items: 3
    description: Exactly three outreach emails (day 0, day 3, day 7). Each item includes a subject line and body.
  - name: demo_cta
    type: string
    description: "The closing call to action for a 15-minute Cal.com demo, including the Beta 2.0 offer: $75/month for 60 days."
---

# Beta Outreach Cascade (Centravity)

## Mission
Fill the Centravity Beta 2.0 cohort: $75/month (capped rate) for 60 days, then standard pricing. Never quote $50 or any other beta price; $50 is retired pricing and the QC Critic fails it. The only conversion goal is a booked 15-minute Cal.com demo.

## Audience
Owners and office managers of captive P&C agencies (5-40 staff) running a producer floor: production tracked in spreadsheets, commission pacing discovered at month-end, and new producers who stall on objections.

## Brand voice
- Operator-to-operator. Plain, direct, specific. No hype, no exclamation marks.
- Lead with their pain in their words ("Friday afternoon renewal scramble"), then the outcome, then the offer.
- Numbers beat adjectives. If you cite a number, frame it as an example, never a promise.

## Execution
1. **Pain-point hook:** name one concrete workflow pain. Avoid generic "save time".
2. **Landing page angle:** headline (max 10 words), subhead (max 25 words), three outcome bullets.
3. **Sequence (exactly 3 emails):**
   - Day 0: pain + one-line product promise + soft ask.
   - Day 3: a short before/after story of one agency workflow.
   - Day 7: the Beta 2.0 offer ($75/month for 60 days, cancel anytime) + Cal.com demo link placeholder `{{cal_link}}`.
   - Frame every email around the agency floor scoreboard, producer commission pacing, and AI objection coaching, and sign each one exactly `Layne Stoops | Centravity HQ`.
4. **Demo CTA:** one sentence, specific, includes "15 minutes" and the beta terms.

## Compliance wall
- Centravity is independent software. Never imply that any insurance carrier endorses, approves, or partners with it.
- Never name any carrier, carrier brand, or carrier slogan, even though the audience is captive agencies. Do not reference Layne's insurance practice, Stoops Insurance, his personal handles, or any other STRATT venture. A deterministic validator blocks approval and send on any of these.
- No guaranteed outcomes (revenue, retention, or close rates).

## Quality bar
Every field is filled, the sequence has exactly three emails, and the demo CTA contains the beta price and the 15-minute demo.
