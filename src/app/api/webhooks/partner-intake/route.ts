import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, errorResponse } from "@/lib/api/errors";
import { partnerIntakeSchema } from "@/lib/schemas/webhooks";
import { scanAirGap } from "@/lib/webhooks/airGap";
import { authorizeWebhook } from "@/lib/webhooks/auth";
import { healHeartbeat, readJson, upsertDeal } from "@/lib/webhooks/effects";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const WORKSPACE = "stoops_spokane";
const TRACK = "partner_referral";

/**
 * stoops_spokane HARD AIR-GAP: a local partner (realtor, lender, ...) hands a warm intro to the agency
 * floor. Only name, preferred channel, partner and a general topic are accepted; anything resembling
 * policyholder PII or carrier/quoting data is refused with 422 before it touches the database.
 */
export async function POST(request: Request) {
  const auth = await authorizeWebhook(request);
  if (!auth.ok) return auth.response;

  const raw = await readJson(request);
  if (raw === undefined) return apiError(400, "invalid_payload", "Body must be JSON.");

  const findings = scanAirGap(raw);
  if (findings.length) {
    return NextResponse.json(
      {
        error: {
          code: "air_gap_violation",
          message: "Air-gap wall: payload carries fields that may never enter the stoops_spokane vault. Nothing was stored.",
          findings,
        },
      },
      { status: 422 },
    );
  }

  const parsed = partnerIntakeSchema.safeParse(raw);
  if (!parsed.success) {
    const unknownKeys = parsed.error.issues.some((issue) => issue.code === "unrecognized_keys");
    return apiError(
      unknownKeys ? 422 : 400,
      unknownKeys ? "air_gap_violation" : "invalid_payload",
      unknownKeys
        ? `Air-gap wall: only contact_name, contact_channel, partner_name, general_topic are accepted. ${z.prettifyError(parsed.error)}`
        : z.prettifyError(parsed.error),
    );
  }
  const intake = parsed.data;

  try {
    const admin = createSupabaseAdminClient();
    const { deal, created } = await upsertDeal(
      admin,
      {
        workspace_id: WORKSPACE,
        track: TRACK,
        external_ref: `partner:${intake.partner_name}:${intake.contact_name}`.toLowerCase(),
      },
      (existing) => ({
        stage: existing?.stage ?? "partner_intake",
        entity_name: `${intake.contact_name} via ${intake.partner_name}`,
        value_cents: 0,
        metadata: {
          partner_name: intake.partner_name,
          contact_channel: intake.contact_channel,
          general_topic: intake.general_topic,
          handoff: "warm intro for the agency floor; STRATT stops tracking once handed off",
          source: "partner-intake",
        },
      }),
    );

    const heartbeat = await healHeartbeat(admin, WORKSPACE, "partner_intake_reply_within_4h");

    return NextResponse.json({
      ok: true,
      deal_id: deal.id,
      deal_created: created,
      stage: deal.stage,
      sla: heartbeat,
      auth: auth.via,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
