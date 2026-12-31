import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, errorResponse } from "@/lib/api/errors";
import { applyInboundEmail } from "@/lib/centravity/replies";
import { outreachReplySchema } from "@/lib/schemas/webhooks";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { authorizeWebhook } from "@/lib/webhooks/auth";
import { readJson } from "@/lib/webhooks/effects";

/**
 * centravity inbound Gmail (Make.com "Watch Emails" on the outreach inbox): a prospect reply moves the card to
 * Replied, an opt-out or bounce closes it, and each stops every unsent step. Out-of-office auto-replies are
 * logged only. Unmatched senders return 200 so Make.com does not retry ordinary inbox mail.
 */
export async function POST(request: Request) {
  const auth = await authorizeWebhook(request);
  if (!auth.ok) return auth.response;

  const parsed = outreachReplySchema.safeParse(await readJson(request));
  if (!parsed.success) return apiError(400, "invalid_payload", z.prettifyError(parsed.error));

  try {
    const result = await applyInboundEmail(createSupabaseAdminClient(), parsed.data);
    return NextResponse.json({
      ok: true,
      ...result,
      ...(result.deals.length ? {} : { ignored: "no_matching_prospect" }),
      auth: auth.via,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
