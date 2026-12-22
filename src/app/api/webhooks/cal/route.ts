import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, errorResponse } from "@/lib/api/errors";
import { calBookingSchema } from "@/lib/schemas/webhooks";
import { authorizeWebhook } from "@/lib/webhooks/auth";
import { asObject, healHeartbeat, queueTaskOnce, readJson, trackStages, upsertDeal } from "@/lib/webhooks/effects";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const WORKSPACE = "centravity";
const TRACK = "saas_pipeline";

/** centravity Cal.com lifecycle: books / reschedules / no-shows move the prospect and queue the next action. */
export async function POST(request: Request) {
  const auth = await authorizeWebhook(request);
  if (!auth.ok) return auth.response;

  const parsed = calBookingSchema.safeParse(await readJson(request));
  if (!parsed.success) return apiError(400, "invalid_payload", z.prettifyError(parsed.error));
  const booking = parsed.data;
  const noShow = booking.event === "BOOKING_NO_SHOW";
  const target = noShow ? "demo_noshow" : "demo_booked";

  try {
    const admin = createSupabaseAdminClient();
    const stages = trackStages(WORKSPACE, TRACK);
    const { deal, created } = await upsertDeal(
      admin,
      { workspace_id: WORKSPACE, track: TRACK, external_ref: `cal:${booking.email}` },
      (existing) => {
        // Bookings move a prospect between demo_booked and demo_noshow, but never pull a converted beta/MRR account back.
        const converted = existing && stages.indexOf(existing.stage) > stages.indexOf("demo_noshow");
        return {
          stage: converted ? existing.stage : target,
          entity_name: booking.agency_name,
          value_cents: existing?.value_cents ?? 0,
          metadata: {
            ...asObject(existing?.metadata),
            contact: booking.attendee_name,
            email: booking.email,
            scheduled_at: booking.scheduled_at,
            last_cal_event: booking.event,
            source: "cal.com",
          },
        };
      },
    );

    const heartbeat = await healHeartbeat(admin, WORKSPACE, "demo_followup_within_24h");

    const when = new Date(booking.scheduled_at).toUTCString().replace(":00 GMT", " UTC");
    const task = await queueTaskOnce(admin, {
      workspace_id: WORKSPACE,
      skill_name: noShow ? "demo_noshow_reschedule" : "demo_precall_brief",
      title: noShow
        ? `No-show reschedule: ${booking.attendee_name} (${booking.agency_name})`
        : `Pre-call brief: ${booking.agency_name} demo ${when}`,
      event_key: `cal:${booking.email}:${booking.event}:${booking.scheduled_at}`,
      status: "researching",
      critic_notes: `Queued by Cal.com ${booking.event} webhook.`,
      draft_payload: {
        agency_name: booking.agency_name,
        attendee_name: booking.attendee_name,
        scheduled_at: booking.scheduled_at,
        next_action: noShow
          ? "Send a no-pressure reschedule note within 24h with two fresh slots and the 60-second Centravity loom."
          : "Research the agency (size, lines of business, current tooling) and prep three discovery questions.",
      },
    });

    return NextResponse.json({
      ok: true,
      event: booking.event,
      deal_id: deal.id,
      deal_created: created,
      stage: deal.stage,
      sla: heartbeat,
      task: { id: task.id, created: task.created },
      auth: auth.via,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
