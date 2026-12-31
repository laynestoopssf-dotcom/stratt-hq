import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError, errorResponse } from "@/lib/api/errors";
import { manageFollowups } from "@/lib/centravity/sender";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const followupsSchema = z.object({
  deal_id: z.uuid(),
  action: z.enum(["pause", "cancel", "resume"]),
});

/** Deal drawer: pause, cancel, or resume the auto-scheduled Steps 2 and 3 for one prospect. */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const parsed = followupsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", z.prettifyError(parsed.error));

  try {
    return NextResponse.json(await manageFollowups(createSupabaseAdminClient(), parsed.data.deal_id, parsed.data.action));
  } catch (err) {
    return errorResponse(err);
  }
}
