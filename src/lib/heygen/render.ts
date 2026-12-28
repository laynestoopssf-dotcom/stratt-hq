import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StrattError } from "@/lib/api/errors";
import { nextSpecCode } from "@/lib/stratt/qspec";
import type { Database, Json, Tables } from "@/types/database";
import {
  REEL_SKILL_ID,
  REEL_WORKSPACE,
  SERIES_FORMATS,
  buildRenderSpec,
  parseReelDraft,
  reelPreflight,
  type RenderSpec,
} from "./reel";

type Admin = SupabaseClient<Database>;
type Handoff = Tables<"dev_handoffs">;

const UNIQUE_VIOLATION = "23505";
const RENDERABLE_STATUSES = new Set(["awaiting_layne", "approved"]);

export type QueueRenderResult = {
  handoff: Handoff;
  created: boolean;
  /** A queued ticket was rewritten with the current approved script. */
  refreshed: boolean;
  /** The ticket already left the queue with an older script. */
  stale: boolean;
};

const specSha = (spec: Json | null) =>
  spec && typeof spec === "object" && !Array.isArray(spec) && typeof spec.script_sha256 === "string" ? spec.script_sha256 : null;

function ticketFields(spec: RenderSpec) {
  const format = SERIES_FORMATS[spec.series_format];
  return {
    brief: [
      `HeyGen render: ${format.label}, ${spec.target_duration_seconds}s, ${spec.word_count} words.`,
      `Render the Critic-passed spoken_script from render_spec verbatim with create_video_from_avatar (HeyGen OAuth MCP, Pro plan credits; never a HEYGEN_API_KEY):`,
      `${spec.avatar_look_name} (${spec.avatar_id}), voice ${spec.voice_name} (${spec.voice_id}), Avatar 6, ${spec.aspect_ratio} ${spec.resolution}.`,
      `Write heygen_* metadata back to task_queue.draft_payload of the source mission. Stoops Insurance air-gap: the script is public community content; never add personal or policy data.`,
    ].join("\n"),
    target_files: ["docs/HEYGEN_AVATAR_CONFIG.md"],
    acceptance_criteria: [
      "create_video_from_avatar is called with render_spec.mcp_args unchanged (script verbatim, Bearded Agent look and voice, heygen-avatar-6, 9:16, 1080p)",
      "get_video reports the video completed",
      "The source task's draft_payload gains heygen_video_id and an https heygen_video_url while critic_passed stays true",
      "This ticket is merged with pr_url set to the HeyGen video URL",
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

  const scriptSha256 = createHash("sha256").update(draft.spoken_script.trim()).digest("hex");
  const fields = ticketFields(buildRenderSpec(draft, { taskId, scriptSha256 }));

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
    if (specSha(existing.render_spec) === scriptSha256) return { handoff: existing, created: false, refreshed: false, stale: false };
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
