import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, errorResponse } from "@/lib/api/errors";
import { ackLorrettaHandoff } from "@/lib/heygen/lorrettaServer";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { authorizeWebhook } from "@/lib/webhooks/auth";
import { readJson } from "@/lib/webhooks/effects";

const link = z.string().trim().max(2000).optional();
const ackSchema = z.object({
  task_id: z.uuid(),
  drive_file_url: link,
  drive_folder_url: link,
  trello_card_url: link,
});

/**
 * stoops_spokane async Make.com callback (`x-stratt-webhook-secret`): attaches the Google Drive master and Trello
 * card links after a long upload. Only https drive.google.com / docs.google.com / trello.com links are stored.
 */
export async function POST(request: Request) {
  const auth = await authorizeWebhook(request);
  if (!auth.ok) return auth.response;

  const parsed = ackSchema.safeParse(await readJson(request));
  if (!parsed.success) return apiError(400, "invalid_payload", z.prettifyError(parsed.error));

  try {
    const { task_id, ...raw } = parsed.data;
    const result = await ackLorrettaHandoff(createSupabaseAdminClient(), { taskId: task_id, raw });
    return NextResponse.json({ ok: true, ...result, auth: auth.via });
  } catch (err) {
    return errorResponse(err);
  }
}
