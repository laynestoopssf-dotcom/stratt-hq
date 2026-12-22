import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { StrattError, apiError, errorMessage, errorResponse } from "@/lib/api/errors";
import { isGeminiConfigured } from "@/lib/gemini/client";
import { directiveSchema } from "@/lib/schemas/directive";
import { loadSkills } from "@/lib/skills/loader";
import { runCritic } from "@/lib/stratt/critic";
import { generateDraft } from "@/lib/stratt/drafter";
import { routeDirective } from "@/lib/stratt/router";
import type { DispatchResult } from "@/lib/stratt/types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/** Router + drafter + Critic, plus one self-heal round, can run past short serverless defaults. */
export const maxDuration = 60;

export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const body = directiveSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError(400, "invalid_request", z.prettifyError(body.error));

  if (!isGeminiConfigured()) {
    return apiError(503, "gemini_not_configured", "GEMINI_API_KEY is not set in .env.local.");
  }

  const admin = createSupabaseAdminClient();
  const { directive } = body.data;
  let taskId: string | null = null;

  try {
    const route = await routeDirective(body.data, await loadSkills());
    const { skill } = route;

    const [{ data: workspace }, { data: supervisor }] = await Promise.all([
      admin.from("workspaces").select("*").eq("id", skill.workspace_id).single(),
      admin
        .from("agent_cards")
        .select("*")
        .eq("workspace_id", skill.workspace_id)
        .eq("role", "supervisor")
        .eq("is_active", true)
        .maybeSingle(),
    ]);
    if (!workspace) throw new StrattError("workspace_lookup_failed", "Workspace not found.", 500);

    const { data: inserted, error: insertError } = await admin
      .from("task_queue")
      .insert({
        workspace_id: skill.workspace_id,
        supervisor_id: supervisor?.id ?? null,
        skill_name: skill.skill_id,
        title: directive.length > 140 ? `${directive.slice(0, 137)}...` : directive,
        status: "researching",
        critic_notes: `Routed to ${skill.title}: ${route.reason}`,
      })
      .select("id")
      .single();
    if (insertError) throw new StrattError("task_insert_failed", insertError.message, 500);
    const id = inserted.id;
    taskId = id;

    const saveDraft = async (draft: Record<string, string | string[]>) => {
      const { error } = await admin
        .from("task_queue")
        .update({ draft_payload: draft, status: "qc_review" })
        .eq("id", id);
      if (error) throw new StrattError("task_update_failed", error.message, 500);
    };

    await admin.from("task_queue").update({ status: "drafting" }).eq("id", id);
    let draft = await generateDraft({ skill, workspace, supervisor, directive });
    await saveDraft(draft);

    let attempts: 1 | 2 = 1;
    let critic = await runCritic(admin, id, { onFail: "drafting" });

    if (!critic.passed) {
      attempts = 2;
      draft = await generateDraft({
        skill,
        workspace,
        supervisor,
        directive,
        revision: { draft, notes: critic.notes, violations: critic.violations },
      });
      await saveDraft(draft);
      critic = await runCritic(admin, id, { onFail: "failed" });
    }

    const result: DispatchResult = {
      ...critic,
      workspace_id: skill.workspace_id,
      skill_id: skill.skill_id,
      routed_by: route.routed_by,
      routing_reason: route.reason,
      attempts,
      alert: !critic.passed,
    };
    return NextResponse.json(result);
  } catch (err) {
    if (taskId) {
      await admin
        .from("task_queue")
        .update({ status: "failed", critic_passed: false, critic_notes: `Dispatch aborted: ${errorMessage(err)}` })
        .eq("id", taskId);
    }
    return errorResponse(err);
  }
}
