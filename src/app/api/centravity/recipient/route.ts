import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { StrattError, apiError, errorResponse } from "@/lib/api/errors";
import { recipientViolation } from "@/lib/centravity/compliance";
import { recipientSchema } from "@/lib/centravity/leads-shared";
import { findCentravityDeal, leadRef } from "@/lib/centravity/outreach";
import { SENDABLE_STATUSES } from "@/lib/centravity/sequence";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { asObject } from "@/lib/webhooks/effects";

/** Deal drawer "To:" edit: re-points the prospect and every unsent outreach step at a corrected address. */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const body = recipientSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError(400, "invalid_request", z.prettifyError(body.error));
  const { deal_id, email } = body.data;
  const blocked = recipientViolation(email);
  if (blocked) return apiError(422, "carrier_inbox_blocked", `Centravity compliance wall: ${blocked}.`);

  try {
    const admin = createSupabaseAdminClient();
    const { data: deal, error } = await admin.from("pipeline_deals").select().eq("id", deal_id).eq("workspace_id", "centravity").maybeSingle();
    if (error) throw new StrattError("deal_lookup_failed", error.message, 500);
    if (!deal) throw new StrattError("deal_not_found", "Centravity prospect not found.", 404);

    const clash = await findCentravityDeal(admin, { email });
    if (clash && clash.deal.id !== deal.id) {
      throw new StrattError("email_in_use", `${email} already belongs to "${clash.deal.entity_name}".`, 409);
    }

    const meta = asObject(deal.metadata);
    const ownsRef = deal.external_ref?.startsWith("lead:") ?? false;
    const { error: dealError } = await admin
      .from("pipeline_deals")
      .update({
        metadata: { ...meta, email, recipient_edited_at: new Date().toISOString() },
        ...(ownsRef || !deal.external_ref ? { external_ref: leadRef(email) } : {}),
        last_activity_at: new Date().toISOString(),
      })
      .eq("id", deal.id);
    if (dealError) throw new StrattError("deal_update_failed", dealError.message, 500);

    const { data: rows, error: rowError } = await admin
      .from("outreach_emails")
      .update({ to_email: email })
      .eq("deal_id", deal.id)
      .in("status", [...SENDABLE_STATUSES])
      .select("id, task_id");
    if (rowError) throw new StrattError("outreach_update_failed", rowError.message, 500);

    const taskIds = [...new Set(rows.map((row) => row.task_id).filter((id): id is string => Boolean(id)))];
    for (const taskId of taskIds) {
      const { data: task } = await admin.from("task_queue").select("draft_payload").eq("id", taskId).maybeSingle();
      if (task) await admin.from("task_queue").update({ draft_payload: { ...asObject(task.draft_payload), to_email: email } }).eq("id", taskId);
    }

    return NextResponse.json({ ok: true, email, updated_rows: rows.length });
  } catch (err) {
    return errorResponse(err);
  }
}
