import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GeminiUsage } from "@/lib/gemini/client";
import type { RunType } from "@/lib/agents";
import type { WorkspaceSlug } from "@/lib/workspaces";
import type { Database } from "@/types/database";

type Admin = SupabaseClient<Database>;

export type AgentRunInput = {
  workspace_id: WorkspaceSlug;
  agent_card_id?: string | null;
  task_id?: string | null;
  run_type: RunType;
  usage: GeminiUsage;
  passed?: boolean | null;
  summary?: string;
};

/**
 * Appends one Gemini execution to public.agent_runs. Never throws: a ledger failure must not abort a
 * dispatch, a Critic verdict, or the failure-recovery path that called it.
 */
export async function recordAgentRun(admin: Admin, run: AgentRunInput): Promise<void> {
  try {
    const { error } = await admin.from("agent_runs").insert({
      workspace_id: run.workspace_id,
      agent_card_id: run.agent_card_id ?? null,
      task_id: run.task_id ?? null,
      run_type: run.run_type,
      model: run.usage.model,
      prompt_tokens: run.usage.prompt_tokens,
      completion_tokens: run.usage.completion_tokens,
      total_tokens: run.usage.total_tokens,
      estimated_cost_usd: run.usage.estimated_cost_usd,
      duration_ms: run.usage.duration_ms,
      passed: run.passed ?? null,
      summary: run.summary ? run.summary.slice(0, 280) : null,
    });
    if (error) console.error(`[agent_runs] insert failed: ${error.message}`);
  } catch (err) {
    console.error(`[agent_runs] insert failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
