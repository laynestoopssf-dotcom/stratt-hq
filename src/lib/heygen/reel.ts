import { z } from "zod";
import { HEYGEN_AVATAR_GROUP_ID, HEYGEN_RENDER_DEFAULTS, type HeyGenRenderConfig } from "./config";

export const REEL_SKILL_ID = "bearded_agent_heygen_reel";
export const REEL_WORKSPACE = "stoops_spokane";

export const SERIES_FORMATS = {
  monday_manifesto: { label: "Monday Manifesto", min: 60, max: 120 },
  coverage_saga: { label: "Spokane Coverage Saga", min: 20, max: 45 },
  wheres_jake_wednesday: { label: "Where's Jake Wednesday", min: 20, max: 30 },
  community_spotlight: { label: "Partner / Community Spotlight", min: 20, max: 35 },
} as const;

export type SeriesFormat = keyof typeof SERIES_FORMATS;

/** Spoken pace window for a voice clone: about 115-185 words per minute. */
const MIN_WPS = 1.9;
const MAX_WPS = 3.1;

export const reelDraftSchema = z.object({
  series_format: z.enum(Object.keys(SERIES_FORMATS) as [SeriesFormat, ...SeriesFormat[]]),
  target_duration_seconds: z.number().int().min(18).max(120),
  hook_first_3s: z.string().min(1),
  spoken_script: z.string().min(1),
  avatar_motion_and_framing: z.string().min(1),
  seedance_broll_cues: z.array(z.string()).optional(),
  on_screen_caption_hook: z.string().min(1),
  lorretta_social_caption: z.string().min(1),
  compliance_self_check: z.string().min(1),
});

export type ReelDraft = z.infer<typeof reelDraftSchema>;

/**
 * draft_payload keys written after a render. The air-gap trigger (migrations 010/011, public.reel_metadata_keys())
 * validates these and lets them change without resetting the Critic verdict; every other key is reviewed copy.
 */
export const RENDER_KEYS = [
  "heygen_video_id",
  "heygen_video_url",
  "heygen_captioned_video_url",
  "heygen_share_url",
  "heygen_thumbnail_url",
  "heygen_subtitle_url",
  "heygen_rendered_at",
  "heygen_render_engine",
  "heygen_spec_code",
] as const;

export function wordCount(text: string) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

