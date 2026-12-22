import { z } from "zod";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { callStratt } from "@/lib/stratt/api";
import type { DispatchResult } from "@/lib/stratt/types";
import type { Tables } from "@/types/database";
import { LIVE_TOOL_NAMES, liveToolArgs, type LiveToolName } from "./shared";

export type ToolOutcome = { ok: true; output: Record<string, unknown>; summary: string } | { ok: false; error: string };

const fail = (error: string): ToolOutcome => ({ ok: false, error });

async function getCockpitBriefing({ workspace_id }: z.infer<typeof liveToolArgs.get_cockpit_briefing>): Promise<ToolOutcome> {
  const supabase = getSupabaseBrowserClient();
  let slaQuery = supabase.from("sla_heartbeats").select("workspace_id, check_key, status, threshold_minutes, last_pass_at");
  let taskQuery = supabase
    .from("task_queue")
    .select("id, title, workspace_id, critic_passed, updated_at")
    .eq("status", "awaiting_layne");
  let dealQuery = supabase.from("pipeline_deals").select("workspace_id, track, stage, value_cents");
  if (workspace_id) {
    slaQuery = slaQuery.eq("workspace_id", workspace_id);
    taskQuery = taskQuery.eq("workspace_id", workspace_id);
    dealQuery = dealQuery.eq("workspace_id", workspace_id);
  }

  const [sla, tasks, deals] = await Promise.all([
    slaQuery,
    taskQuery.order("updated_at", { ascending: false }).limit(15),
    dealQuery,
  ]);
  if (sla.error || tasks.error || deals.error) return fail((sla.error ?? tasks.error ?? deals.error)!.message);
  const heartbeats = sla.data ?? [];
  const awaiting = tasks.data ?? [];

  const now = Date.now();
  const breached = heartbeats
    .filter((row) => row.status === "breached")
    .map((row) => ({
      workspace_id: row.workspace_id,
      check_key: row.check_key,
      threshold_minutes: row.threshold_minutes,
      minutes_since_last_pass: row.last_pass_at ? Math.round((now - Date.parse(row.last_pass_at)) / 60000) : null,
    }));

  const pipeline: Record<string, { deals: number; value_usd: number; by_stage: Record<string, number> }> = {};
  for (const deal of deals.data ?? []) {
    const entry = (pipeline[deal.workspace_id] ??= { deals: 0, value_usd: 0, by_stage: {} });
    entry.deals += 1;
    entry.value_usd += deal.value_cents / 100;
    const stage = `${deal.track}.${deal.stage}`;
    entry.by_stage[stage] = (entry.by_stage[stage] ?? 0) + 1;
  }

  return {
    ok: true,
    summary: `${breached.length} breached SLA, ${awaiting.length} awaiting`,
    output: {
      scope: workspace_id ?? "all_vaults",
      sla: { breached, healthy_checks: heartbeats.length - breached.length },
      awaiting_layne: awaiting.map(({ id, title, workspace_id: vault, critic_passed }) => ({
        task_id: id,
        title,
        workspace_id: vault,
        critic_passed,
      })),
      pipeline,
    },
  };
}

async function dispatchMission(args: z.infer<typeof liveToolArgs.dispatch_mission>): Promise<ToolOutcome> {
  const result = await callStratt<DispatchResult>("/api/stratt/dispatch", args);
  if (!result.ok) return fail(`${result.code}: ${result.message}`);
  const mission = result.data;

  const { data: task } = await getSupabaseBrowserClient()
    .from("task_queue")
    .select("title, status, critic_notes")
    .eq("id", mission.task_id)
    .maybeSingle();

  return {
    ok: true,
    summary: `${mission.workspace_id} - critic ${mission.passed ? "passed" : "blocked"} ${mission.score.toFixed(2)}`,
    output: {
      task_id: mission.task_id,
      workspace_id: mission.workspace_id,
      skill_id: mission.skill_id,
      title: task?.title ?? null,
      status: task?.status ?? (mission.passed ? "awaiting_layne" : "failed"),
      critic_passed: mission.passed,
      score: mission.score,
      attempts: mission.attempts,
      critic_notes: (task?.critic_notes ?? mission.notes).slice(0, 600),
    },
  };
}

async function decideMission({ task_id, decision }: z.infer<typeof liveToolArgs.decide_mission>): Promise<ToolOutcome> {
  const supabase = getSupabaseBrowserClient();
  const { data: task, error } = await supabase
    .from("task_queue")
    .select("id, title, status, critic_passed, workspace_id")
    .eq("id", task_id)
    .maybeSingle();
  if (error) return fail(error.message);
  if (!task) return fail("No mission with that task_id.");
  if (task.status !== "awaiting_layne") return fail(`Mission is "${task.status}", not awaiting Layne.`);
  if (decision === "approve" && !task.critic_passed) return fail("The QC Critic has not passed this mission.");

  const status: Tables<"task_queue">["status"] = decision === "approve" ? "approved" : "failed";
  const { data: updated, error: updateError } = await supabase
    .from("task_queue")
    .update({ status })
    .eq("id", task_id)
    .eq("status", "awaiting_layne")
    .select("id, title, status, workspace_id")
    .maybeSingle();
  if (updateError) return fail(updateError.message);
  if (!updated) return fail("Mission changed state before the decision landed.");

  return {
    ok: true,
    summary: `${decision === "approve" ? "approved" : "rejected"}: ${updated.title.slice(0, 40)}`,
    output: { task_id: updated.id, title: updated.title, workspace_id: updated.workspace_id, status: updated.status },
  };
}

async function dispatchQSpec(args: z.infer<typeof liveToolArgs.dispatch_q_spec>): Promise<ToolOutcome> {
  const result = await callStratt<{ handoff: Tables<"dev_handoffs"> }>("/api/q-relay", args);
  if (!result.ok) return fail(`${result.code}: ${result.message}`);
  const { handoff } = result.data;
  return {
    ok: true,
    summary: `${handoff.spec_code} - ${handoff.target_files.length} files`,
    output: {
      spec_code: handoff.spec_code,
      workspace_id: handoff.workspace_id,
      target_files: handoff.target_files,
      acceptance_criteria_count: handoff.acceptance_criteria.length,
    },
  };
}

export function isLiveTool(name: string | undefined): name is LiveToolName {
  return (LIVE_TOOL_NAMES as readonly string[]).includes(name ?? "");
}

/** Validates model-supplied args and runs the tool as the signed-in owner. Never throws. */
export async function executeLiveTool(name: string | undefined, rawArgs: unknown): Promise<ToolOutcome> {
  if (!isLiveTool(name)) return fail(`Unknown tool "${name}".`);
  try {
    switch (name) {
      case "get_cockpit_briefing": {
        const args = liveToolArgs.get_cockpit_briefing.safeParse(rawArgs ?? {});
        return args.success ? await getCockpitBriefing(args.data) : fail(z.prettifyError(args.error));
      }
      case "dispatch_mission": {
        const args = liveToolArgs.dispatch_mission.safeParse(rawArgs);
        return args.success ? await dispatchMission(args.data) : fail(z.prettifyError(args.error));
      }
      case "decide_mission": {
        const args = liveToolArgs.decide_mission.safeParse(rawArgs);
        return args.success ? await decideMission(args.data) : fail(z.prettifyError(args.error));
      }
      case "dispatch_q_spec": {
        const args = liveToolArgs.dispatch_q_spec.safeParse(rawArgs);
        return args.success ? await dispatchQSpec(args.data) : fail(z.prettifyError(args.error));
      }
    }
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Tool failed.");
  }
}
