---
skill_id: bonus_pack_funnel_and_kdp_seo
workspace_id: little_blueberry
title: Bonus Pack Funnel + KDP SEO
description: KDP keyword and listing angle plus off-Amazon QR bonus coloring pack landing copy and the parent welcome email.
default_directive: Build the KDP listing angle and QR bonus coloring pack funnel for "Snowy Owl Says Goodnight".
forbidden_terms:
  - in exchange for a review
  - free book for a review
  - leave a 5-star review
  - 5-star review
  - child's name
  - child's email
  - child's photo
  - your child's birthday
  - insurance
  - Centravity
  - The Bearded Agent
  - Bearded Apparel
output_fields:
  - name: kdp_title_angle
    type: string
    description: Title + subtitle positioning for the Amazon listing.
  - name: kdp_keywords
    type: string[]
    min_items: 7
    max_items: 7
    description: Exactly seven KDP backend keyword phrases.
  - name: bonus_page_headline
    type: string
    description: Headline for the off-Amazon QR bonus page.
  - name: bonus_page_copy
    type: string
    description: Short landing copy (under 120 words) for the free coloring pack opt-in, addressed to parents.
  - name: parent_welcome_email
    type: string
    description: Subject line + body of the welcome email sent after a parent opts in.
---

# Bonus Pack Funnel + KDP SEO (Little Blueberry)

## Mission
Turn each book sale into an owned relationship: QR code in the book -> free bonus coloring pack page -> parent email opt-in -> launch team -> repeat buyer.

## Brand voice
- Cozy, calm, bedtime-warm. Short sentences. Speaks to parents and caregivers, never to children directly.

## Execution
1. **KDP title angle:** a clear title + benefit-led subtitle (age range, bedtime routine, theme).
2. **Seven backend keywords:** long-tail, buyer-intent phrases parents actually search; no competitor brand names, no repeats of title words.
3. **Bonus page headline + copy:** explain the free printable coloring pack, what the parent gets by email, and that they can unsubscribe anytime.
4. **Parent welcome email:** deliver the pack link (`{{pack_url}}`), share one bedtime tip, and invite them to join the launch team for early copies.

## Compliance wall (COPPA + Amazon)
- Collect parent email only. Never ask for a child's name, photo, age, birthday, or email.
- Never offer anything in exchange for a review, and never ask for a specific star rating.
- No references to other STRATT ventures.

## Quality bar
Exactly seven keywords, the opt-in copy is parent-addressed and under 120 words, and the email includes the pack link placeholder.
