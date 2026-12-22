import "server-only";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ORCHESTRATOR_MODEL, generateJson } from "@/lib/gemini/client";
import { StrattError } from "@/lib/api/errors";
import { SPEC_PREFIX } from "@/lib/qRelay";
import type { Database, Enums, Tables } from "@/types/database";

type Admin = SupabaseClient<Database>;

const REPO_ROOTS = ["src", "skills", "supabase/migrations", "docs"];

/** Repo file index so Gemini scopes Q-SPECs to real paths. Empty when sources are not on disk (serverless). */
async function repoFileIndex(): Promise<string[]> {
  const files: string[] = [];
  for (const root of REPO_ROOTS) {
    try {
      const dir = path.join(/*turbopackIgnore: true*/ process.cwd(), root);
      const entries = await readdir(/*turbopackIgnore: true*/ dir, { recursive: true, withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile()) files.push(path.relative(process.cwd(), path.join(entry.parentPath, entry.name)));
      }
    } catch {
      // Source tree not available in this runtime.
    }
  }
  return files.sort();
}

const specSchema = z.object({
  brief: z.string().min(20).max(4000),
  target_files: z.array(z.string().min(1).max(200)).min(1).max(12),
  acceptance_criteria: z.array(z.string().min(3).max(400)).min(2).max(8),
});

const SPEC_JSON_SCHEMA = {
  type: "object",
  properties: {
    brief: {
      type: "string",
      description: "3-6 sentences: what to build, why, and the constraints Q must respect.",
    },
    target_files: {
      type: "array",
      items: { type: "string" },
      description: "Repo-relative paths Q may create or modify. Smallest set that delivers the change.",
    },
    acceptance_criteria: {
      type: "array",
      items: { type: "string" },
      description: "Independently verifiable checks, each starting with a verb.",
    },
  },
  required: ["brief", "target_files", "acceptance_criteria"],
  propertyOrdering: ["brief", "target_files", "acceptance_criteria"],
};

/** Stratt Core turns a natural-language request (and optional Mission Board task) into a file-scoped Q-SPEC. */
export async function generateQSpec(input: {
  workspace: Tables<"workspaces">;
  prompt: string;
  sourceTask: Tables<"task_queue"> | null;
}) {
  const files = await repoFileIndex();
  const system = `You are Stratt Core, writing a Q-SPEC engineering ticket for Q, the Cursor coding agent working in the stratt-hq repository (Next.js 16 App Router + TypeScript in src/, Tailwind 4, Supabase with RLS + Realtime, @google/genai, zod).

Rules Q must never break, restate any that apply in the brief:
- stratt-hq is a standalone control plane: never connect to external SaaS production databases or insurance carrier systems.
- Every table is isolated by workspace_id; new tables need RLS via is_stratt_owner() and explicit grants.
- stoops_spokane is a HARD AIR-GAP: never store policyholder PII or carrier/quote data.
- Service-role keys and webhook secrets stay server-only.

Scope tightly: list only the files the change needs. Prefer existing paths from the index; new files must sit in an existing directory and follow its naming. Acceptance criteria must be testable (commands, UI behavior, API responses).`;

  const prompt = `Target vault: ${input.workspace.display_name} (${input.workspace.id})${input.workspace.air_gapped ? " [AIR-GAPPED]" : ""}

Request from Layne:
${input.prompt}
${
  input.sourceTask
    ? `
Source Mission Board task:
- title: ${input.sourceTask.title}
- skill: ${input.sourceTask.skill_name}
- status: ${input.sourceTask.status}
- draft_payload: ${JSON.stringify(input.sourceTask.draft_payload).slice(0, 3000)}`
    : ""
}

Repository file index:
${files.length ? files.join("\n") : "(unavailable in this runtime; infer conventional Next.js src/ paths)"}`;

  return generateJson<z.infer<typeof specSchema>>({
    model: ORCHESTRATOR_MODEL,
    system,
    prompt,
    jsonSchema: SPEC_JSON_SCHEMA,
    schema: specSchema,
    temperature: 0.3,
  });
}

/** Next sequential code for the vault, e.g. Q-SPEC-BA-002. */
export async function nextSpecCode(admin: Admin, workspaceId: Enums<"workspace_slug">) {
  const prefix = `Q-SPEC-${SPEC_PREFIX[workspaceId]}-`;
  const { data, error } = await admin
    .from("dev_handoffs")
    .select("spec_code")
    .eq("workspace_id", workspaceId)
    .like("spec_code", `${prefix}%`);
  if (error) throw new StrattError("handoff_lookup_failed", error.message, 500);
  const highest = Math.max(0, ...data.map((row) => Number(row.spec_code.slice(prefix.length)) || 0));
  return `${prefix}${String(highest + 1).padStart(3, "0")}`;
}
