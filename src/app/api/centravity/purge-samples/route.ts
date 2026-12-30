import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/requireOwner";
import { StrattError, errorResponse } from "@/lib/api/errors";
import type { PurgePreview, PurgeResult } from "@/lib/centravity/leads-shared";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { asObject } from "@/lib/webhooks/effects";
import type { Tables } from "@/types/database";

type Admin = ReturnType<typeof createSupabaseAdminClient>;

/** Why a Centravity card counts as sample/test data, or null for a real lead. */
function sampleReason(deal: Pick<Tables<"pipeline_deals">, "entity_name" | "metadata">) {
  const meta = asObject(deal.metadata);
  const email = typeof meta.email === "string" ? meta.email.toLowerCase() : "";
  if (deal.entity_name.trim().toLowerCase().startsWith("sample:")) return "Sample: card";
  if (meta.lead_source === "simulator") return "simulator lead";
  if (email.endsWith("@resend.dev")) return "@resend.dev test inbox";
  return null;
}

async function findSamples(admin: Admin) {
  const { data, error } = await admin.from("pipeline_deals").select("id, entity_name, metadata").eq("workspace_id", "centravity");
  if (error) throw new StrattError("deal_lookup_failed", error.message, 500);
  const deals = data.flatMap((deal) => {
    const reason = sampleReason(deal);
    return reason ? [{ id: deal.id, entity_name: deal.entity_name, reason }] : [];
  });
  if (!deals.length) return { deals, taskIds: [] as string[] };
  const { data: tasks, error: taskError } = await admin.from("task_queue").select("id").eq("workspace_id", "centravity").in("deal_id", deals.map((deal) => deal.id));
  if (taskError) throw new StrattError("task_lookup_failed", taskError.message, 500);
  return { deals, taskIds: tasks.map((task) => task.id) };
}

/** Preview: what "Purge Sample / Test Cards" would delete. */
export async function GET() {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;
  try {
    const { deals, taskIds } = await findSamples(createSupabaseAdminClient());
    return NextResponse.json({ deals, tasks: taskIds.length } satisfies PurgePreview);
  } catch (err) {
    return errorResponse(err);
  }
}

/** Deletes sample/test prospects, their linked draft tasks, and (by cascade) their outreach rows. Agent-run ledger rows survive. */
export async function POST() {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;
  try {
    const admin = createSupabaseAdminClient();
    const { deals, taskIds } = await findSamples(admin);
    if (!deals.length) return NextResponse.json({ deleted_deals: 0, deleted_tasks: 0, deleted_outreach_rows: 0 } satisfies PurgeResult);
    const dealIds = deals.map((deal) => deal.id);

    const { count: outreachRows, error: rowError } = await admin.from("outreach_emails").delete({ count: "exact" }).in("deal_id", dealIds);
    if (rowError) throw new StrattError("outreach_delete_failed", rowError.message, 500);

    let deletedTasks = 0;
    if (taskIds.length) {
      const { count, error } = await admin.from("task_queue").delete({ count: "exact" }).in("id", taskIds).eq("workspace_id", "centravity");
      if (error) throw new StrattError("task_delete_failed", error.message, 500);
      deletedTasks = count ?? 0;
    }

    const { count: deletedDeals, error: dealError } = await admin.from("pipeline_deals").delete({ count: "exact" }).in("id", dealIds).eq("workspace_id", "centravity");
    if (dealError) throw new StrattError("deal_delete_failed", dealError.message, 500);

    return NextResponse.json({
      deleted_deals: deletedDeals ?? 0,
      deleted_tasks: deletedTasks,
      deleted_outreach_rows: outreachRows ?? 0,
    } satisfies PurgeResult);
  } catch (err) {
    return errorResponse(err);
  }
}