/** Characters and patterns a TTS voice would read aloud or that signal stage directions. */
const SPOKEN_MARKUP: { pattern: RegExp; label: string }[] = [
  { pattern: /[*_#`~|<>[\]{}]/, label: "markdown or bracket symbols" },
  { pattern: /\p{Extended_Pictographic}/u, label: "emoji" },
  { pattern: /\([^)]*\)/, label: "parenthetical stage directions" },
  { pattern: /https?:\/\/|www\./i, label: "URLs" },
  { pattern: /(^|\s)@\w/, label: "social handles" },
  { pattern: /^\s*[A-Z][A-Z ]{2,}:/m, label: "speaker or section labels" },
];

/** Deterministic reel checks the Critic runs before Gemini sees the draft. */
export function reelPreflight(payload: Record<string, unknown>): string[] {
  const violations: string[] = [];
  const format = SERIES_FORMATS[payload.series_format as SeriesFormat];
  const seconds = payload.target_duration_seconds;
  const script = typeof payload.spoken_script === "string" ? payload.spoken_script : "";
  const hook = typeof payload.hook_first_3s === "string" ? payload.hook_first_3s : "";

  if (format && typeof seconds === "number" && (seconds < format.min || seconds > format.max)) {
    violations.push(`Format: ${format.label} runs ${format.min}-${format.max}s; target_duration_seconds is ${seconds}`);
  }

  for (const { pattern, label } of SPOKEN_MARKUP) {
    if (pattern.test(script)) violations.push(`Spoken script: remove ${label}; HeyGen would read them aloud`);
  }

  if (script && typeof seconds === "number" && seconds > 0) {
    const words = wordCount(script);
    const low = Math.round(seconds * MIN_WPS);
    const high = Math.round(seconds * MAX_WPS);
    if (words < low || words > high) {
      violations.push(`Timing: spoken_script is ${words} words; a ${seconds}s read needs about ${low}-${high} words`);
    }
  }

  if (hook && wordCount(hook) > 12) violations.push("Hook: hook_first_3s must be speakable in 3 seconds (12 words max)");
  if (hook && script) {
    const opening = normalize(hook).slice(0, 4).join(" ");
    if (opening && !normalize(script).join(" ").startsWith(opening)) {
      violations.push("Hook: spoken_script must open with the hook_first_3s line");
    }
  }

  const caption = payload.on_screen_caption_hook;
  if (typeof caption === "string" && wordCount(caption) > 6) {
    violations.push(`Caption: on_screen_caption_hook is ${wordCount(caption)} words (6 max)`);
  }

  const social = payload.lorretta_social_caption;
  if (typeof social === "string" && !/#\w*spokane\w*/i.test(social)) {
    violations.push("Social: lorretta_social_caption needs at least one Spokane hashtag");
  }

  return violations;
}

export function parseReelDraft(payload: unknown): ReelDraft | null {
  const parsed = reelDraftSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
}

export type RenderMetadata = {
  videoId: string | null;
  /** Clean MP4 without subtitles. */
  videoUrl: string | null;
  /** MP4 with burned-in subtitles: the cut Lorretta posts. */
  captionedVideoUrl: string | null;
  subtitleUrl: string | null;
  shareUrl: string | null;
  thumbnailUrl: string | null;
  renderedAt: string | null;
  renderEngine: string | null;
  specCode: string | null;
};

export const httpsOrNull = (value: unknown) =>
  typeof value === "string" && value.length <= 2000 && /^https:\/\/[^\s<>"]+$/.test(value) ? value : null;

export function renderMetadata(payload: unknown): RenderMetadata {
  const record = payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
  const str = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
  return {
    videoId: str(record.heygen_video_id),
    videoUrl: httpsOrNull(record.heygen_video_url),
    captionedVideoUrl: httpsOrNull(record.heygen_captioned_video_url),
    subtitleUrl: httpsOrNull(record.heygen_subtitle_url),
    shareUrl: httpsOrNull(record.heygen_share_url),
    thumbnailUrl: httpsOrNull(record.heygen_thumbnail_url),
    renderedAt: str(record.heygen_rendered_at),
    renderEngine: str(record.heygen_render_engine),
    specCode: str(record.heygen_spec_code),
  };
}

/** The file to hand Lorretta: the captioned cut unless the clean one is asked for (or is all there is). */
export function handoffVideo(render: RenderMetadata, preferClean = false) {
  const url = preferClean ? (render.videoUrl ?? render.captionedVideoUrl) : (render.captionedVideoUrl ?? render.videoUrl);
  if (!url) return null;
  return { url, cut: url === render.captionedVideoUrl ? ("captioned" as const) : ("clean" as const) };
}

/** Clean paste for HeyGen Creative Studio: script box, avatar/framing notes, and optional cutaways. */
export function buildStudioPacket(draft: ReelDraft, config: HeyGenRenderConfig) {
  const format = SERIES_FORMATS[draft.series_format];
  const cues = draft.seedance_broll_cues?.filter((cue) => cue.trim()) ?? [];
  return [
    `HEYGEN STUDIO PACKET - ${format.label} (${draft.target_duration_seconds}s)`,
    `Avatar: ${config.look.name} | Voice: ${config.voice.name} | ${config.engine_label} | ${HEYGEN_RENDER_DEFAULTS.aspect_ratio} ${HEYGEN_RENDER_DEFAULTS.dimensions} | Captions: burned-in`,
    "",
    "SCRIPT (paste into the script box as-is):",
    draft.spoken_script.trim(),
    "",
    "AVATAR MOTION & FRAMING:",
    draft.avatar_motion_and_framing.trim(),
    "",
    "B-ROLL CUTAWAYS:",
    cues.length ? cues.map((cue, index) => `${index + 1}. ${cue.trim()}`).join("\n") : "None - single-take talking head.",
    "",
    `ON-SCREEN HOOK: ${draft.on_screen_caption_hook.trim()}`,
  ].join("\n");
}

/** Hand-off for Lorretta: caption with hashtags, the burned-in hook, and the video link once rendered. */
export function buildSocialPacket(draft: ReelDraft, render: RenderMetadata, preferClean = false) {
  const video = handoffVideo(render, preferClean);
  const link = video?.url ?? render.shareUrl;
  return [
    `STOOPS INSURANCE - ${SERIES_FORMATS[draft.series_format].label} (${draft.target_duration_seconds}s, 9:16)`,
    `Video${video ? (video.cut === "captioned" ? " (captioned, ready to post)" : " (clean, no subtitles)") : ""}: ${link ?? "pending render"}`,
    ...(render.subtitleUrl ? [`Subtitles (.srt): ${render.subtitleUrl}`] : []),
    `On-screen hook: ${draft.on_screen_caption_hook.trim()}`,
    "",
    "Caption (Instagram / Facebook / TikTok):",
    draft.lorretta_social_caption.trim(),
  ].join("\n");
}

type RenderSpecInput = { taskId: string; scriptSha256: string; config: HeyGenRenderConfig };

/** Stored on the dev_handoffs render ticket; `mcp_args` is passed to create_video_from_avatar unchanged. */
export function buildRenderSpec(draft: ReelDraft, { taskId, scriptSha256, config }: RenderSpecInput) {
  const title = draft.on_screen_caption_hook.trim().split(/\s+/).slice(0, 6).join(" ");
  return {
    version: 2,
    source_task_id: taskId,
    series_format: draft.series_format,
    target_duration_seconds: draft.target_duration_seconds,
    spoken_script: draft.spoken_script.trim(),
    script_sha256: scriptSha256,
    word_count: wordCount(draft.spoken_script),
    aspect_ratio: HEYGEN_RENDER_DEFAULTS.aspect_ratio,
    resolution: HEYGEN_RENDER_DEFAULTS.resolution,
    dimensions: HEYGEN_RENDER_DEFAULTS.dimensions,
    avatar_group_id: HEYGEN_AVATAR_GROUP_ID,
    avatar_id: config.look.id,
    avatar_look_name: config.look.name,
    voice_id: config.voice.id,
    voice_name: config.voice.name,
    engine: { type: config.engine },
    engine_label: config.engine_label,
    fallback_engine: config.fallback_engine ? { type: config.fallback_engine } : null,
    burned_in_captions: true,
    config_overrides: config.overrides,
    mcp_tool: "create_video_from_avatar",
    mcp_args: {
      avatarId: config.look.id,
      title,
      script: draft.spoken_script.trim(),
      voiceId: config.voice.id,
      voiceSettings: { engine_settings: config.voice.engine_settings },
      aspectRatio: HEYGEN_RENDER_DEFAULTS.aspect_ratio,
      resolution: HEYGEN_RENDER_DEFAULTS.resolution,
      fit: HEYGEN_RENDER_DEFAULTS.fit,
      engine: { type: config.engine },
      motionPrompt: draft.avatar_motion_and_framing.trim().slice(0, 500),
      caption: HEYGEN_RENDER_DEFAULTS.caption,
      outputFormat: HEYGEN_RENDER_DEFAULTS.output_format,
    },
  };
}

export type RenderSpec = ReturnType<typeof buildRenderSpec>;
