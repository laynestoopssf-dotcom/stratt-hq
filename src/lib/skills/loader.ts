import "server-only";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { Constants } from "@/types/database";

const outputFieldSchema = z
  .object({
    name: z.string().regex(/^[a-z0-9_]+$/),
    type: z.enum(["string", "string[]", "integer"]),
    description: z.string().min(1),
    min_items: z.number().int().positive().optional(),
    max_items: z.number().int().positive().optional(),
    /** Per-string limit (each item for string[]), enforced by the Critic's pre-flight. */
    max_chars: z.number().int().positive().optional(),
    /** Literal phrases (case-insensitive) the field must contain, enforced by the Critic's pre-flight. */
    must_include: z.array(z.string().min(1)).optional(),
    /** Allowed values for a string field. */
    enum: z.array(z.string().min(1)).min(2).optional(),
    /** Inclusive bounds for an integer field. */
    minimum: z.number().int().optional(),
    maximum: z.number().int().optional(),
    /** May be omitted or empty; still validated when present. */
    optional: z.boolean().default(false),
  })
  .refine((field) => !field.enum || field.type === "string", { message: "enum is only valid on string fields" })
  .refine((field) => (field.minimum === undefined && field.maximum === undefined) || field.type === "integer", {
    message: "minimum/maximum are only valid on integer fields",
  });

const frontmatterSchema = z.object({
  skill_id: z.string().regex(/^[a-z0-9_]+$/),
  workspace_id: z.enum(Constants.public.Enums.workspace_slug),
  title: z.string().min(1),
  description: z.string().min(1),
  default_directive: z.string().min(3),
  forbidden_terms: z.array(z.string().min(1)).default([]),
  output_fields: z.array(outputFieldSchema).min(1),
});

export type SkillOutputField = z.infer<typeof outputFieldSchema>;

export type Skill = z.infer<typeof frontmatterSchema> & {
  body: string;
  file: string;
};

export type SkillSummary = Pick<
  Skill,
  "skill_id" | "workspace_id" | "title" | "description" | "default_directive"
>;

const SKILLS_DIR = path.join(process.cwd(), "skills");
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

export async function loadSkills(): Promise<Skill[]> {
  const skills: Skill[] = [];

  for (const workspace of Constants.public.Enums.workspace_slug) {
    let files: string[];
    try {
      files = (await readdir(path.join(SKILLS_DIR, workspace))).filter((file) => file.endsWith(".md"));
    } catch {
      continue;
    }

    for (const file of files.sort()) {
      const relative = `skills/${workspace}/${file}`;
      const raw = await readFile(path.join(SKILLS_DIR, workspace, file), "utf8");
      const match = FRONTMATTER.exec(raw);
      if (!match) throw new Error(`${relative}: missing frontmatter`);

      let frontmatter: unknown;
      try {
        frontmatter = parse(match[1]);
      } catch (err) {
        throw new Error(`${relative}: invalid YAML frontmatter (quote values that contain ": "). ${err instanceof Error ? err.message : err}`);
      }
      const parsed = frontmatterSchema.safeParse(frontmatter);
      if (!parsed.success) {
        throw new Error(`${relative}: ${z.prettifyError(parsed.error)}`);
      }
      if (parsed.data.workspace_id !== workspace) {
        throw new Error(`${relative}: workspace_id must be "${workspace}"`);
      }
      skills.push({ ...parsed.data, body: match[2].trim(), file: relative });
    }
  }

  const seen = new Set<string>();
  for (const skill of skills) {
    if (seen.has(skill.skill_id)) throw new Error(`Duplicate skill_id "${skill.skill_id}"`);
    seen.add(skill.skill_id);
  }

  return skills;
}

export async function getSkill(skillId: string): Promise<Skill | undefined> {
  return (await loadSkills()).find((skill) => skill.skill_id === skillId);
}

export function toSkillSummary(skill: Skill): SkillSummary {
  const { skill_id, workspace_id, title, description, default_directive } = skill;
  return { skill_id, workspace_id, title, description, default_directive };
}
