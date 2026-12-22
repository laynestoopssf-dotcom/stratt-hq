import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, errorResponse } from "@/lib/api/errors";
import { blueberryOptinSchema } from "@/lib/schemas/webhooks";
import { authorizeWebhook } from "@/lib/webhooks/auth";
import { asObject, furthestStage, healHeartbeat, readJson, trackStages, upsertDeal } from "@/lib/webhooks/effects";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { humanize } from "@/lib/workspaces";

const WORKSPACE = "little_blueberry";
const TRACK = "reader_flywheel";

/** little_blueberry QR bonus-pack opt-in: one flywheel card per book + bonus pack that counts opt-ins. */
export async function POST(request: Request) {
  const auth = await authorizeWebhook(request);
  if (!auth.ok) return auth.response;

  const parsed = blueberryOptinSchema.safeParse(await readJson(request));
  if (!parsed.success) return apiError(400, "invalid_payload", z.prettifyError(parsed.error));
  const optin = parsed.data;

  try {
    const admin = createSupabaseAdminClient();
    const stages = trackStages(WORKSPACE, TRACK);
    const { deal, created } = await upsertDeal(
      admin,
      { workspace_id: WORKSPACE, track: TRACK, external_ref: `optin:${optin.book_slug}:${optin.bonus_pack_id}` },
      (existing) => {
        const metadata = asObject(existing?.metadata);
        const count = typeof metadata.optin_count === "number" ? metadata.optin_count : 0;
        return {
          stage: furthestStage(stages, existing?.stage, "parent_optin"),
          entity_name: `${humanize(optin.book_slug.replaceAll("-", "_"))} - bonus pack opt-ins`,
          value_cents: existing?.value_cents ?? 0,
          metadata: {
            ...metadata,
            book_slug: optin.book_slug,
            bonus_pack_id: optin.bonus_pack_id,
            optin_count: count + 1,
            latest_reader: optin.reader_label ?? optin.first_name ?? null,
            last_optin_at: new Date().toISOString(),
            source: "qr-bonus-optin",
          },
        };
      },
    );

    const heartbeat = await healHeartbeat(admin, WORKSPACE, "qr_optin_digest_daily");

    return NextResponse.json({
      ok: true,
      deal_id: deal.id,
      deal_created: created,
      stage: deal.stage,
      optin_count: asObject(deal.metadata).optin_count,
      sla: heartbeat,
      auth: auth.via,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
