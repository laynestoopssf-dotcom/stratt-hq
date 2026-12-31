import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import { isResendConfigured, outreachEnv, outreachTransport, sentToday } from "@/lib/centravity/outreach";
import { sendOutreachStep } from "@/lib/centravity/sender";
import { SEND_WINDOW_TZ, nextWeekdayWindow, type OutreachConfig } from "@/lib/centravity/sequence";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

const sendSchema = z.object({
  task_id: z.uuid(),
  step_number: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  dry_run: z.boolean().optional(),
  auto_schedule_followups: z.boolean().optional(),
});

/** Cockpit config for the Approval Drawer: the active transport and today's warmup usage. Never returns secrets. */
export async function GET() {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;
  try {
    const env = outreachEnv();
    const { sent, dryRuns, queued } = await sentToday(createSupabaseAdminClient());
    const config: OutreachConfig = {
      transport: outreachTransport(env),
      resend_configured: isResendConfigured(env),
      make_configured: Boolean(env.make.url && env.make.secret),
      from: env.from,
      reply_to: env.replyTo,
      cal_url: env.calUrl,
      daily_cap: env.dailyCap,
      cap_window: SEND_WINDOW_TZ,
      sent_today: sent,
      dry_runs_today: dryRuns,
      queued,
      next_window_at: nextWeekdayWindow().toISOString(),
      postal_address_set: Boolean(env.postalAddress),
    };
    return NextResponse.json(config);
  } catch (err) {
    return errorResponse(err);
  }
}

/** Sends one approved Centravity outreach step (Resend, Make.com Gmail, or a dry run), or queues it past the cap. */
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
      autoScheduleFollowups: parsed.data.auto_schedule_followups,
    });
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
