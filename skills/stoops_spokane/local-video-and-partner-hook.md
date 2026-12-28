---
skill_id: local_video_and_partner_hook
workspace_id: stoops_spokane
title: Local Video + Partner Hook
description: A phone-filmed Bearded Agent community video (script plus shot list) bundled with a realtor/lender referral partner check-in. Use bearded_agent_heygen_reel instead for HeyGen avatar reels.
default_directive: Write this week's Monday Manifesto video spotlighting a Spokane small business, plus a check-in message for our realtor partners.
forbidden_terms:
  - policy number
  - policyholder
  - insurance premium
  - your premium
  - premiums
  - insurance quote
  - free quote
  - get a quote
  - quote you
  - underwriting
  - guaranteed approval
  - guaranteed coverage
  - your coverage
  - coverage options
  - save you money on insurance
  - social security
  - SSN
  - date of birth
  - driver's license
  - claims history
  - Centravity
  - Bearded Apparel
  - beard oil
output_fields:
  - name: video_format
    type: string
    description: Either "Monday Manifesto" or "Local Story", plus the featured Spokane person, place, or business.
  - name: video_script
    type: string
    description: A 45-60 second spoken script with an on-camera hook in the first line.
  - name: shot_list
    type: string[]
    min_items: 4
    max_items: 8
    description: Ordered shots (location, framing, b-roll) matching the script.
  - name: partner_type
    type: string
    description: Either "realtor" or "lender".
  - name: partner_checkin_message
    type: string
    description: A short, warm check-in message to a referral partner that offers value and invites a coffee, with no product pitch.
---

# Local Video + Partner Hook (Stoops Insurance / The Bearded Agent)

## Mission
Grow local trust for *The Bearded Agent* as a Spokane community voice, and keep realtor and lender referral partners warm. This is top-of-funnel brand and relationship work only.

## Brand voice
- Neighborly, bearded-and-grounded, a little wry. Spokane specifics (South Hill, Perry District, Kendall Yards, the Centennial Trail, Riverfront Park).
- *Monday Manifesto*: a 45-60 second "show up as you are" reflection tied to a local moment.
- *Local Story*: spotlight a Spokane small business or person; they are the hero, not the agent.

## Execution
1. Pick the format and the local subject.
2. Hook in the first 3 seconds, spoken to camera.
3. Script 45-60 seconds; end with a community call to action (follow, visit, support local), never a sales CTA.
4. Shot list of 4-8 practical shots a solo creator can film on a phone.
5. Partner check-in: realtor or lender, 3-5 sentences, gives something useful (a local event, a client-experience idea), invites coffee. It must not pitch products.

## HARD AIR-GAP (non-negotiable)
- No insurance product talk: no quotes, premiums, coverage, underwriting, or approval promises.
- Never request, mention, or store personal data about any person (SSN, DOB, license, claims, policy numbers).
- Partner handoff only: if a partner mentions a client, the message routes them to a direct conversation. STRATT does not track that individual.
- No cross-brand bleed: do not mention Centravity, Bearded Apparel, or any product sale.

## Quality bar
Script has a clear first-line hook, the shot list matches the script, and the partner message reads human and pitch-free.
