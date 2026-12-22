import { NextResponse } from "next/server";
import { z } from "zod";
import { StrattError, apiError, errorResponse } from "@/lib/api/errors";
import { GeminiError, isGeminiConfigured, usageOf, type GeminiUsage } from "@/lib/gemini/client";
import { recordAgentRun } from "@/lib/stratt/ledger";
import { generateQSpec, nextSpecCode } from "@/lib/stratt/qspec";
import { qRelayListSchema, qSpecCreateSchema, qSpecDirectSchema, qSpecPatchSchema } from "@/lib/qRelay";
import { authorizeQRelay } from "@/lib/webhooks/auth";
import { readJson } from "@/lib/webhooks/effects";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { TablesUpdate } from "@/types/database";

export const maxDuration = 60;

const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";

/** GET /api/q-relay?workspace_id=&status= : list Q-SPEC tickets, newest activity first. */
export async function GET(request: Request) {
  const auth = await authorizeQRelay(request);
  if (!auth.ok) return auth.response;

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const filters = qRelayListSchema.safeParse(params);
  if (!filters.success) return apiError(400, "invalid_request", z.prettifyError(filters.error));

  let query = createSupabaseAdminClient().from("dev_handoffs").select("*").order("updated_at", { ascending: false });
  if (filters.data.workspace_id) query = query.eq("workspace_id", filters.data.workspace_id);
  if (filters.data.status) query = query.eq("status", filters.data.status);

  const { data, error } = await query;
  if (error) return apiError(500, "handoff_lookup_failed", error.message);
  return NextResponse.json({ handoffs: data });
}

/**
 * POST /api/q-relay creates a Q-SPEC ticket, either
 *  (a) direct: { workspace_id, spec_code?, target_files, acceptance_criteria, brief? }, or
 *  (b) prompt: { workspace_id, prompt, source_task_id? } where Gemini scopes the files and criteria.
 */
