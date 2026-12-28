import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import type { LorrettaConfig, LorrettaHandoffResult } from "@/lib/heygen/lorretta";
import { lorrettaConfig, sendLorrettaHandoff } from "@/lib/heygen/lorrettaServer";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/** Make.com's Webhook response module can hold the request while it uploads to Drive (60 s client timeout). */
export const maxDuration = 90;

const bodySchema = z.object({
  task_id: z.uuid(),
  prefer_clean_video: z.boolean().optional(),
  dry_run: z.boolean().optional(),
  resend: z.boolean().optional(),
});

/** Whether the Make.com scenario is wired (drives the "Dry Run" label). Never returns the webhook URL or secret. */
export async function GET() {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;
  return NextResponse.json(lorrettaConfig() satisfies LorrettaConfig, { headers: { "Cache-Control": "no-store" } });
}

/** Option A: sends a rendered, Critic-passed Stoops Insurance reel to Lorretta (Make.com -> Google Drive + Trello). */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError(400, "invalid_request", z.prettifyError(body.error));

  try {
    const result = await sendLorrettaHandoff(createSupabaseAdminClient(), {
      taskId: body.data.task_id,
      preferClean: body.data.prefer_clean_video,
      dryRun: body.data.dry_run,
      resend: body.data.resend,
    });
    return NextResponse.json(result satisfies LorrettaHandoffResult, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err);
  }
}
