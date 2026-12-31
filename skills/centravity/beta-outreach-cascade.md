---
skill_id: beta_outreach_cascade
workspace_id: centravity
title: Beta Outreach Cascade
description: "Owner-to-owner pain hook, landing page angle, and a 3-step Round 2 beta sequence in Layne's voice (first 60 days free, then $75/month locked in for life), ending in a 15-minute Cal.com demo."
default_directive: "Build a beta outreach cascade for agency owners who only find out where the month landed when the commission statement shows up."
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
  - captive agent
  - captive agents
  - captive agency
  - captive agencies
  - captive P&C
output_fields:
  - name: pain_point_hook
    type: string
    description: One or two plain sentences naming a pain an agency owner actually feels, in an owner's words (for example not knowing where producers stand between commission statements).
  - name: landing_page_angle
    type: string
    description: Headline + subhead + 3 bullet benefits for the beta landing page, as plain text, in the same owner-to-owner voice.
  - name: sequence
    type: string[]
    min_items: 3
    max_items: 3
    description: Exactly three outreach emails (day 0, day 3, day 7). Each item includes a subject line and body.
  - name: demo_cta
    type: string
    description: "The closing call to action for a 15-minute Cal.com demo, including the Beta 2.0 offer: first 60 days free, then locked in at $75/month for life."
---

# Beta Outreach Cascade (Centravity)

## Mission
Fill Round 2 of the Centravity beta: first 60 days free (hands-on setup, direct access to Layne, cancel anytime), then locked in at $75/month for life if they stay, instead of post-beta retail. Never write "$75/month for 60 days" or "$75 a month for 60 days". Never quote $50 or any other beta price; $50 is retired pricing and the QC Critic fails it. The only conversion goal is a booked 15-minute Cal.com demo.

## Audience
Agency owners and office managers running a team of producers: production tracked in spreadsheets, pacing discovered when the commission statement lands, and new producers who stall on objections.

## Who is writing
Layne runs an agency up in Spokane with his own team of producers. He got tired of duct-taping spreadsheets together just to see daily pacing and where everyone stood between commission statements, so he built Centravity for his own floor: live sales leaderboards, commission tracking, and AI producer coaching. He is opening a small second round of beta for a few other agency owners. Every piece of copy is written by him, one owner to another.

## Voice
- Conversational and grounded. No hype, no exclamation marks, no SaaS buzzwords (unlock, supercharge, streamline, game-changer, seamless, next-level).
- Greet by first name ("Hey Marcus," or "Marcus,"; use `{{first_name}}` as the placeholder). Never "captive" in any form, never a city or state callout ("agents in ID"), and never an agency or DBA name in a subject or hook.
- Numbers are examples from Layne's own floor, never promises.

## Execution
1. **Pain-point hook:** one concrete owner pain in plain words. Avoid generic "save time".
2. **Landing page angle:** headline (max 10 words), subhead (max 25 words), three outcome bullets.
3. **Sequence (exactly 3 emails):**
   - Day 0: the pain, Layne's Spokane floor story in two or three sentences, a casual mention of a small second round of beta (first 60 days free), soft ask. No heavy pricing pitch.
   - Day 3: finding out on the 3rd when commission statements land is too late; Round 2 spots get the first 60 days free on their live floor.
   - Day 7: wrapping up our second beta cohort. First 60 days completely free with hands-on setup; if they keep it afterward they are locked in at $75/month for life instead of post-beta retail. Cal.com demo link placeholder `{{cal_link}}`.
   - Keep every email about live sales leaderboards, commission tracking, and AI producer coaching, and sign each one exactly `Layne Stoops | Centravity HQ`.
4. **Demo CTA:** one sentence, specific, includes "15 minutes", the first 60 days free, and the $75/month lifetime lock-in.

## Compliance wall
- Centravity is independent software. Never imply that any insurance carrier endorses, approves, or partners with it.
- Never name any carrier, carrier brand, or carrier slogan. Layne may say he runs his own agency in Spokane; never name that agency, Stoops Insurance, his personal handles, or any other STRATT venture. A deterministic validator blocks approval and send on any of these.
- No guaranteed outcomes (revenue, retention, or close rates).

## Quality bar
Every field is filled, the sequence has exactly three emails, the demo CTA contains the beta price and the 15-minute demo, and every line reads like one owner talking to another.
