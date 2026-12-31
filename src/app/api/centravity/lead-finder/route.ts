import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import { findAgencyLeads, leadFinderConfig } from "@/lib/centravity/lead-finder";
import { leadFinderSearchSchema } from "@/lib/centravity/leads-shared";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/** The email waterfall in lead-finder.ts budgets itself to 270s. */
export const maxDuration = 300;

/** Setup state for the modal banner. Never returns the token itself. */
export async function GET() {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;
  return NextResponse.json(leadFinderConfig());
}

/** Searches Apify for agencies and returns a deduped preview; importing goes through /api/centravity/leads. */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const body = leadFinderSearchSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return apiError(400, "invalid_request", z.prettifyError(body.error));

  try {
    return NextResponse.json(await findAgencyLeads(createSupabaseAdminClient(), body.data));
  } catch (err) {
    return errorResponse(err);
  }
}
