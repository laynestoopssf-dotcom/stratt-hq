import { z } from "zod";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { callStratt } from "@/lib/stratt/api";
import type { DispatchResult } from "@/lib/stratt/types";
import type { Tables } from "@/types/database";
import { DEPARTMENT_BADGES, agentLabel, runsInWindow, summarizeRuns, type RunStats } from "@/lib/agents";
import { WORKSPACE_ORDER, type WorkspaceSlug } from "@/lib/workspaces";
import {
  LIVE_TOOL_NAMES,
  isServerTool,
  liveToolArgs,
  type LiveToolName,
  type ServerToolName,
  type VoiceToolResponse,
} from "./shared";

export type ToolOutcome = { ok: true; output: Record<string, unknown>; summary: string } | { ok: false; error: string };

const fail = (error: string): ToolOutcome => ({ ok: false, error });

const RUN_COLUMNS =
  "id, workspace_id, agent_card_id, task_id, run_type, model, total_tokens, estimated_cost_usd, duration_ms, passed, summary, created_at";
const pct = (rate: number | null) => (rate === null ? null : Math.round(rate * 100));

/** Spoken-friendly rollup of a set of runs. */
function speakableStats(stats: RunStats) {
  return {
    runs: stats.runs,
    missions_worked: stats.tasks,
    tokens: stats.tokens,
    estimated_usd: Math.round(stats.cost_usd * 100) / 100,
    avg_seconds: stats.avg_ms === null ? null : Math.round(stats.avg_ms / 100) / 10,
    critic_pass_rate_pct: pct(stats.pass_rate),
  };
}

/** Agent cards, operating stages, and recent runs for one vault or all five, read as the owner. */
async function loadWorkforce(workspace_id?: WorkspaceSlug) {
  const supabase = getSupabaseBrowserClient();
  let cards = supabase.from("agent_cards").select("id, workspace_id, role, name, role_title, autonomy_mode, is_active");
  let stages = supabase.from("workspaces").select("id, operating_stage");
  let runs = supabase.from("agent_runs").select(RUN_COLUMNS);
  if (workspace_id) {
    cards = cards.eq("workspace_id", workspace_id);
    stages = stages.eq("id", workspace_id);
    runs = runs.eq("workspace_id", workspace_id);
  }
  const [cardRes, stageRes, runRes] = await Promise.all([
    cards.order("workspace_id"),
    stages,
    runs.order("created_at", { ascending: false }).limit(2000),
  ]);
  const error = cardRes.error ?? stageRes.error ?? runRes.error;
  if (error) throw new Error(error.message);

  const allRuns = runRes.data ?? [];
  const taskIds = [...new Set(allRuns.map((run) => run.task_id).filter((id): id is string => !!id))].slice(0, 200);
  const titles = new Map<string, string>();
  if (taskIds.length) {
    const { data } = await supabase.from("task_queue").select("id, title").in("id", taskIds);
    for (const task of data ?? []) titles.set(task.id, task.title);
  }

  return {
    cards: cardRes.data ?? [],
    stages: new Map((stageRes.data ?? []).map((row) => [row.id, row.operating_stage])),
    runs: allRuns,
    titles,
  };
}

async function getAgentWorkforce({ workspace_id }: z.infer<typeof liveToolArgs.get_agent_workforce>): Promise<ToolOutcome> {
  const { cards, stages, runs, titles } = await loadWorkforce(workspace_id);
  const weekRuns = runsInWindow(runs, "7d");
  const latestTitle = (stats: RunStats) => {
    const taskId = stats.latest?.task_id;
    return taskId ? (titles.get(taskId) ?? null) : null;
  };

  const vaults = workspace_id ? [workspace_id] : WORKSPACE_ORDER;
  const departments = vaults.map((vault) => {
    const members = cards.filter((card) => card.workspace_id === vault);
    return {
      workspace_id: vault,
      operating_stage: stages.get(vault) ?? null,
      badge: DEPARTMENT_BADGES[vault],
        agents: members.map((card) => {
        const mine = runs.filter((run) => run.agent_card_id === card.id);
        const all = summarizeRuns(mine);
        return {
          name: agentLabel(card),
          role: card.role,
          autonomy_mode: card.autonomy_mode,
          active: card.is_active,
          all_time: speakableStats(all),
          last_7_days: speakableStats(summarizeRuns(runsInWindow(mine, "7d"))),
          latest_mission: latestTitle(all),
          latest_activity_at: all.latest?.created_at ?? null,
        };
      }),
    };
  });

  const fleet = summarizeRuns(runs);
  return {
    ok: true,
    summary: `${cards.length} agents, ${fleet.runs} runs, $${fleet.cost_usd.toFixed(2)}`,
    output: {
      scope: workspace_id ?? "all_departments",
      hierarchy:
        "Tier 1 Stratt Core routes and directs; tier 2 has one Department Supervisor and one Adversarial QC Critic per vault.",
      supervisors: cards.filter((card) => card.role === "supervisor").length,
      critics: cards.filter((card) => card.role === "critic").length,
      fleet_all_time: { ...speakableStats(fleet), critic_first_pass_rate_pct: pct(fleet.first_pass_rate) },
      fleet_last_7_days: speakableStats(summarizeRuns(weekRuns)),
      stratt_core_routing_runs: runs.filter((run) => run.run_type === "routing").length,
      departments,
    },
  };
}