export async function POST(request: Request) {
  const auth = await authorizeQRelay(request);
  if (!auth.ok) return auth.response;

  const parsed = qSpecCreateSchema.safeParse(await readJson(request));
  if (!parsed.success) return apiError(400, "invalid_request", z.prettifyError(parsed.error));
  const body = parsed.data;

  try {
    const admin = createSupabaseAdminClient();
    const { data: workspace } = await admin.from("workspaces").select("*").eq("id", body.workspace_id).single();
    if (!workspace) throw new StrattError("workspace_not_found", "Unknown workspace.", 404);

    let sourceTask = null;
    if (body.source_task_id) {
      const { data } = await admin.from("task_queue").select("*").eq("id", body.source_task_id).maybeSingle();
      if (!data) throw new StrattError("task_not_found", "source_task_id does not exist.", 404);
      if (data.workspace_id !== body.workspace_id) {
        throw new StrattError("workspace_mismatch", "source_task_id belongs to a different vault.", 400);
      }
      sourceTask = data;
    }

    let spec: z.infer<typeof qSpecDirectSchema>;
    let generated = false;
    let usage: GeminiUsage | undefined;
    const ledger = { workspace_id: body.workspace_id, task_id: body.source_task_id ?? null, run_type: "q_spec" } as const;
    if ("prompt" in body) {
      if (!isGeminiConfigured()) {
        return apiError(503, "gemini_not_configured", "GEMINI_API_KEY is not set in .env.local.");
      }
      let draft: Awaited<ReturnType<typeof generateQSpec>>["data"];
      try {
        ({ data: draft, usage } = await generateQSpec({ workspace, prompt: body.prompt, sourceTask }));
      } catch (err) {
        const spent = usageOf(err);
        if (spent) await recordAgentRun(admin, { ...ledger, usage: spent, passed: false, summary: "Q-SPEC output unusable" });
        throw err;
      }
      const checked = qSpecDirectSchema.safeParse({
        workspace_id: body.workspace_id,
        brief: draft.brief,
        target_files: draft.target_files.map((file) => file.trim().replace(/^\.\//, "")),
        acceptance_criteria: draft.acceptance_criteria,
        source_task_id: body.source_task_id,
      });
      if (!checked.success) {
        await recordAgentRun(admin, { ...ledger, usage, passed: false, summary: "Generated Q-SPEC failed validation" });
        throw new GeminiError("gemini_bad_output", `Generated Q-SPEC failed validation: ${z.prettifyError(checked.error)}`);
      }
      spec = { ...checked.data, brief: `${checked.data.brief}\n\nRequest: ${body.prompt}` };
      generated = true;
    } else {
      spec = body;
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const specCode = spec.spec_code ?? (await nextSpecCode(admin, spec.workspace_id));
      const { data, error } = await admin
        .from("dev_handoffs")
        .insert({
          workspace_id: spec.workspace_id,
          spec_code: specCode,
          brief: spec.brief ?? "",
          target_files: spec.target_files,
          acceptance_criteria: spec.acceptance_criteria,
          source_task_id: spec.source_task_id ?? null,
          status: "queued",
        })
        .select()
        .single();
      if (!error) {
        if (usage) {
          await recordAgentRun(admin, {
            ...ledger,
            usage,
            summary: `${data.spec_code}: ${data.target_files.length} files, ${data.acceptance_criteria.length} criteria`,
          });
        }
        return NextResponse.json({ handoff: data, generated, auth: auth.via }, { status: 201 });
      }
      if (error.code !== UNIQUE_VIOLATION) throw new StrattError("handoff_insert_failed", error.message, 500);
      if (spec.spec_code) throw new StrattError("spec_code_taken", `${spec.spec_code} already exists.`, 409);
      // Another ticket claimed the generated number concurrently; pick the next one.
    }
    throw new StrattError("spec_code_conflict", "Could not allocate a spec code; retry.", 409);
  } catch (err) {
    return errorResponse(err);
  }
}

/** PATCH /api/q-relay { id | spec_code, status?, pr_url?, diff_summary? } : Q reports progress. */
export async function PATCH(request: Request) {
  const auth = await authorizeQRelay(request);
  if (!auth.ok) return auth.response;

  const parsed = qSpecPatchSchema.safeParse(await readJson(request));
  if (!parsed.success) return apiError(400, "invalid_request", z.prettifyError(parsed.error));
  const { id, spec_code, ...fields } = parsed.data;

  const admin = createSupabaseAdminClient();
  let match = admin.from("dev_handoffs").select("id, status, pr_url");
  match = id ? match.eq("id", id) : match.eq("spec_code", spec_code!);
  const { data: targets, error: lookupError } = await match;
  if (lookupError) return apiError(500, "handoff_lookup_failed", lookupError.message);
  if (!targets.length) return apiError(404, "handoff_not_found", "No Q-SPEC ticket matches.");
  if (targets.length > 1) return apiError(409, "ambiguous_spec_code", "spec_code matches several vaults; send id.");

  const [target] = targets;
  const nextStatus = fields.status ?? target.status;
  const nextPrUrl = fields.pr_url === undefined ? target.pr_url : fields.pr_url;
  if ((nextStatus === "pr_open" || nextStatus === "merged") && !nextPrUrl) {
    return apiError(422, "pr_url_required", `Status ${nextStatus} requires an https:// pr_url.`);
  }

  const patch: TablesUpdate<"dev_handoffs"> = {};
  if (fields.status !== undefined) patch.status = fields.status;
  if (fields.pr_url !== undefined) patch.pr_url = fields.pr_url;
  if (fields.diff_summary !== undefined) patch.diff_summary = fields.diff_summary;

  const { data, error } = await admin.from("dev_handoffs").update(patch).eq("id", target.id).select().single();
  if (error) {
    return apiError(error.code === CHECK_VIOLATION ? 422 : 500, "handoff_update_failed", error.message);
  }
  return NextResponse.json({ handoff: data, auth: auth.via });
}
