import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ORCHESTRATOR_MODEL, generateJson, usageOf, type GeminiUsage } from "@/lib/gemini/client";
import { recordAgentRun } from "@/lib/stratt/ledger";
import type { Database } from "@/types/database";
import { KDP_BUCKET, thumbPathFor } from "./storage";
import type { PlateSeed } from "./metadata";

type Admin = SupabaseClient<Database>;

export const PLATE_STYLE = `STYLE (mandatory): pure black-and-white coloring-book line art. Crisp, bold, uniform black outlines on a pure white (#FFFFFF) background. No grayscale, no shading, no gradients, no hatching, no color fills. No text, letters, numbers, signatures, borders, or watermarks. Every shape is closed so a child can color inside it. Large simple shapes and friendly cute characters for ages 3-6, generous white space, subject kept inside the central 85% of the page.`;

export function platePrompt({ theme, prompt, note }: { theme: string; prompt: string; note?: string | null }) {
  return [
    "Create one children's coloring book page, portrait, for an 8.5 x 11 inch printed book.",
    PLATE_STYLE,
    theme && `Book theme: ${theme}`,
    `This page: ${prompt}`,
    note && `Art director's revision note (apply it): ${note}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function coverPrompt({ title, brief, theme, note }: { title: string; brief: string; theme: string; note?: string | null }) {
  return [
    `Create the FRONT COVER illustration for a children's coloring book titled "${title}", portrait.`,
    "Vibrant, cheerful, kid-friendly full-color digital illustration with bold shapes and soft saturated colors that appeal to parents and kids aged 3-8.",
    "Keep the top 30% calm and uncluttered (simple sky or background) for a title band added later, and keep the bottom 10% simple for the author name.",
    "Do NOT draw any text, letters, title, logos, or watermarks.",
    "Full bleed: the artwork runs to every edge of the canvas, with no border, frame, mat, or white margin.",
    brief && `Art brief: ${brief}`,
    theme && `Theme: ${theme}`,
    note && `Art director's revision note (apply it): ${note}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Best effort: a 360px JPEG thumbnail for the contact sheet. Skipped (full image used) if sharp is unavailable. */
export async function uploadWithThumb(admin: Admin, path: string, bytes: Buffer, contentType: string) {
  const { error } = await admin.storage.from(KDP_BUCKET).upload(path, bytes, { contentType, upsert: false });
  if (error) throw new Error(`Storage upload failed: ${error.message}`);
  try {
    const sharp = (await import("sharp")).default;
    const thumb = await sharp(bytes).resize({ width: 360, withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
    await admin.storage.from(KDP_BUCKET).upload(thumbPathFor(path), thumb, { contentType: "image/jpeg", upsert: true });
  } catch (err) {
    console.warn("[kdp] thumbnail skipped:", err instanceof Error ? err.message : err);
  }
}

export async function removeAsset(admin: Admin, path: string | null) {
  if (!path) return;
  await admin.storage.from(KDP_BUCKET).remove([path, thumbPathFor(path)]);
}

export async function littleBlueberrySupervisorId(admin: Admin) {
  const { data } = await admin
    .from("agent_cards")
    .select("id")
    .eq("workspace_id", "little_blueberry")
    .eq("role", "supervisor")
    .maybeSingle();
  return data?.id ?? null;
}

const manifestSchema = z.object({
  theme: z.string(),
  cover_prompt: z.string(),
  plates: z.array(z.object({ caption: z.string().min(1), prompt: z.string().min(1) })).min(1),
});

/**
 * Tops a plate manifest up to `count` prompts (keeping the playbook's own plates first) and writes a cover prompt
 * when none exists. One text call, logged to agent_runs as the Little Blueberry Supervisor.
 */
export async function expandManifest(
  admin: Admin,
  input: { title: string; theme: string; coverBrief: string; seeds: PlateSeed[]; count: number; taskId: string | null },
): Promise<{ theme: string; coverPrompt: string; plates: PlateSeed[] }> {
  const needed = Math.max(0, input.count - input.seeds.length);
  if (needed === 0 && input.coverBrief && input.theme) {
    return { theme: input.theme, coverPrompt: input.coverBrief, plates: input.seeds.slice(0, input.count) };
  }

  const supervisorId = await littleBlueberrySupervisorId(admin);
  const ledger = { workspace_id: "little_blueberry", agent_card_id: supervisorId, task_id: input.taskId, run_type: "drafting" } as const;
  let usage: GeminiUsage;
  let manifest: z.infer<typeof manifestSchema>;
  try {
    ({ data: manifest, usage } = await generateJson({
      model: ORCHESTRATOR_MODEL,
      system: `You are the Little Blueberry Autonomous KDP Production Lead. You write illustration prompt manifests for single-sided children's coloring books (ages 3-6). Each plate is ONE clear, cute subject with a simple scene, suitable for thick black outline art with no text. Never repeat a subject. Never reference trademarked characters.`,
      prompt: `Book: "${input.title}"
Theme: ${input.theme || "(derive a cohesive theme from the title)"}
Cover brief: ${input.coverBrief || "(write one)"}
Existing plates (keep these, do not repeat them):
${input.seeds.map((seed, index) => `${index + 1}. ${seed.caption}`).join("\n") || "(none)"}

Return:
- theme: one sentence describing the book's cohesive visual theme.
- cover_prompt: the cover art brief (reuse the given brief if present, tightened).
- plates: exactly ${needed || 1} NEW plates continuing the book. caption = 2-6 word subject; prompt = one sentence describing the subject, pose, and a simple background.`,
      jsonSchema: {
        type: "object",
        properties: {
          theme: { type: "string" },
          cover_prompt: { type: "string" },
          plates: {
            type: "array",
            minItems: needed || 1,
            maxItems: needed || 1,
            items: {
              type: "object",
              properties: { caption: { type: "string" }, prompt: { type: "string" } },
              required: ["caption", "prompt"],
            },
          },
        },
        required: ["theme", "cover_prompt", "plates"],
        propertyOrdering: ["theme", "cover_prompt", "plates"],
      },
      schema: manifestSchema,
      temperature: 0.8,
    }));
  } catch (err) {
    const spent = usageOf(err);
    if (spent) await recordAgentRun(admin, { ...ledger, usage: spent, passed: false, summary: "Plate manifest output unusable" });
    throw err;
  }

  const plates = [...input.seeds, ...(needed ? manifest.plates : [])].slice(0, input.count);
  // Pad defensively if the model returned fewer plates than requested.
  for (let n = plates.length; n < input.count; n++) {
    const base = plates[n % Math.max(1, plates.length)] ?? { caption: input.title, prompt: input.theme || input.title };
    plates.push({ caption: `${base.caption} (variation)`, prompt: `${base.prompt} A new pose and a different simple background.` });
  }

  await recordAgentRun(admin, {
    ...ledger,
    usage,
    summary: `Plate manifest for "${input.title}": ${input.seeds.length} from playbook + ${plates.length - input.seeds.length} generated`,
  });
  return {
    theme: input.theme || manifest.theme,
    coverPrompt: input.coverBrief || manifest.cover_prompt,
    plates,
  };
}
