import "server-only";
import { randomUUID } from "node:crypto";
import { StrattError } from "@/lib/api/errors";
import { buildOutreachDirective, findCentravityDeal, leadRef, outboundAgencyName, outreachEnv, writeOutreachRows } from "./outreach";
import { CENTRAVITY_TRACK, isOutreachClosed } from "./sequence";
import { isGeminiConfigured } from "@/lib/gemini/client";
import type { Lead } from "@/lib/schemas/webhooks";
import { getSkill, type Skill } from "@/lib/skills/loader";
import { abortMission, runMission } from "@/lib/stratt/mission";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { asObject, queueTaskOnce } from "@/lib/webhooks/effects";
import type { Json, Tables } from "@/types/database";

/**
 * The shared Centravity lead pipeline: prospect card upsert -> queued cold_demo_outreach task -> background
 * Supervisor draft + Critic -> outreach_emails rows. Used by the lead-ingest webhook, the /pipelines
 * "+ New Lead" modal, the Apify lead finder import, and the deal drawer's "Draft 3-Step Sequence".
 */

type Admin = ReturnType<typeof createSupabaseAdminClient>;
type Deal = Tables<"pipeline_deals">;

const WORKSPACE = "centravity";
export const OUTREACH_SKILL_ID = "cold_demo_outreach";
const DRAFT_CONCURRENCY = 3;
const UNIQUE_VIOLATION = "23505";
const IN_FLIGHT = ["researching", "drafting", "qc_review"];

export type DraftJob = { lead: Lead; deal: Deal; taskId: string; eventKey: string };

export type DuplicateLead = { deal_id: string; title: string; contact_name: string | null; stage: string };

export type LeadOutcome = {
  email: string;
  deal_id: string;
  deal_created: boolean;
  stage: string;
  task_id?: string;
  drafting: "queued" | `skipped:${string}`;
  /** Manual entry only: an existing card already uses this exact email and nothing was written. */
  deduped?: true;
  existing?: DuplicateLead;
};

/**
 * What to do when a lead's exact email (lowercased; Gmail `+tag` aliases stay distinct) is already on a card.
 * `refresh` (Apify, lead-ingest webhook) updates that card; `report` (manual + New Lead) writes nothing and
 * returns it; `allow` (manual override) inserts a separate test card.
 */
export type DuplicatePolicy = "refresh" | "report" | "allow";

const compact = (fields: Record<string, string | undefined>) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Record<string, string>;

const leadSignals = (lead: Lead) =>
  compact({
    email: lead.contact_email,
    contact: lead.contact_name,
    title: lead.contact_title,
    city: lead.city,
    state: lead.state,
    website_url: lead.website_url,
    pain_signal: lead.pain_signal,
    lead_source: lead.source,
    carrier_focus: lead.carrier_focus,
  });

/** Separate cards for one email carry `dup:<id>:<email>` refs so the `lead:<email>` unique ref stays with the original. */
export const isDuplicateRef = (ref: string | null | undefined) => Boolean(ref?.startsWith("dup:"));

export function duplicateSummary(deal: Deal): DuplicateLead {
  const contact = asObject(deal.metadata).contact;
  return { deal_id: deal.id, title: deal.entity_name, contact_name: typeof contact === "string" ? contact : null, stage: deal.stage };
}

/** Manual override: a fresh `enriched` card for an email another card already uses (inbox testing). */
export async function insertDuplicateLeadDeal(admin: Admin, lead: Lead, duplicateOf: string, origin: string): Promise<Deal> {
  const now = new Date().toISOString();
  const { data, error } = await admin
    .from("pipeline_deals")
    .insert({
      workspace_id: WORKSPACE,
      track: CENTRAVITY_TRACK,
      external_ref: `dup:${randomUUID().slice(0, 8)}:${lead.contact_email}`,
      stage: "enriched",
      entity_name: lead.agency_name,
      value_cents: 0,
      metadata: { ...leadSignals(lead), source: origin, duplicate_of: duplicateOf, last_ingested_at: now },
      last_activity_at: now,
    })
    .select()
    .single();
  if (error) throw new StrattError("deal_insert_failed", error.message, 500);
  return data;
}

