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

/** Prompt Layne pastes into Cursor so Q runs the dev_handoffs loop over the Supabase MCP. */
export function buildCursorCommand(handoff: Pick<Tables<"dev_handoffs">, "spec_code" | "workspace_id">) {
  return [
    `Read dev_handoffs ticket ${handoff.spec_code} via Supabase MCP (project ${projectRef()}):`,
    `select * from public.dev_handoffs where spec_code = '${handoff.spec_code}' and workspace_id = '${handoff.workspace_id}';`,
    `Set its status to 'in_progress', implement only the scoped changes in target_files so every acceptance_criteria item passes,`,
    `run npm run build and npm run lint, open a PR, then update the ticket to status 'pr_open' with pr_url and a concise diff_summary.`,
  ].join("\n");
}
