import { z } from "zod";
import { Constants, type Enums, type Tables } from "@/types/database";
import { SUPABASE_URL } from "@/lib/supabase/env";

export const HANDOFF_STATUSES = Constants.public.Enums.handoff_status;
const WORKSPACE_SLUGS = Constants.public.Enums.workspace_slug;

export const SPEC_PREFIX: Record<Enums<"workspace_slug">, string> = {
  centravity: "CT",
  stoops_spokane: "SS",
  neon_safari: "NS",
  little_blueberry: "LB",
  bearded_apparel: "BA",
};

/** Repo-relative path: no absolute paths, no traversal. Brackets/parens allowed for Next.js route segments. */
const repoPath = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[\w@.\-()[\]/]+$/, "repo-relative path without ..");

const specCode = z.string().trim().regex(/^Q-SPEC-[A-Z]{2}-\d{3,}$/, "format Q-SPEC-XX-000");
const prUrl = z.url({ protocol: /^https$/ }).max(500);

export const qSpecDirectSchema = z.strictObject({
  workspace_id: z.enum(WORKSPACE_SLUGS),
  spec_code: specCode.optional(),
  brief: z.string().trim().max(4000).optional(),
  target_files: z.array(repoPath).min(1).max(20),
  acceptance_criteria: z.array(z.string().trim().min(3).max(400)).min(1).max(12),
  source_task_id: z.uuid().optional(),
});

export const qSpecPromptSchema = z.strictObject({
  workspace_id: z.enum(WORKSPACE_SLUGS),
  prompt: z.string().trim().min(10).max(4000),
  source_task_id: z.uuid().optional(),
});

export const qSpecCreateSchema = z.union([qSpecDirectSchema, qSpecPromptSchema]);

export const qSpecPatchSchema = z
  .strictObject({
    id: z.uuid().optional(),
    spec_code: specCode.optional(),
    status: z.enum(HANDOFF_STATUSES).optional(),
    pr_url: prUrl.nullable().optional(),
    diff_summary: z.string().trim().max(4000).nullable().optional(),
  })
  .refine((patch) => patch.id || patch.spec_code, { message: "Provide id or spec_code", path: ["id"] })
  .refine((patch) => patch.status !== undefined || patch.pr_url !== undefined || patch.diff_summary !== undefined, {
    message: "Nothing to update: send status, pr_url or diff_summary",
    path: ["status"],
  });

export const qRelayListSchema = z.object({
  workspace_id: z.enum(WORKSPACE_SLUGS).optional(),
  status: z.enum(HANDOFF_STATUSES).optional(),
});

export type QSpecCreate = z.input<typeof qSpecCreateSchema>;
export type QSpecPatch = z.input<typeof qSpecPatchSchema>;

function projectRef() {
  try {
    return new URL(SUPABASE_URL).hostname.split(".")[0];
  } catch {
    return "<project-ref>";
  }
}

type CommandHandoff = Pick<Tables<"dev_handoffs">, "spec_code" | "workspace_id"> &
  Partial<Pick<Tables<"dev_handoffs">, "handoff_kind" | "source_task_id" | "render_spec">>;

const ENGINE_TYPE = /^[a-z0-9_-]{1,40}$/;

/** Engine and fallback recorded on the ticket (render_spec v2), defaulting to Avatar 6 -> Avatar 6 Turbo. */
function specEngines(spec: CommandHandoff["render_spec"]) {
  const record = spec && typeof spec === "object" && !Array.isArray(spec) ? spec : {};
  const type = (value: unknown) => {
    const engine = value && typeof value === "object" && !Array.isArray(value) ? (value as { type?: unknown }).type : null;
    return typeof engine === "string" && ENGINE_TYPE.test(engine) ? engine : null;
  };
  const engine = type(record.engine) ?? "heygen-avatar-6";
  const fallback = "fallback_engine" in record ? type(record.fallback_engine) : "heygen-avatar-6-turbo";
  return { engine, fallback };
}

