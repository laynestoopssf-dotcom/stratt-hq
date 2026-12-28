import "server-only";
import { z } from "zod";
import { StrattError } from "@/lib/api/errors";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { expandManifest } from "./server";
import { parseIllustrationBatch, splitTitle, type KdpMetadata, type PlateSeed } from "./metadata";
import type { PaperType } from "./geometry";

type Admin = ReturnType<typeof createSupabaseAdminClient>;

export const KDP_SKILL = "kdp_book_production_pack";
const DEFAULT_PLATES = 48;

export const kdpProjectSchema = z.union([
  z.object({ task_id: z.uuid() }),
  z.object({
    title: z.string().trim().min(3).max(200),
    concept: z.string().trim().min(10).max(1500),
    plate_count: z.number().int().min(1).max(120).optional(),
  }),
]);
export type KdpProjectInput = z.infer<typeof kdpProjectSchema>;

const packSchema = z.object({
  book_title_and_subtitle: z.string(),
  target_age_and_trim_spec: z.string().default(""),
  cover_wrap_art_brief: z.string().default(""),
  illustration_prompt_batch: z.array(z.string()).default([]),
  kdp_7_backend_keywords: z.array(z.string()).default([]),
  amazon_html_description: z.string().default(""),
  bisac_categories: z.array(z.string()).default([]),
  qr_bonus_page_hook: z.string().default(""),
  kdp_ai_disclosure_checklist: z.array(z.string()).default([]),
});

/** Reads "8.5 x 11 in, 96 pages, white paper, no bleed" style specs; anything missing keeps the KDP defaults. */
function parseTrimSpec(spec: string) {
  const trim = /(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:in|")/i.exec(spec);
  const pages = /(\d{2,3})\s*pages/i.exec(spec);
  const pageCount = pages ? Number(pages[1]) : 96;
  const paper: PaperType = /premium color/i.test(spec)
    ? "premium_color"
    : /standard color/i.test(spec)
      ? "standard_color"
      : /cream/i.test(spec)
        ? "cream"
        : "white";
  return {
    trim_width_in: trim ? Number(trim[1]) : 8.5,
    trim_height_in: trim ? Number(trim[2]) : 11,
    interior_page_count: pageCount >= 24 && pageCount <= 828 && pageCount % 2 === 0 ? pageCount : 96,
    paper_type: paper,
    include_bleed: /\bbleed\b/i.test(spec) && !/no bleed/i.test(spec),
  };
}

/**
 * Creates a KDP Book Studio project with one plate row per illustration slot. Promotion from an approved-pack
 * mission is idempotent (one project per source task); a direct concept creates a fresh project.
 */
export async function createKdpProject(admin: Admin, input: KdpProjectInput): Promise<{ project_id: string; created: boolean }> {
  let title: string;
  let subtitle: string | null = null;
  let theme = "";
  let coverBrief = "";
  let seeds: PlateSeed[] = [];
  let sourceTaskId: string | null = null;
  let qrHeadline: string | null = null;
  let specFields: Partial<ReturnType<typeof parseTrimSpec>> = {};
  let metadata: Partial<KdpMetadata> = {};
  const plateCount = "plate_count" in input && input.plate_count ? input.plate_count : DEFAULT_PLATES;

  if ("task_id" in input) {
    const { data: task, error } = await admin
      .from("task_queue")
      .select("id, workspace_id, skill_name, draft_payload")
      .eq("id", input.task_id)
      .maybeSingle();
    if (error) throw new StrattError("task_lookup_failed", error.message, 500);
    if (!task) throw new StrattError("task_not_found", "Mission not found.", 404);
    if (task.workspace_id !== "little_blueberry" || task.skill_name !== KDP_SKILL) {
      throw new StrattError("not_a_kdp_pack", "Only Little Blueberry KDP production packs can open in the Book Studio.", 400);
    }

    const { data: existing } = await admin.from("kdp_book_projects").select("id").eq("source_task_id", task.id).maybeSingle();
    if (existing) return { project_id: existing.id, created: false };

    const pack = packSchema.safeParse(task.draft_payload);
    if (!pack.success) throw new StrattError("pack_incomplete", "This mission's draft is missing the KDP pack fields.", 422);

    ({ title, subtitle } = splitTitle(pack.data.book_title_and_subtitle));
    const batch = parseIllustrationBatch(pack.data.illustration_prompt_batch);
    theme = batch.theme;
    seeds = batch.plates;
    coverBrief = pack.data.cover_wrap_art_brief;
    sourceTaskId = task.id;
    qrHeadline = pack.data.qr_bonus_page_hook.slice(0, 160) || null;
    specFields = parseTrimSpec(pack.data.target_age_and_trim_spec);
    metadata = {
      keywords: pack.data.kdp_7_backend_keywords,
      description_html: pack.data.amazon_html_description,
      bisac: pack.data.bisac_categories,
      age_and_trim: pack.data.target_age_and_trim_spec,
      ai_checklist: pack.data.kdp_ai_disclosure_checklist,
    };
  } else {
    ({ title, subtitle } = splitTitle(input.title));
    theme = input.concept;
  }

  const manifest = await expandManifest(admin, { title, theme, coverBrief, seeds, count: plateCount, taskId: sourceTaskId });

  const { data: project, error: insertError } = await admin
    .from("kdp_book_projects")
    .insert({
      title,
      subtitle,
      source_task_id: sourceTaskId,
      cover_prompt: manifest.coverPrompt,
      plate_count: plateCount,
      qr_bonus_headline: qrHeadline,
      status: "artwork_review",
      ...specFields,
      kdp_metadata: { ...metadata, theme: manifest.theme, cover_brief: manifest.coverPrompt, ai_images: true, ai_text: false },
    })
    .select("id")
    .single();
  if (insertError) {
    // Lost a double-click race on the unique source_task_id index: return the winner.
    if (insertError.code === "23505" && sourceTaskId) {
      const { data: winner } = await admin.from("kdp_book_projects").select("id").eq("source_task_id", sourceTaskId).single();
      if (winner) return { project_id: winner.id, created: false };
    }
    throw new StrattError("project_create_failed", insertError.message, 500);
  }

  const { error: platesError } = await admin.from("kdp_book_plates").insert(
    manifest.plates.map((plate, index) => ({
      project_id: project.id,
      plate_number: index + 1,
      caption: plate.caption.slice(0, 120),
      prompt: plate.prompt.slice(0, 1000),
    })),
  );
  if (platesError) {
    await admin.from("kdp_book_projects").delete().eq("id", project.id);
    throw new StrattError("plates_create_failed", platesError.message, 500);
  }

  return { project_id: project.id, created: true };
}
