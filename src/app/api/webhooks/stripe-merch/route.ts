import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, errorResponse } from "@/lib/api/errors";
import { stripeMerchSchema } from "@/lib/schemas/webhooks";
import { authorizeWebhook } from "@/lib/webhooks/auth";
import {
  criticAfterResponse,
  furthestStage,
  healHeartbeat,
  queueTaskOnce,
  readJson,
  trackStages,
  upsertDeal,
} from "@/lib/webhooks/effects";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { formatCents } from "@/lib/format";

/** Covers the deferred Critic pass scheduled with after(). */
export const maxDuration = 60;

const WORKSPACE = "bearded_apparel";
const TRACK = "orders";

/**
 * bearded_apparel split-POD router. Make.com relays the Stripe checkout here, then fans the returned
 * printify_fulfillment / supliful_fulfillment arrays out to each vendor.
 */
export async function POST(request: Request) {
  const auth = await authorizeWebhook(request);
  if (!auth.ok) return auth.response;

  const parsed = stripeMerchSchema.safeParse(await readJson(request));
  if (!parsed.success) return apiError(400, "invalid_payload", z.prettifyError(parsed.error));
  const order = parsed.data;

  const pick = (vendor: "printify" | "supliful") =>
    order.items.filter((item) => item.vendor_type === vendor).map(({ sku, title, qty }) => ({ sku, title, qty }));
  const routing = { printify_fulfillment: pick("printify"), supliful_fulfillment: pick("supliful") };

  try {
    const admin = createSupabaseAdminClient();
    const stages = trackStages(WORKSPACE, TRACK);
    const { deal, created } = await upsertDeal(
      admin,
      { workspace_id: WORKSPACE, track: TRACK, external_ref: `stripe:${order.order_id}` },
      (existing) => ({
        stage: furthestStage(stages, existing?.stage, "routed"),
        entity_name: `Order ${order.order_id} - ${order.customer_name}`,
        value_cents: order.amount_cents,
        metadata: {
          order_id: order.order_id,
          customer_name: order.customer_name,
          items: order.items,
          ...routing,
          routed_at: new Date().toISOString(),
          source: "stripe-merch",
        },
      }),
    );

    // Bearded Apparel is pre-launch, so this check only exists once a live store re-registers it.
    const heartbeat = await healHeartbeat(admin, WORKSPACE, "order_routed_within_1h", { optional: true });

    const firstName = order.customer_name.split(/\s+/)[0];
    const itemList = order.items.map((item) => `${item.qty}x ${item.title}`).join(", ");
    const task = await queueTaskOnce(admin, {
      workspace_id: WORKSPACE,
      skill_name: "post_purchase_thank_you",
      title: `Self-care thank-you: ${firstName} (order ${order.order_id})`,
      event_key: `stripe:${order.order_id}:thank_you`,
      status: "qc_review",
      critic_notes: "Queued by stripe-merch webhook; QC Critic runs before this can be approved.",
      draft_payload: {
        email_subject: `${firstName}, your self-care kit is on its way`,
        email_body:
          `Hey ${firstName},\n\nThanks for picking up ${itemList}. Your order is already routed to our ` +
          `makers and will be carefully packed and shipped soon.\n\nWhile you wait: take ten unhurried ` +
          `minutes for yourself this week. Warm towel, a few drops of oil, no phone. You earned it.\n\n` +
          `Show up as you are,\nBearded Apparel`,
        order_total: formatCents(order.amount_cents),
      },
    });
    if (task.created) criticAfterResponse(admin, task.id);

    return NextResponse.json({
      ok: true,
      order_id: order.order_id,
      deal_id: deal.id,
      deal_created: created,
      ...routing,
      sla: heartbeat,
      thank_you_task: { id: task.id, created: task.created, critic: task.created ? "scheduled" : "unchanged" },
      auth: auth.via,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
