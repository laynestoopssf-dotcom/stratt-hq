import "server-only";
import { z } from "zod";
import { ORCHESTRATOR_MODEL, generateJson, type GeminiResult } from "@/lib/gemini/client";
import { hasCustomName } from "@/lib/agents";
import type { Skill } from "@/lib/skills/loader";
import type { Tables } from "@/types/database";

export type Draft = Record<string, string | string[]>;

function draftSchemas(skill: Skill) {
  const shape: Record<string, z.ZodType<string | string[]>> = {};
  const properties: Record<string, unknown> = {};

  for (const field of skill.output_fields) {
    const limit =
      (field.max_chars ? ` ${field.type === "string" ? "At most" : "Each item at most"} ${field.max_chars} characters.` : "") +
      (field.must_include?.length ? ` Must contain verbatim: ${field.must_include.map((phrase) => JSON.stringify(phrase)).join(", ")}.` : "");
    if (field.type === "string") {
      shape[field.name] = z.string().min(1);
      properties[field.name] = { type: "string", description: field.description + limit };
    } else {
      shape[field.name] = z.array(z.string().min(1)).min(1);
      properties[field.name] = {
        type: "array",
        items: { type: "string" },
        description: field.description + limit,
        ...(field.min_items ? { minItems: field.min_items } : {}),
        ...(field.max_items ? { maxItems: field.max_items } : {}),
      };
    }
  }

  const names = skill.output_fields.map((field) => field.name);
  return {
    schema: z.object(shape) as z.ZodType<Draft>,
    jsonSchema: { type: "object", properties, required: names, propertyOrdering: names },
  };
}

type DraftInput = {
  skill: Skill;
  workspace: Tables<"workspaces">;
  supervisor: Tables<"agent_cards"> | null;
  directive: string;
  /** The vault's brand wiki (brand_wikis), the source of truth for offers, voice, and specs. */
  wiki: string;
  revision?: { draft: Draft; notes: string; violations: string[] };
};

/** The workspace supervisor executes a SKILL.md playbook and returns its output fields. */
export async function generateDraft({
  skill,
  workspace,
  supervisor,
  directive,
  wiki,
  revision,
}: DraftInput): Promise<GeminiResult<Draft>> {
  const { schema, jsonSchema } = draftSchemas(skill);

  const identity = !supervisor
    ? `the ${workspace.display_name} Supervisor`
    : hasCustomName(supervisor)
      ? `${supervisor.name}, the ${supervisor.role_title},`
      : `the ${supervisor.role_title}`;
  const system = `You are ${identity} inside STRATT HQ.
${supervisor?.description ?? ""}

Execute the playbook below exactly and return only its output fields.
${
  wiki
    ? `
VENTURE BRAND WIKI (source of truth for brand names, offers, voice, specs, and compliance; never contradict it):
${wiki}
`
    : ""
}
PLAYBOOK: ${skill.title}
${skill.body}

Vault compliance rules (JSON):
${JSON.stringify(workspace.compliance_rules, null, 2)}

Never use these terms or close paraphrases: ${JSON.stringify(skill.forbidden_terms)}.
If the CEO directive asks for something the compliance wall forbids, stay inside the wall and deliver the compliant version of the work.`;

  const prompt = revision
    ? `CEO directive: ${directive}

Your previous draft was REJECTED by the Adversarial QC Critic.
Critic notes:
${revision.notes}
Violations to fix: ${JSON.stringify(revision.violations)}

Previous draft (JSON):
${JSON.stringify(revision.draft, null, 2)}

Revise the draft so every violation is resolved, keeping what already worked.`
    : `CEO directive: ${directive}`;

  return generateJson<Draft>({
    model: ORCHESTRATOR_MODEL,
    system,
    prompt,
    jsonSchema,
    schema,
    temperature: revision ? 0.4 : 0.7,
  });
}
