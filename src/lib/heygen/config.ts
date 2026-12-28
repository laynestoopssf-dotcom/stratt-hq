/**
 * Non-secret HeyGen render defaults for the Stoops Insurance "Bearded Agent" reels.
 * Renders run in Cursor through the HeyGen OAuth MCP on Layne's Pro plan credits; there is no
 * HEYGEN_API_KEY anywhere in STRATT. Keep AVATAR-BEARDED-AGENT.md and docs/HEYGEN_AVATAR_CONFIG.md in sync.
 *
 * Swapping the presenter is one line: set HEYGEN_DEFAULT_AVATAR_ID (and optionally HEYGEN_DEFAULT_VOICE_ID /
 * HEYGEN_DEFAULT_ENGINE) in .env.local or Vercel, or change HEYGEN_DEFAULT_LOOK below. The server resolves the
 * overrides with resolveRenderConfig(process.env); the browser reads the result from GET /api/stratt/heygen-render.
 */

export type HeyGenLook = {
  id: string;
  name: string;
  type: "digital_twin" | "photo_avatar";
  orientation: "portrait" | "landscape";
};

export type HeyGenVoice = {
  id: string;
  name: string;
  /** From get_video_voice_capabilities (language "en"): HeyGen Voice is listed, so it is the engine to send. */
  engine_settings: { engine_type: "heygen_voice"; model: "heygen-voice-1" };
};

export const HEYGEN_AVATAR_GROUP_ID = "9a8c865030734b909f917f811d824896";

export const HEYGEN_DEFAULT_LOOK: HeyGenLook = {
  id: "7084844ecc1648c6a1243a1d5702c8b9",
  name: "Bearded Agent -- 1",
  type: "digital_twin",
  orientation: "portrait",
};

export const HEYGEN_ALTERNATE_LOOKS: HeyGenLook[] = [
  { id: "f0f13efbb8a04d299ec608d091d4d80e", name: "Bearded Agent -- 3", type: "digital_twin", orientation: "portrait" },
  { id: "9a8c865030734b909f917f811d824896", name: "Bearded Agent", type: "photo_avatar", orientation: "portrait" },
  { id: "972026c8e75b4024b68a74ef7868c2a7", name: "Bearded professional in navy sweater", type: "photo_avatar", orientation: "portrait" },
  { id: "3220a7cf170741e7acfc82c1a2b81f86", name: "Bearded professional in navy sweater (alt)", type: "photo_avatar", orientation: "portrait" },
  { id: "dce1b07fa27d4ac792943c52db935ba3", name: "Bearded man on a forest trail", type: "photo_avatar", orientation: "portrait" },
  { id: "2188a01eaa344b7fadaa52fe0e17a82c", name: "Fleece-clad man with beard", type: "photo_avatar", orientation: "portrait" },
  { id: "0d3c0f6e2df741c1bce0a08b478d4f5d", name: "Photo Avatar", type: "photo_avatar", orientation: "portrait" },
  { id: "2954b736f5364bf59d118b615beb3bf2", name: "Photo Avatar (landscape)", type: "photo_avatar", orientation: "landscape" },
];

export const HEYGEN_VOICE: HeyGenVoice = {
  id: "acbc39daa790436486d257aae53a1a58",
  name: "Bearded Agent",
  engine_settings: { engine_type: "heygen_voice", model: "heygen-voice-1" },
};

export const HEYGEN_ENGINES = ["heygen-avatar-6", "heygen-avatar-6-turbo", "avatar_iii"] as const;
export type HeyGenEngine = (typeof HEYGEN_ENGINES)[number];

export const ENGINE_LABELS: Record<HeyGenEngine, string> = {
  "heygen-avatar-6": "Avatar 6",
  "heygen-avatar-6-turbo": "Avatar 6 Turbo",
  avatar_iii: "Avatar III",
};

/** The one retry Q makes when HeyGen rejects the configured engine for a look. */
export const ENGINE_FALLBACK: Record<HeyGenEngine, HeyGenEngine | null> = {
  "heygen-avatar-6": "heygen-avatar-6-turbo",
  "heygen-avatar-6-turbo": "avatar_iii",
  avatar_iii: null,
};

