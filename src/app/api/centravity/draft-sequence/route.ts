import { NextResponse, after } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { StrattError, apiError, errorResponse } from "@/lib/api/errors";
import { leadFromDeal, outreachSkill, planDraft, runDraftJobs } from "@/lib/centravity/leads";
import { dealIdSchema } from "@/lib/centravity/leads-shared";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 120;

/** Deal drawer "Draft 3-Step Sequence": (re)drafts outreach for an existing prospect with no usable rows. */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const body = dealIdSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError(400, "invalid_request", z.prettifyError(body.error));

  try {
    const admin = createSupabaseAdminClient();
    const { data: deal, error } = await admin.from("pipeline_deals").select().eq("id", body.data.deal_id).eq("workspace_id", "centravity").maybeSingle();
    if (error) throw new StrattError("deal_lookup_failed", error.message, 500);
    if (!deal) throw new StrattError("deal_not_found", "Centravity prospect not found.", 404);

    const skill = await outreachSkill();
    const { outcome, taskId, job } = await planDraft(admin, leadFromDeal(deal), deal, { manual: true });
    if (job) after(() => runDraftJobs(admin, skill, [job]));
    return NextResponse.json({ ok: true, drafting: outcome, task_id: taskId ?? null });
  } catch (err) {
    return errorResponse(err);
  }
}
