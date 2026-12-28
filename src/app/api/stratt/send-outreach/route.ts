import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import { isResendConfigured, outreachEnv, sentLast24h } from "@/lib/centravity/outreach";
import { sendOutreachStep } from "@/lib/centravity/sender";
import type { OutreachConfig } from "@/lib/centravity/sequence";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const sendSchema = z.object({
  task_id: z.uuid(),
  step_number: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  dry_run: z.boolean().optional(),
});

/** Cockpit config for the Approval Drawer: whether Resend is live and today's cap usage. Never returns secrets. */
export async function GET() {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;
  try {
    const env = outreachEnv();
    const { sent, dryRuns } = await sentLast24h(createSupabaseAdminClient());
    const config: OutreachConfig = {
      resend_configured: isResendConfigured(env),
      from: env.from,
      reply_to: env.replyTo,
      cal_url: env.calUrl,
      daily_cap: env.dailyCap,
      sent_24h: sent,
      dry_runs_24h: dryRuns,
      postal_address_set: Boolean(env.postalAddress),
    };
    return NextResponse.json(config);
  } catch (err) {
    return errorResponse(err);
  }
}

/** Sends one approved Centravity outreach step via Resend (or records a dry run), then advances the prospect. */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const parsed = sendSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", z.prettifyError(parsed.error));

  try {
    const result = await sendOutreachStep(createSupabaseAdminClient(), {
      taskId: parsed.data.task_id,
      stepNumber: parsed.data.step_number,
      dryRun: parsed.data.dry_run,
    });
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
