import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { StrattError, apiError, errorResponse } from "@/lib/api/errors";
import { cancelScheduledFollowups } from "@/lib/centravity/sender";
import { betaDefaults, isOutreachClosed } from "@/lib/centravity/sequence";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { trackStages } from "@/lib/webhooks/effects";
import { humanize } from "@/lib/workspaces";

const stageSchema = z.object({
  deal_id: z.uuid(),
  stage: z.string().trim().min(1).max(60),
});

/**
 * /pipelines board arrows and the Deal Drawer stage picker. A Centravity move off cold outreach cancels every
 * unsent step in the same request, matching the Cal.com webhook and the Boardroom voice tool.
 */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const parsed = stageSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", z.prettifyError(parsed.error));
  const { deal_id, stage } = parsed.data;

  try {
    const admin = createSupabaseAdminClient();
    const { data: deal, error } = await admin.from("pipeline_deals").select("*").eq("id", deal_id).maybeSingle();
    if (error) throw new StrattError("deal_lookup_failed", error.message, 500);
    if (!deal) throw new StrattError("deal_not_found", "Deal not found.", 404);
    if (stage !== deal.stage && !trackStages(deal.workspace_id, deal.track).includes(stage)) {
      throw new StrattError("invalid_stage", `"${stage}" is not a stage on this track.`, 422);
    }

    const { data: updated, error: updateError } = await admin
      .from("pipeline_deals")
      .update({ stage, last_activity_at: new Date().toISOString(), ...betaDefaults(deal.workspace_id, stage, deal) })
      .eq("id", deal.id)
      .select()
      .single();
    if (updateError) throw new StrattError("deal_update_failed", updateError.message, 500);

    const suppressed =
      deal.workspace_id === "centravity" && stage !== deal.stage && isOutreachClosed(stage)
        ? await cancelScheduledFollowups(admin, deal.id, `Moved to ${humanize(stage)} on /pipelines.`)
        : [];
    const { data: fresh } = suppressed.length ? await admin.from("pipeline_deals").select().eq("id", deal.id).single() : { data: null };

    return NextResponse.json({ deal: fresh ?? updated, outreach_steps_suppressed: suppressed });
  } catch (err) {
    return errorResponse(err);
  }
}
