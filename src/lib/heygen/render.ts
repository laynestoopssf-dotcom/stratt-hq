import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StrattError } from "@/lib/api/errors";
import { nextSpecCode } from "@/lib/stratt/qspec";
import type { Database, Json, Tables } from "@/types/database";
import { resolveRenderConfig } from "./config";
import {
  REEL_SKILL_ID,
  REEL_WORKSPACE,
  SERIES_FORMATS,
  buildRenderSpec,
  parseReelDraft,
  reelPreflight,
  type RenderSpec,
} from "./reel";

/** Effective avatar, voice, and engine: code defaults plus HEYGEN_DEFAULT_* env overrides (never secrets). */
export const serverRenderConfig = () => resolveRenderConfig(process.env);

type Admin = SupabaseClient<Database>;
type Handoff = Tables<"dev_handoffs">;

const UNIQUE_VIOLATION = "23505";
const RENDERABLE_STATUSES = new Set(["awaiting_layne", "approved"]);

export type QueueRenderResult = {
  handoff: Handoff;
  created: boolean;
  /** A queued ticket was rewritten with the current approved script or avatar config. */
  refreshed: boolean;
  /** The ticket already left the queue with an older script or avatar config. */
  stale: boolean;
};

/** Fingerprint of everything HeyGen receives, so a script edit or an avatar/voice/engine swap refreshes the ticket. */
const argsSha = (spec: RenderSpec) => createHash("sha256").update(JSON.stringify(spec.mcp_args)).digest("hex");

const specFingerprint = (spec: Json | null) =>
  spec && typeof spec === "object" && !Array.isArray(spec) && typeof spec.mcp_args_sha256 === "string" ? spec.mcp_args_sha256 : null;

function ticketFields(spec: RenderSpec & { mcp_args_sha256: string }) {
  const format = SERIES_FORMATS[spec.series_format];
  const fallback = spec.fallback_engine ? `, one retry on ${spec.fallback_engine.type}` : "";
  return {
    brief: [
      `HeyGen render: ${format.label}, ${spec.target_duration_seconds}s, ${spec.word_count} words, burned-in captions.`,
      `Render the Critic-passed spoken_script from render_spec verbatim with create_video_from_avatar (HeyGen OAuth MCP, Pro plan credits; never a HEYGEN_API_KEY):`,
      `${spec.avatar_look_name} (${spec.avatar_id}), voice ${spec.voice_name} (${spec.voice_id}), ${spec.engine.type}${fallback}, ${spec.aspect_ratio} ${spec.resolution}.`,
      `Write heygen_* metadata (clean, captioned, and .srt links) back to task_queue.draft_payload of the source mission. Stoops Insurance air-gap: the script is public community content; never add personal or policy data.`,
    ].join("\n"),
    target_files: ["docs/HEYGEN_AVATAR_CONFIG.md"],
    acceptance_criteria: [
      `create_video_from_avatar is called with render_spec.mcp_args unchanged (script verbatim, ${spec.avatar_look_name}, ${spec.engine.type}, 9:16, 1080p, caption {file_format: srt, style: default})`,
      "get_video reports the video completed",
      "The source task's draft_payload gains heygen_video_id, an https heygen_video_url, and heygen_captioned_video_url / heygen_subtitle_url when HeyGen returns them, while critic_passed stays true",
      "This ticket is merged with pr_url set to the captioned video URL (or the clean one when no captioned cut exists)",
    ],
    render_spec: spec as unknown as Json,
  };
}

/** Creates the HeyGen render ticket for a Critic-passed reel, or returns the one that already exists. */
export async function queueRenderTicket(admin: Admin, taskId: string): Promise<QueueRenderResult> {
  const { data: task, error: taskError } = await admin.from("task_queue").select("*").eq("id", taskId).maybeSingle();
  if (taskError) throw new StrattError("task_lookup_failed", taskError.message, 500);
  if (!task) throw new StrattError("task_not_found", "Mission not found.", 404);
  if (task.workspace_id !== REEL_WORKSPACE || task.skill_name !== REEL_SKILL_ID) {
    throw new StrattError("not_a_reel", "Only Stoops Insurance Bearded Agent reel missions can be rendered.", 422);
  }
  if (!task.critic_passed) throw new StrattError("critic_required", "The QC Critic must pass this reel before it renders.", 409);
  if (!RENDERABLE_STATUSES.has(task.status)) {
    throw new StrattError("task_not_ready", `A ${task.status} mission cannot be rendered.`, 409);
  }

  const draft = parseReelDraft(task.draft_payload);
  if (!draft) throw new StrattError("invalid_reel_draft", "The draft is missing reel fields.", 422);
  const preflight = reelPreflight(task.draft_payload as Record<string, unknown>);
  if (preflight.length) throw new StrattError("invalid_reel_draft", preflight[0], 422);

  const config = serverRenderConfig();
  if (config.errors.length) throw new StrattError("heygen_config_invalid", config.errors.join("; "), 503);

  const scriptSha256 = createHash("sha256").update(draft.spoken_script.trim()).digest("hex");
  const spec = buildRenderSpec(draft, { taskId, scriptSha256, config });
  const fingerprint = argsSha(spec);
  const fields = ticketFields({ ...spec, mcp_args_sha256: fingerprint });

  const findExisting = async () => {
    const { data, error } = await admin
      .from("dev_handoffs")
      .select("*")
      .eq("source_task_id", taskId)
      .eq("handoff_kind", "heygen_render")
      .maybeSingle();
    if (error) throw new StrattError("handoff_lookup_failed", error.message, 500);
    return data;
  };

  const reuse = async (existing: Handoff): Promise<QueueRenderResult> => {
    if (specFingerprint(existing.render_spec) === fingerprint) return { handoff: existing, created: false, refreshed: false, stale: false };
    if (existing.status !== "queued") return { handoff: existing, created: false, refreshed: false, stale: true };
    const { data, error } = await admin
      .from("dev_handoffs")
      .update(fields)
      .eq("id", existing.id)
      .eq("status", "queued")
      .select()
      .maybeSingle();
    if (error) throw new StrattError("handoff_update_failed", error.message, 500);
    return data
      ? { handoff: data, created: false, refreshed: true, stale: false }
      : { handoff: existing, created: false, refreshed: false, stale: true };
  };

  const existing = await findExisting();
  if (existing) return reuse(existing);

  for (let attempt = 0; attempt < 3; attempt++) {
    const specCode = await nextSpecCode(admin, REEL_WORKSPACE);
    const { data, error } = await admin
      .from("dev_handoffs")
      .insert({
        ...fields,
        workspace_id: REEL_WORKSPACE,
        spec_code: specCode,
        handoff_kind: "heygen_render",
        source_task_id: taskId,
        status: "queued",
      })
      .select()
      .single();
    if (!error) return { handoff: data, created: true, refreshed: false, stale: false };
    if (error.code !== UNIQUE_VIOLATION) throw new StrattError("handoff_insert_failed", error.message, 500);
    const raced = await findExisting();
    if (raced) return reuse(raced);
  }
  throw new StrattError("spec_code_conflict", "Could not allocate a spec code; retry.", 409);
}
