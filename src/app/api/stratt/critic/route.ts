import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import { isGeminiConfigured } from "@/lib/gemini/client";
import { criticRequestSchema } from "@/lib/schemas/directive";
import { runCritic } from "@/lib/stratt/critic";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const body = criticRequestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError(400, "invalid_request", z.prettifyError(body.error));

  if (!isGeminiConfigured()) {
    return apiError(503, "gemini_not_configured", "GEMINI_API_KEY is not set in .env.local.");
  }

  try {
    const result = await runCritic(createSupabaseAdminClient(), body.data.task_id, { onFail: "failed" });
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
