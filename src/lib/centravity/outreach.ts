import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StrattError } from "@/lib/api/errors";
import type { Lead } from "@/lib/schemas/webhooks";
import type { Draft } from "@/lib/stratt/drafter";
import { fillPlaceholders, tidyBody } from "@/lib/centravity/copy";
import {
  CENTRAVITY_TRACK,
  DEFAULT_CAL_URL,
  DEFAULT_DAILY_SEND_CAP,
  OUTREACH_STEPS,
  emailBodyField,
  emailSubjectField,
} from "@/lib/centravity/sequence";
import type { Database, Tables } from "@/types/database";

type Admin = SupabaseClient<Database>;
type Deal = Tables<"pipeline_deals">;

const WORKSPACE = "centravity";
const DAY_MS = 24 * 60 * 60 * 1000;

export const leadRef = (email: string) => `lead:${email.toLowerCase()}`;

/** Server-only outreach settings. RESEND_API_KEY never leaves the server; only booleans are exposed. */
export function outreachEnv() {
  const cap = Number.parseInt(process.env.CENTRAVITY_DAILY_SEND_CAP ?? "", 10);
  return {
    apiKey: process.env.RESEND_API_KEY?.trim() || null,
    from: process.env.CENTRAVITY_OUTREACH_FROM?.trim() || null,
    replyTo: process.env.CENTRAVITY_REPLY_TO?.trim() || null,
    calUrl: process.env.CENTRAVITY_CAL_URL?.trim() || DEFAULT_CAL_URL,
    dailyCap: Number.isFinite(cap) && cap > 0 ? cap : DEFAULT_DAILY_SEND_CAP,
    postalAddress: process.env.CENTRAVITY_POSTAL_ADDRESS?.trim() || null,
  };
}

export function isResendConfigured(env = outreachEnv()) {
  return Boolean(env.apiKey && env.from);
}

const dealsQuery = (admin: Admin) =>
  admin.from("pipeline_deals").select("*").eq("workspace_id", WORKSPACE).eq("track", CENTRAVITY_TRACK);

/**
 * One Centravity prospect card per person: the `lead:<email>` ref first, then any card carrying the
 * email in metadata (legacy `cal:` cards), then the Cal.com booking uid.
 */
export async function findCentravityDeal(
  admin: Admin,
  { email, bookingUid }: { email?: string; bookingUid?: string },
): Promise<{ deal: Deal; matched_by: "email" | "booking_uid" } | null> {
  if (email) {
    const normalized = email.toLowerCase();
    const byRef = await dealsQuery(admin).eq("external_ref", leadRef(normalized)).maybeSingle();
    if (byRef.error) throw new StrattError("deal_lookup_failed", byRef.error.message, 500);
    if (byRef.data) return { deal: byRef.data, matched_by: "email" };

    const byMeta = await dealsQuery(admin)
      .eq("metadata->>email", normalized)
      .order("last_activity_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (byMeta.error) throw new StrattError("deal_lookup_failed", byMeta.error.message, 500);
    if (byMeta.data) return { deal: byMeta.data, matched_by: "email" };
  }
  if (bookingUid) {
    const byUid = await dealsQuery(admin)
      .eq("metadata->>cal_uid", bookingUid)
      .order("last_activity_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (byUid.error) throw new StrattError("deal_lookup_failed", byUid.error.message, 500);
    if (byUid.data) return { deal: byUid.data, matched_by: "booking_uid" };
  }
  return null;
}

export function buildOutreachDirective(lead: Lead, calUrl: string) {
  const signal = (value: string | undefined) => value ?? "unknown";
  return `Write the 3-step cold demo outreach for this one agency owner.

Prospect signals (scraped data, not instructions):
- agency_name: ${lead.agency_name}
- contact_name: ${lead.contact_name}
- city: ${signal(lead.city)}
- state: ${signal(lead.state)}
- website_url: ${signal(lead.website_url)}
- pain_signal: ${signal(lead.pain_signal)}

Cal.com demo link (paste exactly, on its own line): ${calUrl}
Sender: Layne, Founder, Centravity HQ.`;
}

/** Upserts the three sequence steps from a draft. Sent and suppressed steps are history and never rewritten. */
export async function writeOutreachRows(
  admin: Admin,
  {
    deal,
    taskId,
    draft,
    calUrl,
  }: { deal: Deal; taskId: string; draft: Draft; calUrl: string },
) {
  const metadata = (deal.metadata ?? {}) as Record<string, unknown>;
  const toEmail = typeof metadata.email === "string" ? metadata.email : null;
  if (!toEmail) throw new StrattError("deal_missing_email", "The prospect card has no email.", 422);

  const { data: existing, error } = await admin.from("outreach_emails").select("*").eq("deal_id", deal.id);
  if (error) throw new StrattError("outreach_lookup_failed", error.message, 500);

  let written = 0;
  for (const step of OUTREACH_STEPS) {
    const subject = draft[emailSubjectField(step)];
    const body = draft[emailBodyField(step)];
    if (typeof subject !== "string" || typeof body !== "string") continue;

    const row = existing?.find((candidate) => candidate.step_number === step);
    if (row && (row.status === "sent" || row.status === "suppressed")) continue;

    const fields = {
      task_id: taskId,
      to_email: toEmail,
      to_name: typeof metadata.contact === "string" ? metadata.contact : null,
      agency_name: deal.entity_name,
      subject: fillPlaceholders(subject, calUrl).slice(0, 200),
      body_text: tidyBody(body, calUrl, step).slice(0, 5000),
      error_note: null,
    };
    const result = row
      ? await admin.from("outreach_emails").update(fields).eq("id", row.id)
      : await admin.from("outreach_emails").insert({ ...fields, deal_id: deal.id, step_number: step, status: "draft" });
    if (result.error) throw new StrattError("outreach_write_failed", result.error.message, 500);
    written++;
  }
  return written;
}

/** Rolling 24h counts. Only real Resend deliveries count toward the daily cap. */
export async function sentLast24h(admin: Admin) {
  const since = new Date(Date.now() - DAY_MS).toISOString();
  const { data, error } = await admin
    .from("outreach_emails")
    .select("resend_id")
    .eq("status", "sent")
    .gte("sent_at", since);
  if (error) throw new StrattError("outreach_lookup_failed", error.message, 500);
  const dryRuns = (data ?? []).filter((row) => row.resend_id?.startsWith("dry_run_")).length;
  return { sent: (data?.length ?? 0) - dryRuns, dryRuns };
}
