import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import { docSyncState, runDocSync } from "@/lib/stratt/doc-sync";
import { docSyncRequestSchema, type DocSyncResult, type DocSyncState } from "@/lib/stratt/doc-sync-shared";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" };

/** Memory drawer header: last sync, Google Doc link, and whether Make.com is wired (drives the "Dry Run" label). */
export async function GET() {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json((await docSyncState(createSupabaseAdminClient())) satisfies DocSyncState, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Pushes the executive snapshot to the Google Doc through Make.com (or records a dry run / unchanged skip). */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const raw = await request.text();
  let body: unknown = {};
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return apiError(400, "invalid_request", "Body must be JSON.");
  }
  const parsed = docSyncRequestSchema.safeParse(body);
  if (!parsed.success) return apiError(400, "invalid_request", z.prettifyError(parsed.error));

  try {
    const result = await runDocSync(createSupabaseAdminClient(), {
      trigger: parsed.data.trigger_source ?? "manual_ui",
      force: parsed.data.force,
      dryRun: parsed.data.dry_run,
    });
    return NextResponse.json(result satisfies DocSyncResult, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err);
  }
}
