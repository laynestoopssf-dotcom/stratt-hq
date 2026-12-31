import { NextResponse, after } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import { ingestLeads, outreachSkill, runDraftJobs } from "@/lib/centravity/leads";
import { pipelineLeadsSchema } from "@/lib/centravity/leads-shared";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/** /pipelines "+ New Lead" and "Find Agency Leads" import: the lead-ingest pipeline behind the owner session. */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const body = pipelineLeadsSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError(400, "invalid_request", z.prettifyError(body.error));

  try {
    const admin = createSupabaseAdminClient();
    const skill = await outreachSkill();
    const { origin, leads, allow_duplicate_email } = body.data;
    // Apify imports keep the strict refresh-in-place dedupe; manual entry reports a duplicate instead of hiding it.
    const duplicates = origin === "manual_ui" ? (allow_duplicate_email ? "allow" : "report") : "refresh";
    const { results, jobs } = await ingestLeads(admin, leads, origin, duplicates);
    if (jobs.length) after(() => runDraftJobs(admin, skill, jobs));
    return NextResponse.json({ ok: true, received: results.length, results });
  } catch (err) {
    return errorResponse(err);
  }
}
