import { NextResponse, after } from "next/server";
import { z } from "zod";
import { StrattError, apiError, errorResponse } from "@/lib/api/errors";
import {
  buildOutreachDirective,
  findCentravityDeal,
  leadRef,
  outboundAgencyName,
  outreachEnv,
  writeOutreachRows,
} from "@/lib/centravity/outreach";
import { CENTRAVITY_TRACK } from "@/lib/centravity/sequence";
import { isGeminiConfigured } from "@/lib/gemini/client";
import { leadIngestSchema, type Lead } from "@/lib/schemas/webhooks";
import { getSkill, type Skill } from "@/lib/skills/loader";
import { abortMission, runMission } from "@/lib/stratt/mission";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { authorizeWebhook } from "@/lib/webhooks/auth";
import { asObject, queueTaskOnce, readJson } from "@/lib/webhooks/effects";
import type { Json, Tables } from "@/types/database";

/** Up to 10 leads x (draft + Critic + one self-heal) run in after(), three at a time. */
export const maxDuration = 300;

const WORKSPACE = "centravity";
const SKILL_ID = "cold_demo_outreach";
const DRAFT_CONCURRENCY = 3;
const UNIQUE_VIOLATION = "23505";

type Admin = ReturnType<typeof createSupabaseAdminClient>;
type Deal = Tables<"pipeline_deals">;
type DraftJob = { lead: Lead; deal: Deal; taskId: string; eventKey: string };

type LeadOutcome = {
  email: string;
  deal_id: string;
  deal_created: boolean;
  stage: string;
  task_id?: string;
  drafting: "queued" | `skipped:${string}`;
};

const compact = (fields: Record<string, string | undefined>) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Record<string, string>;

/**
 * Creates the prospect at `enriched`, or refreshes metadata on an existing card without moving its stage.
 * The raw scraped fields plus `carrier_focus` / `lead_source` stay on the deal for internal filtering only;
 * outbound templates read carrier-stripped merge variables (outboundMergeVars).
 */
async function upsertLeadDeal(admin: Admin, lead: Lead): Promise<{ deal: Deal; created: boolean }> {
  const signals = compact({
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
        metadata: { ...signals, source: "lead-ingest", last_ingested_at: now },
        last_activity_at: now,
      })
      .select()
      .single();
    if (!error) return { deal: data, created: true };
    if (error.code !== UNIQUE_VIOLATION) throw new StrattError("deal_insert_failed", error.message, 500);
  }
  throw new StrattError("deal_upsert_conflict", "Concurrent lead deliveries collided; retry.", 409);
}

async function planDraft(
  admin: Admin,
  lead: Lead,
  deal: Deal,
): Promise<{ outcome: LeadOutcome["drafting"]; taskId?: string; job?: DraftJob }> {
  if (!lead.auto_draft) return { outcome: "skipped:auto_draft_off" };
  if (deal.stage !== "enriched") return { outcome: `skipped:stage_${deal.stage}` };
  if (!isGeminiConfigured()) return { outcome: "skipped:gemini_not_configured" };

  const { count } = await admin
    .from("outreach_emails")
    .select("id", { count: "exact", head: true })
    .eq("deal_id", deal.id)
    .eq("status", "sent");
  if (count) return { outcome: "skipped:already_contacted" };

  const eventKey = `${leadRef(lead.contact_email)}:${SKILL_ID}`;
  const task = await queueTaskOnce(admin, {
    workspace_id: WORKSPACE,
    skill_name: SKILL_ID,
    title: `Cold outreach: ${outboundAgencyName(lead.agency_name, lead.contact_name)} (${lead.contact_name})`,
    event_key: eventKey,
    status: "researching",
    critic_notes: `Queued by lead-ingest${lead.source ? ` (${lead.source})` : ""}; Supervisor drafting.`,
    deal_id: deal.id,
    draft_payload: { deal_id: deal.id, to_email: lead.contact_email },
  });
  // A replayed lead re-drafts only if its previous attempt failed.
  if (!task.created && task.status !== "failed") {
    return { outcome: "skipped:already_drafted", taskId: task.id };
  }
  return { outcome: "queued", taskId: task.id, job: { lead, deal, taskId: task.id, eventKey } };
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
    console.warn(`[lead-ingest] draft failed for task ${job.taskId}`);
    await abortMission(admin, job.taskId, err, "Auto-draft aborted");
  }
}

async function runPool(jobs: DraftJob[], worker: (job: DraftJob) => Promise<void>) {
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: Math.min(DRAFT_CONCURRENCY, queue.length) }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) await worker(job);
    }),
  );
}

/** centravity: qualified agency leads (Make.com scraper or the simulator) -> prospect card -> auto-drafted 3-step outreach. */
export async function POST(request: Request) {
  const auth = await authorizeWebhook(request);
  if (!auth.ok) return auth.response;

  const parsed = leadIngestSchema.safeParse(await readJson(request));
  if (!parsed.success) return apiError(400, "invalid_payload", z.prettifyError(parsed.error));

  try {
    const admin = createSupabaseAdminClient();
    const skill = await getSkill(SKILL_ID);
    if (!skill) throw new StrattError("skill_missing", `Playbook ${SKILL_ID} is not installed.`, 500);

    const results: LeadOutcome[] = [];
    const jobs: DraftJob[] = [];
    for (const lead of parsed.data) {
      const { deal, created } = await upsertLeadDeal(admin, lead);
      const { outcome, taskId, job } = await planDraft(admin, lead, deal);
      if (job) jobs.push(job);
      results.push({
        email: lead.contact_email,
        deal_id: deal.id,
        deal_created: created,
        stage: deal.stage,
        task_id: taskId,
        drafting: outcome,
      });
    }

    if (jobs.length) after(() => runPool(jobs, (job) => draftOutreach(admin, skill, job)));

    return NextResponse.json({ ok: true, received: results.length, results, auth: auth.via });
  } catch (err) {
    return errorResponse(err);
  }
}
