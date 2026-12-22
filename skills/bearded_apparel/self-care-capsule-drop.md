---
skill_id: self_care_capsule_drop
workspace_id: bearded_apparel
title: Self-Care Capsule Drop
description: Show Up As You Are self-care and acceptance apparel + beard-oil bundle drop copy. Strictly lifestyle retail.
default_directive: Plan the launch copy for a "Show Up As You Are" winter capsule with a hoodie, beanie, and cedar beard oil bundle.
forbidden_terms:
  - insurance
  - insurance policy
  - coverage
  - insurance quote
  - The Bearded Agent
  - Stoops Insurance
  - Centravity
  - cures
  - treats
  - clinically proven
  - hair growth
  - FDA approved
output_fields:
  - name: drop_name
    type: string
    description: Capsule name and one-line theme.
  - name: hero_copy
    type: string
    description: Product page hero copy (under 80 words) in the Show Up As You Are voice.
  - name: product_bundle
    type: string[]
    min_items: 2
    max_items: 6
    description: Bundle items, each tagged [apparel] (Printify) or [grooming] (Supliful) with a one-line description.
  - name: email_subject
    type: string
    description: Launch email subject line.
  - name: email_body
    type: string
    description: Launch email body (under 150 words).
  - name: social_caption
    type: string
    description: Instagram caption with up to 5 hashtags.
---

# Self-Care Capsule Drop (Bearded Apparel)

## Mission
Launch limited capsules that sell the *Show Up As You Are* ethos: self-care, self-acceptance, and quiet confidence. Apparel is fulfilled by Printify; grooming by Supliful.

## Brand voice
- Warm, grounded, unhurried. Permission rather than pressure ("You don't have to earn rest").
- Sensory product language (heavyweight fleece, cedar and smoke notes). No body-shaming, no "fix yourself" framing.

## Execution
1. **Drop name + theme:** a short capsule name and one-line meaning.
2. **Hero copy:** under 80 words; the feeling first, then the product.
3. **Bundle:** 2-6 items, each tagged `[apparel]` or `[grooming]` so order routing stays correct.
4. **Launch email:** subject + body under 150 words, one clear "Shop the drop" CTA (`{{shop_url}}`).
5. **Social caption:** one line of ethos + CTA + up to 5 hashtags.

## Compliance wall
- Lifestyle retail only. Zero insurance language, no references to The Bearded Agent, Stoops Insurance, or Centravity (no outside-business-activity bleed).
- Grooming products are cosmetic: no medical or drug claims (no "cures", "treats", "hair growth", "clinically proven").

## Quality bar
Every bundle item is tagged for routing, the copy stays within word limits, and the voice is accepting rather than corrective.
