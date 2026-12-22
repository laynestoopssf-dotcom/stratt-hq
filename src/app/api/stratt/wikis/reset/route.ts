import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { loadRepoWikis } from "@/lib/wikis/server";
import { Constants } from "@/types/database";

const resetSchema = z.object({
  workspace_id: z.enum(Constants.public.Enums.workspace_slug),
  /** Omit to restore every repo wiki for the vault. */
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).optional(),
});

/** Restores brand_wikis rows from wiki/<workspace_id>/*.md (the repo default). */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const body = resetSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError(400, "invalid_request", z.prettifyError(body.error));

  try {
    const defaults = (await loadRepoWikis(body.data.workspace_id)).filter(
      (wiki) => !body.data.slug || wiki.slug === body.data.slug,
    );
    if (!defaults.length) return apiError(404, "wiki_not_found", "No repo default exists for that wiki.");

    const { data, error } = await createSupabaseAdminClient()
      .from("brand_wikis")
      .upsert(
        defaults.map((wiki) => ({ ...wiki, is_active: true })),
        { onConflict: "workspace_id,slug" },
      )
      .select();
    if (error) return apiError(500, "wiki_reset_failed", error.message);
    return NextResponse.json({ wikis: data });
  } catch (err) {
    return errorResponse(err);
  }
}
