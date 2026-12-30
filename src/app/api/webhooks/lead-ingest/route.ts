import { NextResponse, after } from "next/server";
import { z } from "zod";
import { apiError, errorResponse } from "@/lib/api/errors";
import { ingestLeads, outreachSkill, runDraftJobs } from "@/lib/centravity/leads";
import { leadIngestSchema } from "@/lib/schemas/webhooks";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { authorizeWebhook } from "@/lib/webhooks/auth";
import { readJson } from "@/lib/webhooks/effects";

/** Up to 10 leads x (draft + Critic + one self-heal) run in after(), three at a time. */
export const maxDuration = 300;

/** centravity: qualified agency leads (Make.com scraper or the simulator) -> prospect card -> auto-drafted 3-step outreach. */
export async function POST(request: Request) {
  const auth = await authorizeWebhook(request);
  if (!auth.ok) return auth.response;

  const parsed = leadIngestSchema.safeParse(await readJson(request));
  if (!parsed.success) return apiError(400, "invalid_payload", z.prettifyError(parsed.error));

  try {
    const admin = createSupabaseAdminClient();
    const skill = await outreachSkill();
    const { results, jobs } = await ingestLeads(admin, parsed.data);
    if (jobs.length) after(() => runDraftJobs(admin, skill, jobs));
    return NextResponse.json({ ok: true, received: results.length, results, auth: auth.via });
  } catch (err) {
    return errorResponse(err);
  }
}