/**
 * Creates the prospect at `enriched`, or refreshes metadata on an existing card without moving its stage.
 * The raw scraped fields plus `carrier_focus` / `lead_source` stay on the deal for internal filtering only;
 * outbound templates read carrier-stripped merge variables (outboundMergeVars).
 */
export async function upsertLeadDeal(admin: Admin, lead: Lead, origin = "lead-ingest"): Promise<{ deal: Deal; created: boolean }> {
  const signals = leadSignals(lead);
  const now = new Date().toISOString();

  for (let attempt = 0; attempt < 2; attempt++) {
    const found = await findCentravityDeal(admin, { email: lead.contact_email });
    if (found) {
      const { data, error } = await admin
        .from("pipeline_deals")
        .update({
          metadata: { ...asObject(found.deal.metadata), ...signals, last_ingested_at: now },
          last_activity_at: now,
        })
        .eq("id", found.deal.id)
        .select()
        .single();
      if (error) throw new StrattError("deal_update_failed", error.message, 500);
      return { deal: data, created: false };
    }

    const { data, error } = await admin
      .from("pipeline_deals")
      .insert({
        workspace_id: WORKSPACE,
        track: CENTRAVITY_TRACK,
        external_ref: leadRef(lead.contact_email),
        stage: "enriched",
        entity_name: lead.agency_name,
        value_cents: 0,
        metadata: { ...signals, source: origin, last_ingested_at: now },
        last_activity_at: now,
      })
      .select()
      .single();
    if (!error) return { deal: data, created: true };
    if (error.code !== UNIQUE_VIOLATION) throw new StrattError("deal_insert_failed", error.message, 500);
  }
  throw new StrattError("deal_upsert_conflict", "Concurrent lead deliveries collided; retry.", 409);
}

/**
 * Queues one cold_demo_outreach task per prospect. `manual` (the drawer's Draft button) allows any open
 * stage and re-drafts a finished task whose outreach rows never landed.
 */
export async function planDraft(
  admin: Admin,
  lead: Lead,
  deal: Deal,
  { manual = false }: { manual?: boolean } = {},
): Promise<{ outcome: LeadOutcome["drafting"]; taskId?: string; job?: DraftJob }> {
  if (!lead.auto_draft) return { outcome: "skipped:auto_draft_off" };
  if (manual ? isOutreachClosed(deal.stage) : deal.stage !== "enriched") return { outcome: `skipped:stage_${deal.stage}` };
  if (!isGeminiConfigured()) return { outcome: "skipped:gemini_not_configured" };

  const { data: rows } = await admin.from("outreach_emails").select("status").eq("deal_id", deal.id);
  if (rows?.some((row) => row.status === "sent")) return { outcome: "skipped:already_contacted" };

  const eventKey = `${isDuplicateRef(deal.external_ref) ? deal.external_ref : leadRef(lead.contact_email)}:${OUTREACH_SKILL_ID}`;
  const task = await queueTaskOnce(admin, {
    workspace_id: WORKSPACE,
    skill_name: OUTREACH_SKILL_ID,
    title: `Cold outreach: ${outboundAgencyName(lead.agency_name, lead.contact_name)} (${lead.contact_name})`,
    event_key: eventKey,
    status: "researching",
    critic_notes: `Queued by ${manual ? "the /pipelines drawer" : "lead-ingest"}${lead.source ? ` (${lead.source})` : ""}; Supervisor drafting.`,
    deal_id: deal.id,
    draft_payload: { deal_id: deal.id, to_email: lead.contact_email },
  });
  if (task.created || task.status === "failed") {
    return { outcome: "queued", taskId: task.id, job: { lead, deal, taskId: task.id, eventKey } };
  }
  if (manual && !IN_FLIGHT.includes(task.status) && !rows?.length) {
    await admin
      .from("task_queue")
      .update({ status: "researching", critic_passed: false, critic_notes: "Re-drafting from the /pipelines drawer; Supervisor drafting." })
      .eq("id", task.id);
    return { outcome: "queued", taskId: task.id, job: { lead, deal, taskId: task.id, eventKey } };
  }
  return { outcome: IN_FLIGHT.includes(task.status) ? "skipped:drafting_in_progress" : "skipped:already_drafted", taskId: task.id };
}