export const HEYGEN_DEFAULT_ENGINE: HeyGenEngine = "heygen-avatar-6";

export const HEYGEN_RENDER_DEFAULTS = {
  aspect_ratio: "9:16",
  resolution: "1080p",
  dimensions: "1080x1920",
  fit: "cover",
  /** HeyGen v3 object form: an .srt sidecar plus burned-in subtitles. The legacy `caption: true` is rejected. */
  caption: { file_format: "srt", style: "default" },
  output_format: "mp4",
} as const;

export const HEYGEN_ENV_KEYS = ["HEYGEN_DEFAULT_AVATAR_ID", "HEYGEN_DEFAULT_VOICE_ID", "HEYGEN_DEFAULT_ENGINE"] as const;

export type HeyGenRenderConfig = {
  look: HeyGenLook;
  voice: HeyGenVoice;
  engine: HeyGenEngine;
  engine_label: string;
  fallback_engine: HeyGenEngine | null;
  /** Env keys that changed a code default. */
  overrides: (typeof HEYGEN_ENV_KEYS)[number][];
  /** Env values that were ignored because they are malformed. */
  errors: string[];
};

const HEYGEN_ID = /^[A-Za-z0-9_-]{8,64}$/;
const KNOWN_LOOKS = [HEYGEN_DEFAULT_LOOK, ...HEYGEN_ALTERNATE_LOOKS];

/** Code defaults with any HEYGEN_DEFAULT_* overrides applied. Pure: pass process.env on the server. */
export function resolveRenderConfig(env: Partial<Record<string, string | undefined>> = {}): HeyGenRenderConfig {
  const overrides: HeyGenRenderConfig["overrides"] = [];
  const errors: string[] = [];
  const read = (key: (typeof HEYGEN_ENV_KEYS)[number]) => env[key]?.trim() || undefined;

  let look = HEYGEN_DEFAULT_LOOK;
  const avatarId = read("HEYGEN_DEFAULT_AVATAR_ID");
  if (avatarId && !HEYGEN_ID.test(avatarId)) errors.push("HEYGEN_DEFAULT_AVATAR_ID is not a HeyGen look id");
  else if (avatarId && avatarId !== look.id) {
    look = KNOWN_LOOKS.find((known) => known.id === avatarId) ?? {
      id: avatarId,
      name: `Custom look ${avatarId.slice(0, 8)}`,
      type: "digital_twin",
      orientation: "portrait",
    };
    overrides.push("HEYGEN_DEFAULT_AVATAR_ID");
  }

  let voice = HEYGEN_VOICE;
  const voiceId = read("HEYGEN_DEFAULT_VOICE_ID");
  if (voiceId && !HEYGEN_ID.test(voiceId)) errors.push("HEYGEN_DEFAULT_VOICE_ID is not a HeyGen voice id");
  else if (voiceId && voiceId !== voice.id) {
    voice = { ...HEYGEN_VOICE, id: voiceId, name: `Custom voice ${voiceId.slice(0, 8)}` };
    overrides.push("HEYGEN_DEFAULT_VOICE_ID");
  }

  let engine = HEYGEN_DEFAULT_ENGINE;
  const engineValue = read("HEYGEN_DEFAULT_ENGINE");
  if (engineValue && !(HEYGEN_ENGINES as readonly string[]).includes(engineValue)) {
    errors.push(`HEYGEN_DEFAULT_ENGINE must be one of ${HEYGEN_ENGINES.join(", ")}`);
  } else if (engineValue && engineValue !== engine) {
    engine = engineValue as HeyGenEngine;
    overrides.push("HEYGEN_DEFAULT_ENGINE");
  }

  return { look, voice, engine, engine_label: ENGINE_LABELS[engine], fallback_engine: ENGINE_FALLBACK[engine], overrides, errors };
}

/** What the browser shows before GET /api/stratt/heygen-render answers. */
export const DEFAULT_RENDER_CONFIG = resolveRenderConfig();
