# Avatar: Bearded Agent

## Appearance
- Gender: man
- Features: full beard
- Style: approachable professional; looks include a navy sweater, a fleece, and an outdoor forest-trail setting
- Reference: digital twin trained from Layne's own footage ("Bearded Agent -- 1")

## Voice
- Tone: Layne's own voice (instant clone)
- Accent: native English
- Energy: natural, conversational
- Think: Layne talking straight to camera

## HeyGen
- Group ID: 9a8c865030734b909f917f811d824896
- Voice ID: acbc39daa790436486d257aae53a1a58
- Voice Name: Bearded Agent
- Voice Designed: false
- Voice Seed: n/a (instant clone)
- Default Look: Bearded Agent -- 1 (digital_twin)
- Looks: portrait=7084844ecc1648c6a1243a1d5702c8b9, landscape=2954b736f5364bf59d118b615beb3bf2
- Engine: heygen-avatar-6 (Avatar 6), one retry on heygen-avatar-6-turbo
- Captions: burned-in + .srt sidecar (`caption: { file_format: "srt", style: "default" }`)
- Last Synced: 2026-12-28T21:30:00Z

## STRATT HQ sync
- Code mirror: `src/lib/heygen/config.ts` (`HEYGEN_DEFAULT_LOOK`, `HEYGEN_VOICE`, `HEYGEN_DEFAULT_ENGINE`)
- One-line swap without a code change: `HEYGEN_DEFAULT_AVATAR_ID`, `HEYGEN_DEFAULT_VOICE_ID`, `HEYGEN_DEFAULT_ENGINE` in `.env.local` / Vercel
- No `HEYGEN_API_KEY`: renders use the HeyGen OAuth MCP on the Pro plan

⚠️ look_ids are ephemeral — always resolve fresh from group_id at runtime via `heygen avatar looks list --group-id <id>` (or MCP `list_avatar_looks`). Never hardcode look_id as the primary avatar reference.
