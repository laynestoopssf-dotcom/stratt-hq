# HeyGen Avatar Config: The Bearded Agent (Stoops Insurance)

Non-secret reference for rendering `bearded_agent_heygen_reel` missions. Renders run in Cursor through the HeyGen remote MCP (`https://mcp.heygen.com/mcp/v1/`, OAuth), billed to Layne's HeyGen **Pro** plan credits. There is no `HEYGEN_API_KEY` in STRATT, Vercel, or `.env.local`. Setting one would switch the HeyGen skills from MCP credits to pay-as-you-go API billing.

The code mirror is `src/lib/heygen/config.ts`, which `/api/stratt/heygen-render` reads when it writes a render ticket. `AVATAR-BEARDED-AGENT.md` (repo root) carries the same ids.

## Swapping the presenter (hot-swap)
Set any of these non-secret env vars in `.env.local` or Vercel and redeploy; no code change is needed:

| Env var | Effect |
| --- | --- |
| `HEYGEN_DEFAULT_AVATAR_ID` | Look id used for new render tickets and shown in the Studio packet. A known look keeps its name; an unknown one shows as "Custom look <first 8>". |
| `HEYGEN_DEFAULT_VOICE_ID` | Voice id, sent with `heygen_voice` / `heygen-voice-1`. |
| `HEYGEN_DEFAULT_ENGINE` | `heygen-avatar-6` (default), `heygen-avatar-6-turbo`, or `avatar_iii`. The render command retries once on the next engine down (Avatar 6 -> Turbo -> Avatar III). |

- Malformed values are ignored and reported: the reel panel shows the error, and queuing returns 503 `heygen_config_invalid` until it is fixed.
- Render tickets fingerprint their full `mcp_args`, so after a swap a still-queued ticket is refreshed with the new avatar on the next "Queue HeyGen Render". A ticket that already rendered reports `stale` instead.
- For a permanent change, edit `HEYGEN_DEFAULT_LOOK` / `HEYGEN_VOICE` in `config.ts` and update `AVATAR-BEARDED-AGENT.md` and this file.

## Discovery (Step 0, read-only, no credits spent)
Discovered on 2026-12-28 with `get_current_user`, `list_avatar_groups`, `list_avatar_looks`, `get_avatar_look`, `list_voices`, `get_voice`, and `get_video_voice_capabilities`:
- **Account:** laynestoopssf@gmail.com, plan `pro`, 2,000 premium credits (reset 2027-01-24).
- **Avatar group:** "Bearded Agent", `9a8c865030734b909f917f811d824896`. It has 9 looks, all `completed`.
- **Supported engines:** `get_avatar_look` does not return a `supported_engines` field for these looks. The engines come from the `create_video_from_avatar` schema:
  - `heygen-avatar-6`: Avatar 6 Pro, higher quality, more credits.
  - `heygen-avatar-6-turbo`: Avatar 6 Turbo. The MCP uses it when no engine is sent.
  - `avatar_iii`: legacy. It is the only engine that renders 4K, and it ignores motion prompts.

  The schema does not list Avatar IV. STRATT always sends the engine explicitly, so no render depends on a server-side default.

## Default (used by Queue HeyGen Render)
| Setting | Value |
| --- | --- |
| Look (`avatar_id`) | `7084844ecc1648c6a1243a1d5702c8b9`, **Bearded Agent -- 1** (digital twin trained on Layne's footage, portrait 720x1280 source) |
| Voice (`voice_id`) | `acbc39daa790436486d257aae53a1a58`, **Bearded Agent** (instant clone, English, ACTIVE, the avatar's default voice) |
| Voice engine | `voice_settings.engine_settings = { "engine_type": "heygen_voice", "model": "heygen-voice-1" }` (HeyGen Voice is listed for `en`) |
| Avatar engine | `engine = { "type": "heygen-avatar-6" }` (**Avatar 6**). If HeyGen rejects it for this look, the render command retries once with `heygen-avatar-6-turbo` and says so. |
| Output | `aspectRatio: "9:16"`, `resolution: "1080p"` (1080x1920), `fit: "cover"`, `mp4` |
| Captions | `caption: { "file_format": "srt", "style": "default" }`: burned-in subtitles plus the `.srt` sidecar. The legacy boolean `caption: true` is rejected by `/v3/videos` and is never sent. Write-back keys: `heygen_video_url` (clean), `heygen_captioned_video_url` (burned-in), `heygen_subtitle_url` (`.srt`). |
| Motion | `motionPrompt` = the mission's `avatar_motion_and_framing` (Avatar 6 follows it) |

## Alternate looks
| Look | `avatar_id` | Type | Orientation |
| --- | --- | --- | --- |
| Bearded Agent -- 3 | `f0f13efbb8a04d299ec608d091d4d80e` | digital twin (default voice: "Bearded Agent -- 3") | portrait |
| Bearded Agent | `9a8c865030734b909f917f811d824896` | photo | portrait |
| Bearded professional in navy sweater | `972026c8e75b4024b68a74ef7868c2a7` | photo | portrait |
| Bearded professional in navy sweater | `3220a7cf170741e7acfc82c1a2b81f86` | photo | portrait |
| Bearded man on a forest trail | `dce1b07fa27d4ac792943c52db935ba3` | photo | portrait |
| Fleece-clad man with beard | `2188a01eaa344b7fadaa52fe0e17a82c` | photo | portrait |
| Photo Avatar | `0d3c0f6e2df741c1bce0a08b478d4f5d` | photo | portrait |
| Photo Avatar | `2954b736f5364bf59d118b615beb3bf2` | photo | **landscape** (the only 16:9 option) |

Alternate voice: **Bearded Agent -- 3**, `b903f479be034ec7bcbcbde26ed55f85` (instant clone, English, ACTIVE).

HeyGen says look ids can change, so re-check them from the group id (`list_avatar_looks` with `groupId`) if a render reports an unknown avatar.
