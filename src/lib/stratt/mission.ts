import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StrattError, errorMessage } from "@/lib/api/errors";
import { usageOf } from "@/lib/gemini/client";
import type { Skill } from "@/lib/skills/loader";
import { runCritic } from "@/lib/stratt/critic";
import { generateDraft, type Draft } from "@/lib/stratt/drafter";
import { recordAgentRun } from "@/lib/stratt/ledger";
import type { CriticResult } from "@/lib/stratt/types";
import { loadBrandWikiContext } from "@/lib/wikis/server";
import type { Database, Enums, Json, Tables } from "@/types/database";

type Admin = SupabaseClient<Database>;

export type MissionContext = {
  workspace: Tables<"workspaces">;
  supervisor: Tables<"agent_cards"> | null;
  wiki: string;
};

export type MissionOutcome = { critic: CriticResult; attempts: 1 | 2; draft: Draft };

export async function loadMissionContext(admin: Admin, workspaceId: Enums<"workspace_slug">): Promise<MissionContext> {
  const [{ data: workspace }, { data: supervisor }, wiki] = await Promise.all([
    admin.from("workspaces").select("*").eq("id", workspaceId).single(),
    admin
      .from("agent_cards")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("role", "supervisor")
      .eq("is_active", true)
      .maybeSingle(),
    loadBrandWikiContext(admin, workspaceId),
  ]);
  if (!workspace) throw new StrattError("workspace_lookup_failed", "Workspace not found.", 500);
  return { workspace, supervisor, wiki };
}

/**
 * Supervisor draft -> QC Critic -> one self-heal revision on an existing task. `keep` holds non-playbook
 * keys (event_key, prospect fields) that survive every draft save.
 */
export async function runMission(
  admin: Admin,
  {
    taskId,
    skill,
    directive,
    context,
    keep = {},
  }: { taskId: string; skill: Skill; directive: string; context?: MissionContext; keep?: Record<string, Json> },
): Promise<MissionOutcome> {
  const { workspace, supervisor, wiki } = context ?? (await loadMissionContext(admin, skill.workspace_id));

  const saveDraft = async (draft: Draft) => {
    const { error } = await admin
      .from("task_queue")
      .update({ draft_payload: { ...keep, ...draft }, status: "qc_review" })
      .eq("id", taskId);
    if (error) throw new StrattError("task_update_failed", error.message, 500);
  };

  /** Supervisor draft (or self-heal revision), logged to the ledger whether or not the output was usable. */
  const draftAndLog = async (revision?: Parameters<typeof generateDraft>[0]["revision"]) => {
    const ledger = {
      workspace_id: skill.workspace_id,
      agent_card_id: supervisor?.id,
      task_id: taskId,
      run_type: revision ? "revision" : "drafting",
    } as const;
    try {
      const { data, usage } = await generateDraft({ skill, workspace, supervisor, directive, wiki, revision });
      await recordAgentRun(admin, {
        ...ledger,
        usage,
        summary: revision ? `Self-heal revision of ${skill.title}` : `${skill.title} draft`,
      });
      return data;
    } catch (err) {
      const spent = usageOf(err);
      if (spent) await recordAgentRun(admin, { ...ledger, usage: spent, passed: false, summary: `Draft unusable: ${errorMessage(err)}` });
      throw err;
    }
  };

  await admin.from("task_queue").update({ status: "drafting" }).eq("id", taskId);
  let draft = await draftAndLog();
  await saveDraft(draft);

  let attempts: 1 | 2 = 1;
  let critic = await runCritic(admin, taskId, { onFail: "drafting" });

  if (!critic.passed) {
    attempts = 2;
    draft = await draftAndLog({ draft, notes: critic.notes, violations: critic.violations });
    await saveDraft(draft);
    critic = await runCritic(admin, taskId, { onFail: "failed" });
  }

  return { critic, attempts, draft };
}

/** Parks a task as failed with a visible reason (used when a mission throws midway). */
export async function abortMission(admin: Admin, taskId: string, err: unknown, prefix = "Dispatch aborted") {
  await admin
    .from("task_queue")
    .update({ status: "failed", critic_passed: false, critic_notes: `${prefix}: ${errorMessage(err)}` })
    .eq("id", taskId);
}
