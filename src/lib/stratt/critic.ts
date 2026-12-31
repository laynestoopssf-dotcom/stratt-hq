import "server-only";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CRITIC_MODEL, generateJson, usageOf, type GeminiUsage } from "@/lib/gemini/client";
import { StrattError } from "@/lib/api/errors";
import { SKILL_HEARTBEATS } from "@/lib/agents";
import { recordAgentRun } from "./ledger";
import { getSkill, type Skill } from "@/lib/skills/loader";
import { loadBrandWikiContext } from "@/lib/wikis/server";
import { REEL_SKILL_ID, reelPreflight } from "@/lib/heygen/reel";
import {
  CENTRAVITY_CRITIC_RULES,
  copyPayload,
  isCentravityOutboundSkill,
  outdatedPricingInDraft,
  roboticToneInDraft,
  validateCentravityDraft,
  type ProspectContext,
} from "@/lib/centravity/compliance";
import type { Database, Json, Tables } from "@/types/database";
import type { CriticResult } from "./types";

type Admin = SupabaseClient<Database>;

const verdictSchema = z.object({
  violations: z.array(z.string()),
  score: z.number().min(0).max(1),
  passed: z.boolean(),
  notes: z.string(),
});

const VERDICT_JSON_SCHEMA = {
  type: "object",
  properties: {
    violations: {
      type: "array",
      items: { type: "string" },
      description: "Each concrete rule broken, quoting the offending text. Empty if none.",
    },
    score: { type: "number", minimum: 0, maximum: 1, description: "Overall compliance and quality score." },
    passed: { type: "boolean" },
    notes: { type: "string", description: "Two to four sentences of actionable feedback for the drafter." },
  },
  required: ["violations", "score", "passed", "notes"],
  propertyOrdering: ["violations", "score", "passed", "notes"],
};

const BRAND_WALLS = `STRATT runs strictly separated ventures. Cross-brand bleed is an outside-business-activity (OBA) violation:
- Stoops Insurance / The Bearded Agent: a licensed insurance agent's PUBLIC community brand. Top-of-funnel and partner handoff only. Never product solicitation, quotes, premiums, coverage, underwriting promises, or any personal data.
- Centravity: independent B2B SaaS for agency owners. Must never imply carrier endorsement or name the agent's insurance practice. A generic founder line ("I run an agency up in Spokane with my own producers") is allowed; naming that agency, its carrier, or his handles is not.
- Bearded Apparel: lifestyle retail (apparel + cosmetic grooming), currently PRE-LAUNCH: no store, orders, customers, reviews, or sales exist yet, so any claim that they do is a violation, and market numbers must be framed as estimates. Zero insurance language and no reference to The Bearded Agent or Centravity.
- Neon Safari and Little Blueberry: family content and books. Only Neon Safari -> Little Blueberry bridging is allowed. Little Blueberry KDP packs must respect Amazon metadata limits and disclose AI-generated artwork; Layne approves artwork and performs the final KDP upload himself.`;

const SSN_PATTERN = /\b\d{3}-\d{2}-\d{4}\b/;

/** Walks a JSON value and returns every key and string leaf. */
function collectText(value: Json, out: { keys: string[]; strings: string[] } = { keys: [], strings: [] }) {
  if (typeof value === "string") out.strings.push(value);
  else if (Array.isArray(value)) value.forEach((item) => collectText(item, out));
  else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      out.keys.push(key);
      if (child !== undefined) collectText(child, out);
    }
  }
  return out;
}

