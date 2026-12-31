import "server-only";
import { StrattError } from "@/lib/api/errors";
import { bouncedRecipients, classifyInbound, freshText, parseAddress, type InboundEmail, type InboundKind } from "./inbound";
import { leadRef, outreachEnv } from "./outreach";
import { cancelScheduledFollowups } from "./sender";
import { CENTRAVITY_TRACK, COLD_OUTREACH_STAGES } from "./sequence";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { asObject } from "@/lib/webhooks/effects";
import type { Json, Tables } from "@/types/database";

type Admin = ReturnType<typeof createSupabaseAdminClient>;
type Deal = Tables<"pipeline_deals">;

const CONVERTED = ["beta_50", "full_mrr"];
/** Gmail message ids remembered per card so Make.com retries and re-polls are no-ops. */
const REMEMBERED_MESSAGES = 25;

export type InboundAction = "stopped" | "logged_auto_reply" | "duplicate";

export type InboundMatch = {
  deal_id: string;
  entity_name: string;
  from_stage: string;
  to_stage: string;
  action: InboundAction;
  suppressed_steps: number[];
};

export type InboundResult = {
  kind: InboundKind;
  /** The prospect address the event is about: the sender, or the failed recipient of a bounce. */
  prospect_email: string | null;
  deals: InboundMatch[];
};

const isCold = (stage: string) => (COLD_OUTREACH_STAGES as readonly string[]).includes(stage);

/** Replies move cold cards to Replied; opt-outs close anything not yet paying; bounces close cold cards. */
export function inboundStage(kind: InboundKind, stage: string) {
  if (kind === "reply") return isCold(stage) ? "replied" : stage;
  if (kind === "opt_out") return CONVERTED.includes(stage) ? stage : "closed_lost";
  if (kind === "bounce") return isCold(stage) ? "closed_lost" : stage;
  return stage;
}

/** Every Centravity card on this exact address: the original `lead:` card plus any separate test cards. */
async function dealsForEmail(admin: Admin, email: string) {
  const base = () => admin.from("pipeline_deals").select("*").eq("workspace_id", "centravity").eq("track", CENTRAVITY_TRACK);
  const [byRef, byMeta] = await Promise.all([base().eq("external_ref", leadRef(email)), base().eq("metadata->>email", email)]);
  const error = byRef.error ?? byMeta.error;
  if (error) throw new StrattError("deal_lookup_failed", error.message, 500);
  const deals = new Map<string, Deal>();
  for (const deal of [...(byRef.data ?? []), ...(byMeta.data ?? [])]) deals.set(deal.id, deal);
  return [...deals.values()];
}

function stopReason(kind: InboundKind, email: InboundEmail, address: string) {
  const subject = email.subject ? ` ("${email.subject.slice(0, 120)}")` : "";
  if (kind === "bounce") return `Bounced: ${address} is undeliverable${subject}.`;
  if (kind === "opt_out") return `Prospect opted out by reply${subject}.`;
  return `Prospect replied${subject}; follow-ups stopped.`;
}

async function applyToDeal(admin: Admin, deal: Deal, kind: InboundKind, email: InboundEmail, address: string, now: Date): Promise<InboundMatch> {
  const seen = asObject(deal.metadata).inbound_message_ids;
  const remembered = Array.isArray(seen) ? seen.filter((id): id is string => typeof id === "string") : [];
  const base = { deal_id: deal.id, entity_name: deal.entity_name, from_stage: deal.stage };
  if (email.message_id && remembered.includes(email.message_id)) {
    return { ...base, to_stage: deal.stage, action: "duplicate", suppressed_steps: [] };
  }

  const stops = kind !== "auto_reply";
  const suppressed = stops ? await cancelScheduledFollowups(admin, deal.id, stopReason(kind, email, address)) : [];
  // cancelScheduledFollowups may have rewritten metadata.followups; build on the fresh copy.
  const { data: fresh } = stops ? await admin.from("pipeline_deals").select("metadata").eq("id", deal.id).maybeSingle() : { data: null };
  const meta = asObject(fresh?.metadata ?? deal.metadata);
  const at = now.toISOString();
  const stage = inboundStage(kind, deal.stage);

  const metadata: Record<string, Json> = {
    ...meta,
    last_inbound: {
      kind,
      at,
      subject: email.subject?.slice(0, 200) ?? "",
      excerpt: (kind === "bounce" ? email.snippet ?? "" : freshText(email)).slice(0, 280),
      ...(email.thread_id ? { thread_id: email.thread_id } : {}),
      ...(email.message_id ? { message_id: email.message_id } : {}),
    },
    ...(email.message_id ? { inbound_message_ids: [...remembered, email.message_id].slice(-REMEMBERED_MESSAGES) } : {}),
    ...(kind === "reply" && !meta.replied_at ? { replied_at: at } : {}),
    ...(kind === "opt_out" ? { do_not_contact: true, lost_reason: "opted_out", replied_at: meta.replied_at ?? at } : {}),
    ...(kind === "bounce" ? { email_bounced: { address, at }, ...(stage === "closed_lost" ? { lost_reason: "bounced" } : {}) } : {}),
  };

  const { error } = await admin
    .from("pipeline_deals")
    .update({ stage, metadata, ...(stops ? { last_activity_at: at } : {}) })
    .eq("id", deal.id);
  if (error) throw new StrattError("deal_update_failed", error.message, 500);
  return { ...base, to_stage: stage, action: stops ? "stopped" : "logged_auto_reply", suppressed_steps: suppressed };
}

/**
 * The reply & bounce auto-stopper. Human replies and opt-outs are matched by sender; bounces by the failed
 * recipient parsed from the DSN body. Auto-replies (out-of-office) are logged on the card but never stop the
 * sequence, since the address is live.
 */
export async function applyInboundEmail(admin: Admin, email: InboundEmail, now = new Date()): Promise<InboundResult> {
  const kind = classifyInbound(email);
  const env = outreachEnv();
  const candidates =
    kind === "bounce"
      ? bouncedRecipients(email, [env.from, env.replyTo])
      : [parseAddress(email.from_email)].filter((value): value is string => Boolean(value));

  for (const address of candidates) {
    const deals = await dealsForEmail(admin, address);
    if (!deals.length) continue;
    const matches: InboundMatch[] = [];
    for (const deal of deals) matches.push(await applyToDeal(admin, deal, kind, email, address, now));
    return { kind, prospect_email: address, deals: matches };
  }
  return { kind, prospect_email: candidates[0] ?? null, deals: [] };
}
