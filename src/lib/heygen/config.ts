/**
 * Non-secret HeyGen render defaults for the Stoops Insurance "Bearded Agent" reels.
 * Renders run in Cursor through the HeyGen OAuth MCP on Layne's Pro plan credits; there is no
 * HEYGEN_API_KEY anywhere in STRATT. Keep docs/HEYGEN_AVATAR_CONFIG.md in sync when swapping looks.
 */

export type HeyGenLook = {
  id: string;
  name: string;
  type: "digital_twin" | "photo_avatar";
  orientation: "portrait" | "landscape";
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

export const HEYGEN_VOICE = {
  id: "acbc39daa790436486d257aae53a1a58",
  name: "Bearded Agent",
  /** From get_video_voice_capabilities (language "en"): HeyGen Voice is listed, so it is the engine to send. */
  engine_settings: { engine_type: "heygen_voice", model: "heygen-voice-1" },
} as const;

export const HEYGEN_RENDER_DEFAULTS = {
  /** Sent explicitly so a render never falls back to a server-side default engine. */
  engine: { type: "heygen-avatar-6" },
  engine_label: "Avatar 6",
  aspect_ratio: "9:16",
  resolution: "1080p",
  dimensions: "1080x1920",
  fit: "cover",
  caption: { file_format: "srt" },
  output_format: "mp4",
} as const;