async function draftOutreach(admin: Admin, skill: Skill, job: DraftJob) {
  const { calUrl } = outreachEnv();
  try {
    const keep: Record<string, Json> = { event_key: job.eventKey, deal_id: job.deal.id, to_email: job.lead.contact_email };
    const { draft } = await runMission(admin, {
      taskId: job.taskId,
      skill,
      directive: buildOutreachDirective(job.lead, calUrl),
      keep,
    });
    await writeOutreachRows(admin, { deal: job.deal, taskId: job.taskId, draft, calUrl });
  } catch (err) {
    console.warn(`[centravity-leads] draft failed for task ${job.taskId}`);
    await abortMission(admin, job.taskId, err, "Auto-draft aborted");
  }
}

/** Runs queued draft jobs (Supervisor + Critic + one self-heal each), DRAFT_CONCURRENCY at a time. Call inside after(). */
export async function runDraftJobs(admin: Admin, skill: Skill, jobs: DraftJob[]) {
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: Math.min(DRAFT_CONCURRENCY, queue.length) }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) await draftOutreach(admin, skill, job);
    }),
  );
}

export async function outreachSkill() {
  const skill = await getSkill(OUTREACH_SKILL_ID);
  if (!skill) throw new StrattError("skill_missing", `Playbook ${OUTREACH_SKILL_ID} is not installed.`, 500);
  return skill;
}

/** Upserts every lead and plans its draft. The caller schedules `runDraftJobs(jobs)` in after(). */
export async function ingestLeads(admin: Admin, leads: Lead[], origin = "lead-ingest", duplicates: DuplicatePolicy = "refresh") {
  const results: LeadOutcome[] = [];
  const jobs: DraftJob[] = [];
  for (const lead of leads) {
    const existing = duplicates === "refresh" ? null : await findCentravityDeal(admin, { email: lead.contact_email });
    if (existing && duplicates === "report") {
      results.push({
        email: lead.contact_email,
        deal_id: existing.deal.id,
        deal_created: false,
        stage: existing.deal.stage,
        drafting: "skipped:duplicate_email",
        deduped: true,
        existing: duplicateSummary(existing.deal),
      });
      continue;
    }
    const { deal, created } = existing
      ? { deal: await insertDuplicateLeadDeal(admin, lead, existing.deal.id, origin), created: true }
      : await upsertLeadDeal(admin, lead, origin);
    const { outcome, taskId, job } = await planDraft(admin, lead, deal);
    if (job) jobs.push(job);
    results.push({ email: lead.contact_email, deal_id: deal.id, deal_created: created, stage: deal.stage, task_id: taskId, drafting: outcome });
  }
  return { results, jobs };
}

/** Rebuilds a Lead from a prospect card so the drawer can (re)draft an existing deal. */
export function leadFromDeal(deal: Deal): Lead {
  const meta = asObject(deal.metadata);
  const text = (key: string) => (typeof meta[key] === "string" && (meta[key] as string).trim() ? (meta[key] as string).trim() : undefined);
  const email = text("email");
  if (!email) throw new StrattError("deal_missing_email", "Add a recipient email to this prospect first.", 422);
  return {
    agency_name: deal.entity_name,
    contact_name: text("contact") ?? deal.entity_name,
    contact_email: email,
    contact_title: text("title"),
    website_url: text("website_url"),
    city: text("city"),
    state: text("state"),
    pain_signal: text("pain_signal"),
    source: text("lead_source"),
    carrier_focus: text("carrier_focus"),
    auto_draft: true,
  };
}
