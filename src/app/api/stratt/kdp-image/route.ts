import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { StrattError, apiError, errorResponse } from "@/lib/api/errors";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { GeminiError, usageOf } from "@/lib/gemini/client";
import { generateImage } from "@/lib/gemini/image";
import { coverPrompt, littleBlueberrySupervisorId, platePrompt, removeAsset, uploadWithThumb } from "@/lib/kdp/server";
import { readMetadata } from "@/lib/kdp/metadata";
import { coverAssetPath, plateAssetPath } from "@/lib/kdp/storage";
import { recordAgentRun } from "@/lib/stratt/ledger";

export const maxDuration = 60;

const imageSchema = z.object({
  project_id: z.uuid(),
  target: z.union([z.literal("cover"), z.number().int().min(1).max(120)]),
  note: z.string().trim().max(500).optional(),
});

/**
 * Gate 1 art generation: one coloring plate (pure black line art on white) or the full-color cover per call.
 * The image lands in the private kdp-assets bucket and waits for Layne's approval in the contact sheet.
 */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const body = imageSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError(400, "invalid_request", z.prettifyError(body.error));
  const { project_id: projectId, target, note } = body.data;

  const admin = createSupabaseAdminClient();
  const { data: project, error } = await admin.from("kdp_book_projects").select("*").eq("id", projectId).maybeSingle();
  if (error) return apiError(500, "project_lookup_failed", error.message);
  if (!project) return apiError(404, "project_not_found", "KDP project not found.");
  const metadata = readMetadata(project.kdp_metadata);

  const plate =
    target === "cover"
      ? null
      : (await admin.from("kdp_book_plates").select("*").eq("project_id", projectId).eq("plate_number", target).maybeSingle()).data;
  if (target !== "cover" && !plate) return apiError(404, "plate_not_found", `Plate ${target} does not exist.`);

  const prompt = plate
    ? platePrompt({ theme: metadata.theme, prompt: plate.prompt, note })
    : coverPrompt({ title: project.title, brief: project.cover_prompt ?? metadata.cover_brief, theme: metadata.theme, note });

  if (plate) {
    await admin.from("kdp_book_plates").update({ status: "generating", revision_note: note ?? plate.revision_note }).eq("id", plate.id);
  }

  const supervisorId = await littleBlueberrySupervisorId(admin);
  const label = plate ? `plate ${plate.plate_number}` : "cover";
  const ledger = { workspace_id: "little_blueberry", agent_card_id: supervisorId, run_type: "image_generation" } as const;

  try {
    const image = await generateImage({ prompt, aspectRatio: "3:4" });
    const path = plate
      ? plateAssetPath(projectId, plate.plate_number, image.mimeType, "ai")
      : coverAssetPath(projectId, image.mimeType, "ai");
    await uploadWithThumb(admin, path, image.bytes, image.mimeType);

    await recordAgentRun(admin, {
      ...ledger,
      usage: image.usage,
      summary: `KDP ${label} for "${project.title}"${note ? " (revision)" : ""}`,
    });

    if (plate) {
      const { error: updateError } = await admin
        .from("kdp_book_plates")
        .update({ storage_path: path, status: "awaiting_layne" })
        .eq("id", plate.id);
      if (updateError) throw new StrattError("plate_update_failed", updateError.message, 500);
      await removeAsset(admin, plate.storage_path);
    } else {
      const { error: updateError } = await admin
        .from("kdp_book_projects")
        .update({ cover_storage_path: path, cover_approved: false, kdp_metadata: { ...metadata, image_model: image.usage.model } })
        .eq("id", projectId);
      if (updateError) throw new StrattError("cover_update_failed", updateError.message, 500);
      await removeAsset(admin, project.cover_storage_path);
    }

    return NextResponse.json({
      target,
      storage_path: path,
      model: image.usage.model,
      estimated_cost_usd: image.usage.estimated_cost_usd,
      duration_ms: image.usage.duration_ms,
    });
  } catch (err) {
    if (plate) await admin.from("kdp_book_plates").update({ status: plate.status }).eq("id", plate.id);
    const spent = usageOf(err);
    if (spent) await recordAgentRun(admin, { ...ledger, usage: spent, passed: false, summary: `KDP ${label} failed` });
    if (err instanceof GeminiError && err.code === "gemini_billing_required") {
      return apiError(
        402,
        "image_billing_required",
        "Image generation needs a billing-enabled Gemini key. Upload PNG/JPG art into the plate slots instead.",
      );
    }
    return errorResponse(err);
  }
}
