import "server-only";
import { z } from "zod";
import { ORCHESTRATOR_MODEL, generateJson, type GeminiUsage } from "@/lib/gemini/client";
import { StrattError } from "@/lib/api/errors";
import type { Skill } from "@/lib/skills/loader";
import type { WorkspaceSlug } from "@/lib/workspaces";

export type RouteDecision = {
  skill: Skill;
  routed_by: "explicit" | "stratt_core";
  reason: string;
  /** Present when Stratt Core called Gemini to decide. */
  usage?: GeminiUsage;
};

type RouteInput = { directive: string; workspace_id?: WorkspaceSlug; skill_id?: string };

/** Stratt Core: picks the vault and SKILL.md playbook for a directive unless the CEO already chose one. */
export async function routeDirective(input: RouteInput, skills: Skill[]): Promise<RouteDecision> {
  if (input.skill_id) {
    const skill = skills.find((candidate) => candidate.skill_id === input.skill_id);
    if (!skill) throw new StrattError("unknown_skill", `No SKILL.md playbook "${input.skill_id}".`);
    if (input.workspace_id && input.workspace_id !== skill.workspace_id) {
      throw new StrattError("skill_workspace_mismatch", `"${skill.skill_id}" belongs to ${skill.workspace_id}.`);
    }
    return { skill, routed_by: "explicit", reason: "Playbook selected by the CEO." };
  }

  const candidates = input.workspace_id
    ? skills.filter((skill) => skill.workspace_id === input.workspace_id)
    : skills;
  if (candidates.length === 0) {
    throw new StrattError("no_skill_for_workspace", `No SKILL.md playbooks in ${input.workspace_id}.`);
  }
  if (candidates.length === 1) {
    return {
      skill: candidates[0],
      routed_by: input.workspace_id ? "explicit" : "stratt_core",
      reason: `Only playbook available${input.workspace_id ? " in the selected vault" : ""}.`,
    };
  }

  const ids = candidates.map((skill) => skill.skill_id);
  const { data: decision, usage } = await generateJson({
    model: ORCHESTRATOR_MODEL,
    temperature: 0,
    system: `You are Stratt Core, the router of a multi-venture command center. Pick the single playbook that best fits the CEO directive. Each venture is isolated; route by subject matter, never by convenience.`,
    prompt: `CEO directive: ${input.directive}

Playbooks:
${candidates
  .map((skill) => `- ${skill.skill_id} [vault: ${skill.workspace_id}] ${skill.title}: ${skill.description}`)
  .join("\n")}`,
    jsonSchema: {
      type: "object",
      properties: {
        skill_id: { type: "string", enum: ids },
        reason: { type: "string", description: "One sentence on why this playbook fits." },
      },
      required: ["skill_id", "reason"],
    },
    schema: z.object({ skill_id: z.enum(ids as [string, ...string[]]), reason: z.string() }),
  });

  const skill = candidates.find((candidate) => candidate.skill_id === decision.skill_id)!;
  return { skill, routed_by: "stratt_core", reason: decision.reason, usage };
}
