import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { StrattError, apiError, errorResponse } from "@/lib/api/errors";
import { isGeminiConfigured } from "@/lib/gemini/client";
import { directiveSchema } from "@/lib/schemas/directive";
import { loadSkills } from "@/lib/skills/loader";
import { recordAgentRun } from "@/lib/stratt/ledger";
import { abortMission, loadMissionContext, runMission } from "@/lib/stratt/mission";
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
    const context = await loadMissionContext(admin, skill.workspace_id);

    const { data: inserted, error: insertError } = await admin
      .from("task_queue")
      .insert({
        workspace_id: skill.workspace_id,
        supervisor_id: context.supervisor?.id ?? null,
        skill_name: skill.skill_id,
        title: directive.length > 140 ? `${directive.slice(0, 137)}...` : directive,
        status: "researching",
        critic_notes: `Routed to ${skill.title}: ${route.reason}`,
      })
      .select("id")
      .single();
    if (insertError) throw new StrattError("task_insert_failed", insertError.message, 500);
    taskId = inserted.id;

    if (route.usage) {
      await recordAgentRun(admin, {
        workspace_id: skill.workspace_id,
        task_id: taskId,
        run_type: "routing",
        usage: route.usage,
        summary: `Stratt Core routed to ${skill.skill_id}: ${route.reason}`,
      });
    }

    const { critic, attempts } = await runMission(admin, { taskId, skill, directive, context });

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
    if (taskId) await abortMission(admin, taskId, err);
    return errorResponse(err);
  }
}
