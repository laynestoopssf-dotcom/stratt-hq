---
skill_id: bearded_agent_heygen_reel
workspace_id: stoops_spokane
title: Bearded Agent HeyGen Reel
description: A 9:16 vertical talking-head reel for The Bearded Agent's recurring series (Monday Manifesto, Spokane Coverage Saga, Where's Jake Wednesday, Partner / Community Spotlight), scripted for the HeyGen digital twin and voice clone, plus Lorretta's social caption.
default_directive: Draft a 25-second Spokane Coverage Saga reel about preventing ice dams during a South Hill winter.
forbidden_terms:
  - policy number
  - policyholder
  - policyholders
  - insurance premium
  - your premium
  - premiums
  - insurance quote
  - free quote
  - get a quote
  - quote you
  - rate quote
  - lowest rate
  - deductible
  - underwriting
  - guaranteed approval
  - guaranteed coverage
  - your coverage
  - coverage options
  - you're covered
  - you are covered
  - fully covered
  - got you covered
  - covered by your
  - we can cover
  - bind coverage
  - save you money on insurance
  - social security
  - SSN
  - date of birth
  - driver's license
  - claims history
  - claim number
  - Centravity
  - Bearded Apparel
  - beard oil
  - Little Blueberry
  - Neon Safari
output_fields:
  - name: series_format
    type: string
    enum: [monday_manifesto, coverage_saga, wheres_jake_wednesday, community_spotlight]
    description: The recurring series this reel belongs to.
  - name: target_duration_seconds
    type: integer
    minimum: 18
    maximum: 120
    description: Spoken length in seconds, inside the series window (Monday Manifesto 60-120, Coverage Saga 20-45, Where's Jake Wednesday 20-30, Community Spotlight 20-35).
  - name: hook_first_3s
    type: string
    max_chars: 90
    description: The scroll-stopping opening line, speakable in 3 seconds (12 words max). The spoken_script must start with exactly this line.
  - name: spoken_script
    type: string
    max_chars: 2000
    description: The full monologue the HeyGen voice clone speaks, opening with hook_first_3s. Plain spoken English only, about 2.5 words per second of target_duration_seconds. Commas and periods for pauses. No stage directions, brackets, parentheses, emojis, hashtags, handles, URLs, labels, or markdown symbols.
  - name: avatar_motion_and_framing
    type: string
    max_chars: 500
    description: Natural-language motion and framing notes for the 9:16 1080p digital twin (energy, gestures, eye contact, framing). Sent to HeyGen as the motion prompt.
  - name: seedance_broll_cues
    type: string[]
    optional: true
    max_items: 6
    max_chars: 200
    description: Optional cutaway shots for finishing in HeyGen Studio, each tied to a line of the script, for example "Over the roof rake line - snowy South Hill rooftop, slow push-in". Empty for a single-take talking head.
  - name: on_screen_caption_hook
    type: string
    max_chars: 48
    description: Burned-in headline, 6 words max.
  - name: lorretta_social_caption
    type: string
    max_chars: 1200
    description: Ready-to-schedule Instagram / Facebook / TikTok caption for Lorretta, 1-3 short lines plus a community call to action, ending with 5-10 Spokane local hashtags (at least one containing "Spokane").
  - name: compliance_self_check
    type: string
    max_chars: 240
    description: One line confirming air-gap adherence (community education only; no personal data, policy or quote data, coverage promises, or cross-brand mentions).
---

# Bearded Agent HeyGen Reel (Stoops Insurance / The Bearded Agent)

## Mission
Script a short vertical reel that Layne's HeyGen digital twin ("Bearded Agent -- 1", voice "Bearded Agent") speaks to camera. The reel builds local trust and Spokane pride for *The Bearded Agent*. It is top-of-funnel community storytelling and education only. It never sells, quotes, or promises anything about insurance.

## Series formats
- **monday_manifesto** (60-120s): an upbeat "show up as you are" Monday reflection tied to a real Spokane moment, one practical idea, and a friendly sign-off.
- **coverage_saga** (20-45s): a story-driven local explainer about a *situation* (an ice dam on a South Hill roof, a first winter in Spokane Valley, a new homeowner's first spring melt). Teach what happens and practical prevention steps. General education only: never what a policy pays, what is or is not covered, prices, or product advice. When the situation is personal, the reel ends with "every home is different, talk it through with a local pro you trust".
- **wheres_jake_wednesday** (20-30s): the weekly Wednesday local spotlight from the brand wiki. A quick, playful reveal of a Spokane small business, coffee shop, trail, or event. The place is the hero.
- **community_spotlight** (20-35s): celebrate a referral partner's business (realtor or lender, by business name only) or a community organization or event. Tell what they do for Spokane. No client stories, no implied endorsement of insurance, no financial promises.

## Writing for the voice clone
1. Open with `hook_first_3s`, word for word. Make it a question, a surprising local fact, or a "here's what nobody tells you" line.
2. Write for the ear: short sentences, contractions, one idea per sentence. Use commas and periods for natural pauses. Spell out symbols ("percent", "and") and avoid abbreviations ("Street", not "St.").
3. Length: about 2.5 spoken words per second. A 25-second reel is roughly 55-70 words; 60 seconds is roughly 140-160.
4. The `spoken_script` string holds only the words spoken aloud. No stage directions, bracketed cues, parentheses, emojis, hashtags, handles, URLs, section labels, or markdown. HeyGen reads everything literally.
5. End with a community call to action: follow, save, share, visit, support local. Never "call me for a quote" or any sales ask.

## Avatar, framing, and finishing
- `avatar_motion_and_framing`: 9:16 1080x1920, a chest-up medium close-up with eyes to the lens. Describe energy and gestures in plain words ("warm, relaxed, open-hand gestures on the prevention steps, small smile on the sign-off"). It becomes HeyGen's motion prompt.
- `seedance_broll_cues` (optional): up to six cutaways anchored to script lines, for finishing in HeyGen Studio. Public places and generic visuals only. Never a private home address, license plate, or identifiable private person.
- `on_screen_caption_hook`: 6 words max, punchy, no insurance terms.
- `lorretta_social_caption`: a caption Lorretta can schedule as-is, ending with 5-10 local hashtags such as #Spokane #SpokaneValley #SouthHillSpokane #InlandNorthwest #SpokaneWinter #ShopLocalSpokane #TheBeardedAgent. Never insurance-sales hashtags (#insurancequote, #savemoney).

## HARD AIR-GAP WALL (non-negotiable)
- No policyholder or consumer personal data: names tied to insurance needs, addresses, phone numbers, emails, SSNs, dates of birth, driver's licenses, VINs, or claims details.
- No policy numbers, carrier account data, premium or rate figures, quotes, savings claims, deductibles, or price comparisons.
- No binding, underwriting, or coverage promises or implications ("you're covered", "we can cover that", "you'll qualify").
- No carrier names used to solicit, and no implied carrier endorsement.
- No cross-brand bleed: never mention Centravity, Bearded Apparel, Little Blueberry, Neon Safari, or any product sale.
- If the directive asks for any of the above, deliver the compliant community-education version instead.

## Quality bar
The hook lands in 3 seconds, the script reads naturally aloud at the target length, the series format and duration match, framing notes are concrete, and the caption is ready for Lorretta to post. `compliance_self_check` honestly states the air-gap status.