/** Spoken answers only need the substance; keep the tool response small for the Live context window. */
const WIKI_SPOKEN_CHARS = 6000;

async function getBrandWiki({ workspace_id }: z.infer<typeof liveToolArgs.get_brand_wiki>): Promise<ToolOutcome> {
  const { data, error } = await getSupabaseBrowserClient()
    .from("brand_wikis")
    .select("slug, title, content_md, updated_at")
    .eq("workspace_id", workspace_id)
    .eq("is_active", true)
    .order("slug");
  if (error) return fail(error.message);
  if (!data.length) return fail(`No active brand wiki for ${workspace_id}.`);

  let budget = WIKI_SPOKEN_CHARS;
  const docs = data.map((doc) => {
    const content = doc.content_md.slice(0, Math.max(0, budget));
    budget -= content.length;
    return { title: doc.title, updated_at: doc.updated_at, content_md: content, truncated: content.length < doc.content_md.length };
  });
  return { ok: true, summary: `${workspace_id} wiki - ${data.length} doc(s)`, output: { workspace_id, docs } };
}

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

  const [sla, tasks, deals, workforce] = await Promise.all([
    slaQuery,
    taskQuery.order("updated_at", { ascending: false }).limit(15),
    dealQuery,
    loadWorkforce(workspace_id),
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

  const week = summarizeRuns(runsInWindow(workforce.runs, "7d"));

  return {
    ok: true,
    summary: `${breached.length} breached SLA, ${awaiting.length} awaiting`,
    output: {
      scope: workspace_id ?? "all_vaults",
      operating_stages: Object.fromEntries(workforce.stages),
      workforce_last_7_days: {
        supervisors: workforce.cards.filter((card) => card.role === "supervisor").length,
        critics: workforce.cards.filter((card) => card.role === "critic").length,
        ...speakableStats(week),
      },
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

/** Write and recall tools run server-side (embeddings, service-role writes, Resend); see /api/stratt/voice-tools. */
async function runServerTool(name: ServerToolName, rawArgs: unknown): Promise<ToolOutcome> {
  const result = await callStratt<VoiceToolResponse>("/api/stratt/voice-tools", { tool: name, args: rawArgs ?? {} });
  if (!result.ok) return fail(`${result.code}: ${result.message}`);
  return { ok: true, output: result.data.output, summary: result.data.summary };
}

export function isLiveTool(name: string | undefined): name is LiveToolName {
  return (LIVE_TOOL_NAMES as readonly string[]).includes(name ?? "");
}

/** Validates model-supplied args and runs the tool as the signed-in owner. Never throws. */
export async function executeLiveTool(name: string | undefined, rawArgs: unknown): Promise<ToolOutcome> {
  if (!isLiveTool(name)) return fail(`Unknown tool "${name}".`);
  try {
    if (isServerTool(name)) return await runServerTool(name, rawArgs);
    switch (name) {
      case "get_cockpit_briefing": {
        const args = liveToolArgs.get_cockpit_briefing.safeParse(rawArgs ?? {});
        return args.success ? await getCockpitBriefing(args.data) : fail(z.prettifyError(args.error));
      }
      case "get_agent_workforce": {
        const args = liveToolArgs.get_agent_workforce.safeParse(rawArgs ?? {});
        return args.success ? await getAgentWorkforce(args.data) : fail(z.prettifyError(args.error));
      }
      case "get_brand_wiki": {
        const args = liveToolArgs.get_brand_wiki.safeParse(rawArgs);
        return args.success ? await getBrandWiki(args.data) : fail(z.prettifyError(args.error));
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
