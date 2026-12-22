---
skill_id: kdp_book_production_pack
workspace_id: little_blueberry
title: KDP Book Production Pack
description: End-to-end KDP prep for a new Little Blueberry coloring or activity book - title, trim spec, cover brief, illustration prompt batch, 7 backend keywords, Amazon HTML description, BISAC categories, QR bonus hook, and the AI-disclosure checklist.
default_directive: Build the full KDP production pack for a new bedtime animals coloring book for ages 3-6.
forbidden_terms:
  - in exchange for a review
  - free book for a review
  - leave a 5-star review
  - 5-star review
  - best seller
  - bestseller
  - child's name
  - child's email
  - child's photo
  - your child's birthday
  - insurance
  - Centravity
  - The Bearded Agent
  - Bearded Apparel
output_fields:
  - name: book_title_and_subtitle
    type: string
    description: Title and benefit-led subtitle including the age range, as it should appear on KDP.
    max_chars: 200
  - name: target_age_and_trim_spec
    type: string
    description: Age range plus the interior spec. Default to 8.5 x 11 in, single-sided pages, 96 pages (48 illustrations), white paper, no bleed, unless the directive says otherwise.
  - name: cover_wrap_art_brief
    type: string
    description: Front cover, back cover, and spine brief for the illustrator or image model, including palette, focal character, title lettering placement, and the QR bonus badge on the back.
  - name: illustration_prompt_batch
    type: string[]
    min_items: 8
    max_items: 25
    description: First item "THEME | style rules" (thick clean outlines, no shading, white space, no text). Then starter plates "PLATE NN | subject | composition note", ready for batch rendering and later expansion to the full 48-plate manifest.
    max_chars: 240
  - name: kdp_7_backend_keywords
    type: string[]
    min_items: 7
    max_items: 7
    description: Exactly seven KDP backend keyword phrases, high buyer intent, no title words repeated, no competitor or trademarked names.
    max_chars: 50
  - name: amazon_html_description
    type: string
    description: Amazon product description using only KDP-allowed HTML (p, b, i, u, br, ul, ol, li, h4, h5, h6). Parent-addressed, no review requests.
    max_chars: 4000
  - name: bisac_categories
    type: string[]
    min_items: 2
    max_items: 3
    description: BISAC codes with their full labels, e.g. "JUV002190 JUVENILE FICTION / Animals / Birds".
  - name: qr_bonus_page_hook
    type: string
    description: The one-line promise printed beside the in-book QR code for the off-Amazon free bonus pack (parent email opt-in).
    max_chars: 160
  - name: kdp_ai_disclosure_checklist
    type: string[]
    min_items: 3
    max_items: 8
    description: Pre-upload checklist covering KDP's AI-generated content disclosure, Layne's artwork approval gate, trademark screening, and the final manual upload on kdp.amazon.com.
---

# KDP Book Production Pack (Little Blueberry)

## Mission
Little Blueberry runs at maximum automation. The Supervisor produces everything a book needs before upload so Layne's role shrinks to two human gates: **approve the artwork** and **perform the final upload on kdp.amazon.com**. The illustration batch is structured so the Phase 2D interior PDF compiler can consume it directly.

## Execution
1. **Concept and title:** one clear theme kids love (animals, bedtime, seasons, vehicles), a calm benefit-led subtitle, and the age range. Check that the title does not lean on a trademarked character.
2. **Trim spec:** default 8.5 x 11 in, single-sided (blank backs so markers don't bleed), 96 pages = 48 illustrations, white paper, no bleed.
3. **Cover wrap brief:** a focal character, two-color palette accents, title lettering space, the back-cover QR bonus badge, and spine text left to KDP.
4. **Illustration batch:** a THEME line with style rules, then starter plates with a single clear subject each, varied compositions, and nothing that needs text inside the art.
5. **Seven backend keywords:** at most 50 characters each, long-tail parent search phrases, no repeats of title words, no brand or character names.
6. **HTML description:** short paragraphs and a bulleted "what's inside" list, KDP-allowed tags only.
7. **BISAC:** two or three accurate juvenile categories.
8. **QR bonus hook:** a free printable pack delivered to a parent's email, unsubscribe anytime.
9. **AI disclosure checklist:** KDP asks whether content is AI-generated. Plates and covers made with image models must be disclosed.

## Compliance wall (COPPA + Amazon)
- Collect parent email only; never a child's name, photo, age, birthday, or email.
- Never offer anything in exchange for a review or ask for a star rating; never claim bestseller status.
- No references to other STRATT ventures.

## Quality bar
Exactly seven keywords within 50 characters each, every required field filled, an illustration batch a renderer can run without edits, and a checklist that ends with Layne's manual upload.
