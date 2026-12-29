import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api/errors";
import { runDocSync } from "@/lib/stratt/doc-sync";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/webhooks/auth";

export const maxDuration = 60;

/** Vercel Cron (vercel.json, 13:00 UTC daily): morning Google Doc sync, skipped when nothing changed. */
export async function GET(request: Request) {
  const auth = authorizeCron(request);
  if (!auth.ok) return auth.response;

  try {
    const result = await runDocSync(createSupabaseAdminClient(), { trigger: "daily_cron", force: false });
    return NextResponse.json(
      {
        ok: true,
        status: result.status,
        skipped: result.skipped,
        reason: result.reason,
        content_hash: result.content_hash,
        doc_url: result.doc_url,
        summary_counts: result.summary_counts,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return errorResponse(err);
  }
}