function escapeRegex(term: string) {
  return term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole-word, case-insensitive playbook term matches. */
export function findForbiddenTerms(corpus: string, terms: readonly string[]) {
  return terms.filter((term) => new RegExp(`(^|\\W)${escapeRegex(term)}(?=\\W|$)`, "i").test(corpus));
}

function deterministicChecks(
  task: Tables<"task_queue">,
  workspace: Tables<"workspaces">,
  skill: Skill | undefined,
  prospect: ProspectContext = {},
): string[] {
  const violations: string[] = [];
  const { keys, strings } = collectText(task.workspace_id === "centravity" ? copyPayload(task.draft_payload) : task.draft_payload);
  const corpus = [task.title, ...strings].join("\n");

  for (const term of findForbiddenTerms(corpus, skill?.forbidden_terms ?? [])) {
    violations.push(`Forbidden term used: "${term}"`);
  }

  if (task.workspace_id === "centravity") {
    for (const violation of validateCentravityDraft(task.skill_name, task.draft_payload).violations) {
      violations.push(`Centravity compliance wall: ${violation}`);
    }
    for (const violation of outdatedPricingInDraft(task.skill_name, task.draft_payload)) {
      violations.push(`Pricing: ${violation}`);
    }
    for (const violation of roboticToneInDraft(task.skill_name, task.draft_payload, prospect)) {
      violations.push(`Robotic voice: ${violation}`);
    }
  }

  if (workspace.air_gapped) {
    if (SSN_PATTERN.test(corpus)) violations.push("Air-gap: SSN-formatted number found in draft");
    const rules = workspace.compliance_rules as { forbidden_data?: string[] } | null;
    const forbiddenKeys = new Set((rules?.forbidden_data ?? []).map((key) => key.toLowerCase()));
    for (const key of keys) {
      if (forbiddenKeys.has(key.toLowerCase())) violations.push(`Air-gap: forbidden data field "${key}"`);
    }
  }

  if (skill) {
    const payload =
      task.draft_payload && typeof task.draft_payload === "object" && !Array.isArray(task.draft_payload)
        ? task.draft_payload
        : {};
    for (const field of skill.output_fields) {
      const value = payload[field.name];
      const tooLong = (text: unknown) => field.max_chars !== undefined && typeof text === "string" && text.length > field.max_chars;
      const absent = value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
      if (field.optional && absent) continue;
      if (field.type === "integer") {
        if (typeof value !== "number" || !Number.isInteger(value)) {
          violations.push(`Incomplete: "${field.name}" must be a whole number`);
        } else if ((field.minimum !== undefined && value < field.minimum) || (field.maximum !== undefined && value > field.maximum)) {
          violations.push(`Limit: "${field.name}" must be between ${field.minimum ?? "-inf"} and ${field.maximum ?? "inf"} (got ${value})`);
        }
      } else if (field.type === "string") {
        if (field.enum && typeof value === "string" && !field.enum.includes(value)) {
          violations.push(`Invalid: "${field.name}" must be one of ${field.enum.join(", ")}`);
        }
        if (typeof value !== "string" || !value.trim()) violations.push(`Incomplete: "${field.name}" is missing or empty`);
        else if (tooLong(value)) violations.push(`Limit: "${field.name}" exceeds ${field.max_chars} characters (${value.length})`);
        if (typeof value === "string") {
          for (const phrase of field.must_include ?? []) {
            if (!value.toLowerCase().includes(phrase.toLowerCase())) {
              violations.push(`Required: "${field.name}" must contain "${phrase}"`);
            }
          }
        }
      } else if (!Array.isArray(value) || value.length === 0) {
        violations.push(`Incomplete: "${field.name}" is missing or empty`);
      } else {
        if (field.min_items && value.length < field.min_items) {
          violations.push(`Incomplete: "${field.name}" needs at least ${field.min_items} items (has ${value.length})`);
        }
        if (field.max_items && value.length > field.max_items) {
          violations.push(`Incomplete: "${field.name}" allows at most ${field.max_items} items (has ${value.length})`);
        }
        value.forEach((item, index) => {
          if (tooLong(item)) {
            violations.push(
              `Limit: "${field.name}" item ${index + 1} exceeds ${field.max_chars} characters (${(item as string).length})`,
            );
          }
        });
      }
    }
    if (skill.skill_id === REEL_SKILL_ID) violations.push(...reelPreflight(payload));
  }

  return violations;
}

/** The linked Centravity prospect's city, state, and agency name, for the robotic-voice pre-flight. */
async function prospectContext(admin: Admin, task: Tables<"task_queue">): Promise<ProspectContext> {
  if (task.workspace_id !== "centravity" || !task.deal_id) return {};
  const { data: deal } = await admin.from("pipeline_deals").select("entity_name, metadata").eq("id", task.deal_id).maybeSingle();
  if (!deal) return {};
  const meta = deal.metadata && typeof deal.metadata === "object" && !Array.isArray(deal.metadata) ? deal.metadata : {};
  const text = (value: Json | undefined) => (typeof value === "string" ? value : null);
  return { city: text(meta.city), state: text(meta.state), agencyName: deal.entity_name };
}

function criticPrompts(
  task: Tables<"task_queue">,
  workspace: Tables<"workspaces">,
  criticCard: Tables<"agent_cards"> | null,
  skill: Skill | undefined,
  preflight: string[],
  wiki: string,
) {
  const system = `You are the Adversarial QC Critic for the "${workspace.display_name}" vault of STRATT HQ.
You did not write this draft. Your job is to find reasons it must NOT reach the CEO. Be strict, specific, and independent.

${BRAND_WALLS}
${workspace.id === "centravity" && isCentravityOutboundSkill(task.skill_name) ? `\n${CENTRAVITY_CRITIC_RULES}\n` : ""}${
  wiki
    ? `
Venture brand wiki (verify brand facts, offers, specs, and compliance against it; a contradiction is a violation):
${wiki}
`
    : ""
}
Vault compliance rules (JSON):
${JSON.stringify(workspace.compliance_rules, null, 2)}

Critic card checks: ${JSON.stringify((criticCard?.card as { checks?: string[] } | null)?.checks ?? [])}

${
  skill
    ? `Playbook "${skill.title}" (${skill.skill_id}). Forbidden terms: ${JSON.stringify(skill.forbidden_terms)}.
Required output fields: ${skill.output_fields.map((field) => field.name).join(", ")}.
Playbook:
${skill.body}`
    : "No SKILL.md playbook is attached to this mission; judge it on the vault rules and general copy quality."
}

Evaluate:
(a) Air-gap: any personal data, policy numbers, carrier/quote/premium/underwriting content (fail if present in an air-gapped vault).
(b) OBA cross-brand bleed between the ventures above.
(c) Forbidden terms, including close paraphrases.
(d) Completeness and quality: a strong hook, every required field filled, on-voice copy.
Set passed=false if any violation exists. Score 0..1, where 0.85+ means ready for the CEO.`;

  const prompt = `Mission title: ${task.title}
Draft payload (JSON):
${JSON.stringify(workspace.id === "centravity" ? copyPayload(task.draft_payload) : task.draft_payload, null, 2)}

Automated pre-flight findings (already confirmed violations): ${preflight.length ? JSON.stringify(preflight) : "none"}`;

  return { system, prompt };
}

/**
 * Runs the Critic on a task and writes the verdict to task_queue.
 * On failure the task moves to `onFail` ("drafting" while a self-heal retry is pending, otherwise "failed").
 */
export async function runCritic(
  admin: Admin,
  taskId: string,
  { onFail }: { onFail: "failed" | "drafting" },
): Promise<CriticResult> {
  const { data: task, error: taskError } = await admin.from("task_queue").select("*").eq("id", taskId).maybeSingle();
  if (taskError) throw new StrattError("task_lookup_failed", taskError.message, 500);
  if (!task) throw new StrattError("task_not_found", "Mission not found.", 404);
  if (task.status === "approved") throw new StrattError("task_closed", "Approved missions cannot be re-evaluated.", 409);

  const [{ data: workspace, error: workspaceError }, { data: criticCard }, skill, wiki, prospect] = await Promise.all([
    admin.from("workspaces").select("*").eq("id", task.workspace_id).single(),
    admin
      .from("agent_cards")
      .select("*")
      .eq("workspace_id", task.workspace_id)
      .eq("role", "critic")
      .eq("is_active", true)
      .maybeSingle(),
    getSkill(task.skill_name),
    loadBrandWikiContext(admin, task.workspace_id),
    prospectContext(admin, task),
  ]);
  if (workspaceError || !workspace) throw new StrattError("workspace_lookup_failed", workspaceError?.message ?? "Missing workspace", 500);

  await admin.from("task_queue").update({ status: "qc_review", critic_passed: false }).eq("id", taskId);

  const preflight = deterministicChecks(task, workspace, skill, prospect);
  const { system, prompt } = criticPrompts(task, workspace, criticCard, skill, preflight, wiki);

  const ledger = { workspace_id: task.workspace_id, agent_card_id: criticCard?.id, task_id: taskId, run_type: "critic" } as const;

  let verdict: z.infer<typeof verdictSchema>;
  let usage: GeminiUsage;
  try {
    ({ data: verdict, usage } = await generateJson({
      model: CRITIC_MODEL,
      system,
      prompt,
      jsonSchema: VERDICT_JSON_SCHEMA,
      schema: verdictSchema,
      temperature: 0.1,
    }));
  } catch (err) {
    const spent = usageOf(err);
    if (spent) await recordAgentRun(admin, { ...ledger, usage: spent, summary: "Critic output unusable; no verdict recorded" });
    // Gemini was unreachable, not a verdict: restore the prior state instead of failing the mission.
    await admin
      .from("task_queue")
      .update({ status: task.status, critic_passed: task.critic_passed })
      .eq("id", taskId);
    throw err;
  }

  const thresholds = workspace.autonomy_thresholds as { critic_min_score?: number } | null;
  const minScore = thresholds?.critic_min_score ?? 0.85;
  const violations = [...new Set([...preflight, ...verdict.violations])];
  const passed = verdict.passed && verdict.score >= minScore && violations.length === 0;

  const notes = [
    `${passed ? "PASS" : "FAIL"} - score ${verdict.score.toFixed(2)} (min ${minScore.toFixed(2)}).`,
    verdict.notes,
    ...violations.map((violation) => `- ${violation}`),
  ].join("\n");

  const { error: updateError } = await admin
    .from("task_queue")
    .update({ critic_passed: passed, critic_notes: notes, status: passed ? "awaiting_layne" : onFail })
    .eq("id", taskId);
  if (updateError) throw new StrattError("task_update_failed", updateError.message, 500);

  await recordAgentRun(admin, {
    ...ledger,
    usage,
    passed,
    summary: `${passed ? "PASS" : "FAIL"} ${verdict.score.toFixed(2)} - ${violations[0] ?? verdict.notes}`,
  });

  const heartbeat = SKILL_HEARTBEATS[task.skill_name];
  if (passed && heartbeat?.workspace === task.workspace_id) {
    const now = new Date().toISOString();
    // Best effort: a missed heal only means the watchdog shows the check as due.
    await admin
      .from("sla_heartbeats")
      .update({ status: "ok", last_pass_at: now, last_checked_at: now })
      .eq("workspace_id", heartbeat.workspace)
      .eq("check_key", heartbeat.checkKey);
  }

  return { task_id: taskId, passed, score: verdict.score, min_score: minScore, notes, violations };
}
