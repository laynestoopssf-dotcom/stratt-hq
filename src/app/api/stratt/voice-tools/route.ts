import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import { executeServerTool } from "@/lib/live/serverTools";
import { voiceToolRequestSchema, type VoiceToolResponse } from "@/lib/live/shared";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** KDP promotion expands a 48-plate manifest; outreach sends wait on Resend. */
export const maxDuration = 60;

/**
 * POST /api/stratt/voice-tools { tool, args } -> runs one Boardroom Call write/recall tool for the signed-in
 * owner. Writes go through the service-role client only after requireOwner(); recall runs on the owner's
 * session so search_stratt_memory's is_stratt_owner() gate applies.
 */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const parsed = voiceToolRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", z.prettifyError(parsed.error));

  try {
    const result = await executeServerTool(parsed.data.tool, parsed.data.args, {
      admin: createSupabaseAdminClient(),
      owner: await createSupabaseServerClient(),
    });
    return NextResponse.json(result satisfies VoiceToolResponse, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err);
  }
}
