import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api/errors";
import { drainOutreachQueue } from "@/lib/centravity/sender";
import { isWeekendPacific } from "@/lib/centravity/sequence";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/webhooks/auth";

export const maxDuration = 300;

/** Vercel Cron (vercel.json, 16:00 UTC Mon-Fri): sends Centravity steps queued past yesterday's warmup cap. */
export async function GET(request: Request) {
  const auth = authorizeCron(request);
  if (!auth.ok) return auth.response;

  try {
    if (isWeekendPacific()) {
      return NextResponse.json({ ok: true, skipped: true, reason: "weekend" }, { headers: { "Cache-Control": "no-store" } });
    }
    const result = await drainOutreachQueue(createSupabaseAdminClient());
    return NextResponse.json({ ok: true, skipped: false, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err);
  }
}
