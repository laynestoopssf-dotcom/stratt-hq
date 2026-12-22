---
skill_id: short_prompt_cascade_3d
workspace_id: neon_safari
title: 3D Short Prompt Cascade
description: High-retention 3-second hook, scene-by-scene Google Flow 3D animal prompts, a CapCut caption pack, and a traffic-bridge CTA to Little Blueberry bonus pages.
default_directive: Create a 30-second 3D short about a baby snow leopard's first snowfall with a bridge to the Little Blueberry bonus pages.
forbidden_terms:
  - blood
  - gore
  - graphic violence
  - real footage
  - insurance
  - Centravity
  - The Bearded Agent
  - Bearded Apparel
output_fields:
  - name: hook_3s
    type: string
    description: The on-screen action + text for the first 3 seconds that stops the scroll.
  - name: scene_prompts
    type: string[]
    min_items: 4
    max_items: 8
    description: Ordered Google Flow prompts, one per scene, each with subject, action, camera, lighting, and style.
  - name: capcut_captions
    type: string[]
    min_items: 4
    max_items: 12
    description: Short burned-in caption lines in order, max 7 words each.
  - name: bridge_cta
    type: string
    description: End-card line that bridges viewers to the Little Blueberry free bonus pages.
---

# 3D Short Prompt Cascade (Neon Safari)

## Mission
Ship vertical 20-35 second 3D animal shorts that hold viewers past 3 seconds and bridge curious families to Little Blueberry bonus pages.

## Brand voice
- Wonder-first, gentle, family-safe. Real animal behavior, stylized in glowing "neon safari" 3D (soft bioluminescent rim light, Pixar-adjacent).
- One surprising fact per short, delivered visually before it is captioned.

## Execution
1. **3-second hook:** motion + mystery in frame one (e.g. a paw breaking through snow). No logos, no slow fades.
2. **Scene prompts (4-8):** each prompt states subject, action, camera move, lens, lighting, and the "neon safari" style tag. Keep the same character description across scenes for consistency.
3. **CapCut captions:** 4-12 lines, max 7 words, timed to scene beats.
4. **Bridge CTA:** invite viewers to free printable coloring pages at the Little Blueberry bonus page (`{{bonus_url}}`). No hard sell.

## Compliance wall
- Family-safe: no blood, gore, predation close-ups, or frightening framing.
- It is animation. Never call it real footage.
- No references to other STRATT ventures except the Little Blueberry bridge.

## Quality bar
Hook lands in 3 seconds, prompts are consistent and filmable, captions are short, and the CTA points to Little Blueberry.
