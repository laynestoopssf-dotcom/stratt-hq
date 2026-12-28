import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import type { HeyGenRenderConfig } from "@/lib/heygen/config";
import { queueRenderTicket, serverRenderConfig } from "@/lib/heygen/render";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const bodySchema = z.object({ task_id: z.uuid() });

/** Effective Bearded Agent look, voice, and engine (code defaults + HEYGEN_DEFAULT_* overrides). Non-secret ids only. */
export async function GET() {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;
  return NextResponse.json(serverRenderConfig() satisfies HeyGenRenderConfig, { headers: { "Cache-Control": "no-store" } });
}

/** Queues (or reuses) the dev_handoffs HeyGen render ticket for a Critic-passed Bearded Agent reel. No credits are spent here. */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError(400, "invalid_request", z.prettifyError(body.error));

  try {
    const result = await queueRenderTicket(createSupabaseAdminClient(), body.data.task_id);
    return NextResponse.json(result, { status: result.created ? 201 : 200, headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err);
  }
}