/** Prompt Layne pastes into Cursor so Q renders a Bearded Agent reel through the HeyGen OAuth MCP. */
export function buildRenderCommand(handoff: CommandHandoff) {
  const code = handoff.spec_code;
  const { engine, fallback } = specEngines(handoff.render_spec);
  const match = (alias: string) =>
    `${alias}spec_code = '${code}' and ${alias}workspace_id = '${handoff.workspace_id}' and ${alias}handoff_kind = 'heygen_render'`;
  const ticket = match("");
  return [
    `Execute HeyGen render ticket ${code}: read the approved spoken_script from dev_handoffs via Supabase MCP, render it in 9:16 1080p with burned-in captions using heygen OAuth MCP with my configured Bearded Agent avatar and voice, poll until completed, write heygen_video_id, heygen_video_url, heygen_captioned_video_url and heygen_subtitle_url back into the linked task_queue.draft_payload + mark ${code} merged.`,
    ``,
    `1. Supabase MCP (project ${projectRef()}):`,
    `   select d.id, d.status, d.source_task_id, d.render_spec, t.critic_passed, t.status as task_status, t.draft_payload->>'spoken_script' as live_script from public.dev_handoffs d join public.task_queue t on t.id = d.source_task_id where ${match("d.")};`,
    `   Stop and tell me if critic_passed is not true, task_status is not awaiting_layne or approved, or live_script differs from render_spec->>'spoken_script'. Otherwise: update public.dev_handoffs set status = 'in_progress' where ${ticket};`,
    `2. heygen MCP (OAuth, my Pro plan credits; never set or use HEYGEN_API_KEY): call create_video_from_avatar with render_spec->'mcp_args' exactly as stored. It already carries caption {"file_format":"srt","style":"default"} for burned-in subtitles; never send the legacy caption: true. Keep the script verbatim and do not swap the avatar, voice, or caption settings.${fallback ? ` If HeyGen rejects engine ${engine} for this look, retry once with {"type":"${fallback}"} and tell me.` : ""}`,
    `3. Poll get_video every 30 seconds until it is completed. If it fails, report failure_message, leave the ticket in_progress, and stop. From the completed video collect: video_url (clean MP4), captioned_video_url (burned-in subtitles MP4), subtitle_url (.srt), thumbnail_url, and any share/page URL. If no captioned URL comes back, say so and leave it null; never put the clean URL in the captioned slot.`,
    `4. Supabase MCP: update public.task_queue set draft_payload = draft_payload || jsonb_strip_nulls(jsonb_build_object('heygen_video_id', '<video_id>', 'heygen_video_url', '<https clean video url>', 'heygen_captioned_video_url', <https captioned video url or null>, 'heygen_subtitle_url', <https srt url or null>, 'heygen_share_url', <https share/page url or null>, 'heygen_thumbnail_url', <https thumbnail url or null>, 'heygen_rendered_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'heygen_render_engine', '<engine used>', 'heygen_spec_code', '${code}')) where id = '<source_task_id>';`,
    `   Write only heygen_* keys: the air-gap trigger validates them (https only) and keeps the Critic verdict; any other change resets it.`,
    `5. update public.dev_handoffs set status = 'merged', pr_url = '<https captioned video url, else the clean one>', diff_summary = 'HeyGen video <video_id>: <duration>s, <engine used>, 9:16 1080p, captions <burned-in|missing>' where ${ticket};`,
  ].join("\n");
}

/** Prompt Layne pastes into Cursor so Q runs the dev_handoffs loop over the Supabase MCP. */
export function buildCursorCommand(handoff: CommandHandoff) {
  if (handoff.handoff_kind === "heygen_render") return buildRenderCommand(handoff);
  return [
    `Read dev_handoffs ticket ${handoff.spec_code} via Supabase MCP (project ${projectRef()}):`,
    `select * from public.dev_handoffs where spec_code = '${handoff.spec_code}' and workspace_id = '${handoff.workspace_id}';`,
    `Set its status to 'in_progress', implement only the scoped changes in target_files so every acceptance_criteria item passes,`,
    `run npm run build and npm run lint, open a PR, then update the ticket to status 'pr_open' with pr_url and a concise diff_summary.`,
  ].join("\n");
}
