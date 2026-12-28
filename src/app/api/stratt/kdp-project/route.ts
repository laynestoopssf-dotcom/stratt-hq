import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createKdpProject, kdpProjectSchema } from "@/lib/kdp/promote";

export const maxDuration = 60;

/** Opens a KDP Book Studio project from an approved pack mission (idempotent) or a direct concept. */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const body = kdpProjectSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError(400, "invalid_request", z.prettifyError(body.error));

  try {
    return NextResponse.json(await createKdpProject(createSupabaseAdminClient(), body.data));
  } catch (err) {
    return errorResponse(err);
  }
}
