import "server-only";
import { createHash } from "node:crypto";
import { StrattError } from "@/lib/api/errors";
import { validateCentravityOutboundCopy } from "./compliance";
import { ensureSubject, fillPlaceholders, tidyBody, toHtml, withFooter } from "./copy";
import {
  drainDecision,
  followUpNote,
  followUpSchedule,
  followupState,
  resumeSchedule,
  withFollowupState,
  type FollowupState,
} from "./followups";
import { outreachEnv, outreachTransport, providerId, sentToday, type OutreachEnv } from "./outreach";
import {
  CENTRAVITY_TRACK,
  OUTREACH_STEPS,
  SENDABLE_STATUSES,
  emailBodyField,
  emailSubjectField,
  isOutreachClosed,
  nextWeekdayWindow,
  stepDueAt,
  type OutreachStep,
  type OutreachTransport,
  type SendOutreachResult,
} from "./sequence";
import { getSkill } from "@/lib/skills/loader";
import { findForbiddenTerms } from "@/lib/stratt/critic";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { asObject, furthestStage, trackStages } from "@/lib/webhooks/effects";
import { readJsonObject } from "@/lib/webhooks/outbound";
import type { Tables } from "@/types/database";

type Admin = ReturnType<typeof createSupabaseAdminClient>;

const RESEND_URL = "https://api.resend.com/emails";
const MAKE_TIMEOUT_MS = 25_000;

export type SendOutreachInput = {
  taskId: string;
  stepNumber?: OutreachStep;
  dryRun?: boolean;
  /** Step 1 only: queue Steps 2 and 3 at +3 / +7 business days once step 1 actually sends. */
  autoScheduleFollowups?: boolean;
};

type Message = { rowId: string; dealId: string; step: OutreachStep; to: string; subject: string; text: string };

const bareAddress = (value: string) => /<([^>]+)>/.exec(value)?.[1]?.trim() ?? value.trim();
const idempotencyKey = (message: Message) =>
  `outreach-${createHash("sha256").update(`${message.rowId}\n${message.subject}\n${message.text}`).digest("hex").slice(0, 32)}`;

/** Prefers the task's draft_payload copy when Layne edited it after the outreach row was written. */
function latestCopy(task: Tables<"task_queue">, row: Tables<"outreach_emails">, step: OutreachStep, calUrl: string) {
  const payload = asObject(task.draft_payload);
  const subject = payload[emailSubjectField(step)];
  const body = payload[emailBodyField(step)];
  if (typeof subject === "string" && typeof body === "string" && Date.parse(task.updated_at) > Date.parse(row.updated_at)) {
    return { subject: ensureSubject(fillPlaceholders(subject, calUrl), step), body: tidyBody(body, calUrl) };
  }
  return { subject: ensureSubject(row.subject, step), body: row.body_text };
}

/**
 * The hard Centravity wall over what we write (subject, text_body, the html_body built from it, and our sender
 * headers), as a 422 naming each violation. The recipient address is not copy and is never scanned.
 */
function assertCompliant(env: OutreachEnv, copy: { subject: string; body: string }, label = "") {
  const { valid, violations } = validateCentravityOutboundCopy({
    subject: copy.subject,
    text: copy.body,
    html: toHtml(copy.body),
    from: env.from,
    replyTo: env.replyTo,
  });
  if (!valid) {
    throw new StrattError(
      "compliance_blocked",
      `Centravity compliance wall: ${violations.map((violation) => `${label}${violation}`).join("; ")}. Outbound copy must never name a carrier or Stoops Insurance.`,
      422,
    );
  }
}

async function deliverViaResend(env: OutreachEnv, message: Message) {
  const response = await fetch(RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey(message),
    },
    body: JSON.stringify({
      from: env.from,
      to: [message.to],
      subject: message.subject,
      text: message.text,
      html: toHtml(message.text),
      ...(env.replyTo
        ? {
            reply_to: env.replyTo,
            headers: { "List-Unsubscribe": `<mailto:${bareAddress(env.replyTo)}?subject=unsubscribe>` },
          }
        : {}),
      tags: [
        { name: "venture", value: "centravity" },
        { name: "step", value: String(message.step) },
      ],
    }),
    signal: AbortSignal.timeout(15_000),
  }).catch((err: unknown) => {
    throw new StrattError("resend_unreachable", `Resend did not respond: ${err instanceof Error ? err.name : "network error"}.`, 502);
  });

  const body = (await response.json().catch(() => null)) as { id?: string; message?: string; name?: string } | null;
  if (!response.ok || !body?.id) {
    const reason = typeof body?.message === "string" ? body.message.slice(0, 200) : `HTTP ${response.status}`;
    throw new StrattError("resend_failed", `Resend rejected the email: ${reason}`, 502);
  }
  return body.id;
}

/** Make.com Gmail relay: one packet per step; the scenario sends from centravitydemo@gmail.com. */
async function deliverViaMake(env: OutreachEnv, message: Message) {
  const { url, secret } = env.make;
  if (!url) throw new StrattError("webhook_url_invalid", "MAKE_CENTRAVITY_OUTREACH_WEBHOOK_URL is not a usable URL.", 503);
  if (!secret) throw new StrattError("secret_not_configured", "STRATT_WEBHOOK_SECRET is not set, so Make.com cannot verify the send.", 503);

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-stratt-webhook-secret": secret },
      body: JSON.stringify({
        packet_version: 1,
        outreach_id: message.rowId,
        deal_id: message.dealId,
        to: message.to,
        subject: message.subject,
        text_body: message.text,
        html_body: toHtml(message.text),
        cal_url: env.calUrl,
        step_number: message.step,
        reply_to: env.replyTo,
        idempotency_key: idempotencyKey(message),
      }),
      signal: AbortSignal.timeout(MAKE_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new StrattError(
      timedOut ? "make_timeout" : "make_unreachable",
      timedOut ? "Make.com did not answer the Gmail send within 25 seconds." : "Make.com could not be reached for the Gmail send.",
      timedOut ? 504 : 502,
    );
  }
  if (!response.ok) throw new StrattError("make_failed", `Make.com rejected the Gmail send (HTTP ${response.status}).`, 502);

  const reply = await readJsonObject(response);
  const messageId = typeof reply.message_id === "string" && /^[\w.@<>:+=-]{1,200}$/.test(reply.message_id) ? reply.message_id : null;
  return providerId.make(messageId ?? `accepted_${Date.now()}`);
}

/** The final gate: the exact subject/body about to leave the building is re-validated, then dispatched. */
async function dispatch(env: OutreachEnv, transport: OutreachTransport, message: Message) {
  assertCompliant(env, { subject: message.subject, body: message.text });
  if (transport === "resend") return deliverViaResend(env, message);
  if (transport === "make_gmail") return deliverViaMake(env, message);
  return providerId.dryRun();
}

/**
 * Every pre-send guard (critic gate, booked/suppressed/sent, step order, compliance wall, playbook terms) without
 * sending anything. `capReached` means a live send would be queued for the next weekday window instead.
 * The voice tool reads this back to Layne before he confirms.
 */
export async function prepareOutreachStep(admin: Admin, { taskId, stepNumber, dryRun: requestedDryRun }: SendOutreachInput) {
  const env = outreachEnv();
  const { data: task } = await admin.from("task_queue").select("*").eq("id", taskId).maybeSingle();
  if (!task) throw new StrattError("task_not_found", "Mission not found.", 404);
  if (task.workspace_id !== "centravity" || !task.deal_id) {
    throw new StrattError("not_outreach", "This mission is not a Centravity outreach sequence.", 400);
  }
  if (!task.critic_passed) {
    throw new StrattError("critic_required", "The QC Critic has not passed this sequence. Re-run the Critic first.", 409);
  }

  const { data: deal } = await admin.from("pipeline_deals").select("*").eq("id", task.deal_id).maybeSingle();
  if (!deal) throw new StrattError("deal_not_found", "The prospect card no longer exists.", 404);
  if (isOutreachClosed(deal.stage)) {
    throw new StrattError("already_booked", `Prospect is at ${deal.stage}; cold outreach is closed.`, 409);
  }
  if (asObject(deal.metadata).do_not_contact === true) {
    throw new StrattError("do_not_contact", "Prospect replied asking not to be emailed again.", 409);
  }

  const { data: rows, error: rowsError } = await admin
    .from("outreach_emails")
    .select("*")
    .eq("deal_id", deal.id)
    .order("step_number");
  if (rowsError) throw new StrattError("outreach_lookup_failed", rowsError.message, 500);

  const step =
    stepNumber ??
    (rows.find((row) => (SENDABLE_STATUSES as readonly string[]).includes(row.status))?.step_number as OutreachStep | undefined);
  const row = rows.find((candidate) => candidate.step_number === step);
  if (!step || !row) throw new StrattError("outreach_missing", "No unsent outreach step for this prospect.", 404);
  if (row.status === "sent") throw new StrattError("already_sent", `Step ${step} was already sent.`, 409);
  if (row.status === "suppressed") throw new StrattError("suppressed", `Step ${step} is suppressed (${row.error_note ?? "sequence closed"}).`, 409);
  const previous = rows.find((candidate) => candidate.step_number === step - 1);
  if (step > 1 && previous?.status !== "sent") {
    throw new StrattError("step_out_of_order", `Send step ${step - 1} before step ${step}.`, 409);
  }

  if (!requestedDryRun && !env.apiKey && env.make.invalid) {
    throw new StrattError("webhook_url_invalid", "MAKE_CENTRAVITY_OUTREACH_WEBHOOK_URL must be https (http only for localhost).", 503);
  }
  const transport: OutreachTransport = requestedDryRun ? "dry_run" : outreachTransport(env);
  if (transport === "resend" && !env.from) {
    throw new StrattError("outreach_misconfigured", "RESEND_API_KEY is set but CENTRAVITY_OUTREACH_FROM is missing.", 503);
  }
  const dryRun = transport === "dry_run";
  const usage = await sentToday(admin);
  const capReached = !dryRun && usage.sent >= env.dailyCap;

  const copy = latestCopy(task, row, step, env.calUrl);
  const text = withFooter(copy.body, env.postalAddress);
  assertCompliant(env, { subject: copy.subject, body: text });
  if (step === 1) {
    // Step 1 promotes (or auto-schedules) the later steps, so they must clear the wall now too.
    for (const later of rows.filter((candidate) => candidate.step_number > 1 && ["draft", "ready_to_send", "failed"].includes(candidate.status))) {
      assertCompliant(env, { subject: later.subject, body: later.body_text }, `step ${later.step_number} `);
    }
  }
  const banned = findForbiddenTerms(`${copy.subject}\n${text}`, (await getSkill(task.skill_name))?.forbidden_terms ?? []);
  if (banned.length) {
    throw new StrattError("forbidden_terms", `Edited copy breaks the OBA wall: ${banned.join(", ")}. Re-run the Critic.`, 422);
  }

  return { env, task, deal, rows, row, step, subject: copy.subject, text, transport, dryRun, usage, capReached };
}

/**
 * Sends one approved Centravity outreach step (Resend, else Make.com Gmail, else a dry run) and advances the
 * prospect. Past the daily warmup cap the step is queued for the next weekday window instead.
 */
export async function sendOutreachStep(admin: Admin, input: SendOutreachInput): Promise<SendOutreachResult> {
  const { env, task, deal, rows, row, step, subject, text, transport, dryRun, usage, capReached } = await prepareOutreachStep(
    admin,
    input,
  );
  const scheduleFollowups = step === 1 && (Boolean(input.autoScheduleFollowups) || followupState(deal.metadata) === "pending");

  if (capReached) {
    const scheduledFor = nextWeekdayWindow().toISOString();
    const { error } = await admin
      .from("outreach_emails")
      .update({
        status: "queued",
        scheduled_for: scheduledFor,
        subject,
        body_text: text,
        error_note: `Warmup cap ${usage.sent}/${env.dailyCap} reached; queued for the next weekday window.`,
      })
      .eq("id", row.id);
    if (error) throw new StrattError("outreach_update_failed", error.message, 500);
    let queuedTaskStatus = task.status;
    if (step === 1 && task.status !== "approved") {
      const { error: taskError } = await admin.from("task_queue").update({ status: "approved" }).eq("id", task.id);
      if (taskError) throw new StrattError("task_update_failed", taskError.message, 500);
      queuedTaskStatus = "approved";
    }
    if (scheduleFollowups) {
      // Steps 2 and 3 are timed from step 1's real send, so the cron schedules them when it drains step 1.
      const { error: dealError } = await admin
        .from("pipeline_deals")
        .update({ metadata: withFollowupState(deal.metadata, "pending") })
        .eq("id", deal.id);
      if (dealError) throw new StrattError("deal_update_failed", dealError.message, 500);
    }
    return {
      ok: true,
      step_number: step,
      transport,
      dry_run: false,
      queued: true,
      scheduled_for: scheduledFor,
      resend_id: null,
      sent_at: null,
      to_email: row.to_email,
      deal_stage: deal.stage,
      task_status: queuedTaskStatus,
      next_step: null,
      followups: scheduleFollowups ? "pending" : null,
      sent_today: usage.sent,
      daily_cap: env.dailyCap,
    };
  }

  let resendId: string;
  try {
    resendId = await dispatch(env, transport, { rowId: row.id, dealId: deal.id, step, to: row.to_email, subject, text });
  } catch (err) {
    if (err instanceof StrattError) {
      await admin.from("outreach_emails").update({ status: "failed", error_note: err.message.slice(0, 500) }).eq("id", row.id);
    }
    throw err;
  }

  const sentAt = new Date().toISOString();
  const { error: sentError } = await admin
    .from("outreach_emails")
    .update({ status: "sent", sent_at: sentAt, resend_id: resendId, subject, body_text: text, error_note: null, scheduled_for: null })
    .eq("id", row.id);
  if (sentError) throw new StrattError("outreach_update_failed", sentError.message, 500);

  let taskStatus = task.status;
  const scheduled = scheduleFollowups ? followUpSchedule(sentAt, rows) : [];
  if (step === 1) {
    if (scheduleFollowups) {
      for (const { step: later, scheduled_for } of scheduled) {
        const { error } = await admin
          .from("outreach_emails")
          .update({ status: "queued", scheduled_for, error_note: followUpNote(later) })
          .eq("deal_id", deal.id)
          .eq("step_number", later)
          .in("status", ["draft", "ready_to_send", "failed"]);
        if (error) throw new StrattError("outreach_update_failed", error.message, 500);
      }
    } else {
      await admin
        .from("outreach_emails")
        .update({ status: "ready_to_send" })
        .eq("deal_id", deal.id)
        .gt("step_number", 1)
        .eq("status", "draft");
    }
    if (task.status !== "approved") {
      const { error } = await admin.from("task_queue").update({ status: "approved" }).eq("id", task.id);
      if (error) throw new StrattError("task_update_failed", error.message, 500);
      taskStatus = "approved";
    }
  }

  const stage = furthestStage(trackStages("centravity", CENTRAVITY_TRACK), deal.stage, "sequence_active");
  const metadata = scheduleFollowups ? withFollowupState(deal.metadata, "scheduled") : asObject(deal.metadata);
  const { error: dealError } = await admin
    .from("pipeline_deals")
    .update({
      stage,
      last_activity_at: sentAt,
      metadata: { ...metadata, last_outreach_step: step, last_outreach_at: sentAt, last_outreach_transport: transport },
    })
    .eq("id", deal.id);
  if (dealError) throw new StrattError("deal_update_failed", dealError.message, 500);

  const step1SentAt = step === 1 ? sentAt : rows.find((candidate) => candidate.step_number === 1)?.sent_at;
  const nextRow = rows.find((candidate) => candidate.step_number > step && candidate.status !== "suppressed");
  const nextStep = OUTREACH_STEPS.find((candidate) => candidate === nextRow?.step_number);

  return {
    ok: true,
    step_number: step,
    transport,
    dry_run: dryRun,
    queued: false,
    scheduled_for: null,
    resend_id: resendId,
    sent_at: sentAt,
    to_email: row.to_email,
    deal_stage: stage,
    task_status: taskStatus,
    next_step: nextStep ? { step_number: nextStep, due_at: stepDueAt(step1SentAt, nextStep)?.toISOString() ?? null } : null,
    followups: scheduled.length ? "scheduled" : null,
    sent_today: usage.sent + (dryRun ? 0 : 1),
    daily_cap: env.dailyCap,
  };
}

export type QueueDrainResult = {
  due: number;
  sent: number;
  requeued: number;
  /** Follow-ups pushed to the next window because the previous step is unsent or went out today. */
  deferred: number;
  /** Due rows whose prospect has left cold outreach. */
  suppressed: number;
  failed: { row_id: string; code: string }[];
};

/**
 * Weekday cron: sends queued steps that are due (warmup-cap overflow and auto-scheduled follow-ups), oldest
 * first, until the warmup cap is hit again. Each send goes through sendOutreachStep, so every guard and the
 * compliance wall run again at dispatch time.
 */
export async function drainOutreachQueue(admin: Admin, now = new Date()): Promise<QueueDrainResult> {
  const { data: due, error } = await admin
    .from("outreach_emails")
    .select("id, deal_id, task_id, step_number")
    .eq("status", "queued")
    .lte("scheduled_for", now.toISOString())
    .order("scheduled_for")
    .order("step_number")
    .limit(100);
  if (error) throw new StrattError("outreach_lookup_failed", error.message, 500);

  const result: QueueDrainResult = { due: due.length, sent: 0, requeued: 0, deferred: 0, suppressed: 0, failed: [] };
  for (const row of due) {
    if (!row.task_id) {
      result.failed.push({ row_id: row.id, code: "task_missing" });
      continue;
    }
    const [{ data: deal, error: dealError }, { data: siblings, error: siblingsError }] = await Promise.all([
      admin.from("pipeline_deals").select("stage").eq("id", row.deal_id).maybeSingle(),
      admin.from("outreach_emails").select("step_number, status, sent_at, scheduled_for, error_note").eq("deal_id", row.deal_id),
    ]);
    if (dealError || siblingsError) {
      result.failed.push({ row_id: row.id, code: "outreach_lookup_failed" });
      continue;
    }
    const current = siblings.find((candidate) => candidate.step_number === row.step_number);
    if (current?.status !== "queued") continue;
    const decision = drainDecision({ ...current, step_number: row.step_number }, siblings, deal?.stage ?? null, now);
    if (decision.action === "suppress") {
      await cancelScheduledFollowups(admin, row.deal_id, decision.reason);
      result.suppressed++;
      continue;
    }
    if (decision.action === "defer") {
      await admin
        .from("outreach_emails")
        .update({ scheduled_for: nextWeekdayWindow(now).toISOString() })
        .eq("id", row.id)
        .eq("status", "queued");
      result.deferred++;
      continue;
    }
    try {
      const sent = await sendOutreachStep(admin, { taskId: row.task_id, stepNumber: row.step_number as OutreachStep });
      if (sent.queued) {
        result.requeued++;
        break;
      }
      result.sent++;
    } catch (err) {
      const code = err instanceof StrattError ? err.code : "unexpected";
      result.failed.push({ row_id: row.id, code });
      if (err instanceof StrattError && !["already_booked", "suppressed", "already_sent"].includes(code)) {
        await admin.from("outreach_emails").update({ status: "failed", error_note: err.message.slice(0, 500) }).eq("id", row.id).eq("status", "queued");
      }
    }
  }
  // Anything still due after the cap re-fills rolls to the next weekday window.
  if (result.requeued) {
    const { count } = await admin
      .from("outreach_emails")
      .update({ scheduled_for: nextWeekdayWindow(now).toISOString() }, { count: "exact" })
      .eq("status", "queued")
      .lte("scheduled_for", now.toISOString());
    result.requeued += count ?? 0;
  }
  return result;
}

/** A booked demo (or a manual move past cold outreach) ends the sequence: every unsent step is suppressed. */
export async function suppressPendingOutreach(admin: Admin, dealId: string, note: string, { fromStep = 1 }: { fromStep?: number } = {}) {
  const { data, error } = await admin
    .from("outreach_emails")
    .update({ status: "suppressed", error_note: note.slice(0, 500), scheduled_for: null })
    .eq("deal_id", dealId)
    .gte("step_number", fromStep)
    .in("status", [...SENDABLE_STATUSES])
    .select("step_number");
  if (error) throw new StrattError("outreach_update_failed", error.message, 500);
  return (data ?? []).map((row) => row.step_number).sort();
}

/**
 * The one exit for scheduled follow-ups: Cal.com bookings, every stage move off cold outreach (drawer, board,
 * Boardroom Call), and the drawer's Cancel button. `fromStep: 2` keeps an unsent step 1 alive.
 */
export async function cancelScheduledFollowups(admin: Admin, dealId: string, reason: string, { fromStep = 1 }: { fromStep?: number } = {}) {
  const suppressed = await suppressPendingOutreach(admin, dealId, reason, { fromStep });
  const { data: deal } = await admin.from("pipeline_deals").select("metadata").eq("id", dealId).maybeSingle();
  if (deal && followupState(deal.metadata) && followupState(deal.metadata) !== "cancelled") {
    const { error } = await admin.from("pipeline_deals").update({ metadata: withFollowupState(deal.metadata, "cancelled") }).eq("id", dealId);
    if (error) throw new StrattError("deal_update_failed", error.message, 500);
  }
  return suppressed;
}

export type FollowupAction = "pause" | "cancel" | "resume";
export type FollowupActionResult = { ok: true; action: FollowupAction; state: FollowupState; steps: { step_number: number; scheduled_for: string | null }[] };

/** Deal drawer controls for auto-scheduled Steps 2 and 3. */
export async function manageFollowups(admin: Admin, dealId: string, action: FollowupAction, now = new Date()): Promise<FollowupActionResult> {
  const { data: deal, error } = await admin.from("pipeline_deals").select("*").eq("id", dealId).eq("workspace_id", "centravity").maybeSingle();
  if (error) throw new StrattError("deal_lookup_failed", error.message, 500);
  if (!deal) throw new StrattError("deal_not_found", "Centravity prospect not found.", 404);

  if (action === "cancel") {
    const suppressed = await cancelScheduledFollowups(admin, deal.id, "Follow-ups cancelled by Layne.", { fromStep: 2 });
    return { ok: true, action, state: "cancelled", steps: suppressed.map((step_number) => ({ step_number, scheduled_for: null })) };
  }

  if (isOutreachClosed(deal.stage)) {
    throw new StrattError("already_booked", `Prospect is at ${deal.stage}; cold outreach is closed.`, 409);
  }
  const { data: rows, error: rowsError } = await admin.from("outreach_emails").select("*").eq("deal_id", deal.id).order("step_number");
  if (rowsError) throw new StrattError("outreach_lookup_failed", rowsError.message, 500);

  if (action === "pause") {
    const { data: paused, error: pauseError } = await admin
      .from("outreach_emails")
      .update({ status: "ready_to_send", scheduled_for: null, error_note: "Follow-ups paused by Layne; send manually or resume." })
      .eq("deal_id", deal.id)
      .gt("step_number", 1)
      .eq("status", "queued")
      .select("step_number");
    if (pauseError) throw new StrattError("outreach_update_failed", pauseError.message, 500);
    if (!paused.length) throw new StrattError("nothing_scheduled", "No follow-ups are scheduled for this prospect.", 409);
    const { error: dealError } = await admin.from("pipeline_deals").update({ metadata: withFollowupState(deal.metadata, "paused", now) }).eq("id", deal.id);
    if (dealError) throw new StrattError("deal_update_failed", dealError.message, 500);
    return { ok: true, action, state: "paused", steps: paused.map((row) => ({ step_number: row.step_number, scheduled_for: null })) };
  }

  const step1SentAt = rows.find((row) => row.step_number === 1 && row.status === "sent")?.sent_at;
  if (!step1SentAt) throw new StrattError("step_out_of_order", "Send step 1 before scheduling follow-ups.", 409);
  const schedule = resumeSchedule(step1SentAt, rows, now);
  if (!schedule.length) throw new StrattError("nothing_scheduled", "No unsent follow-ups to resume.", 409);
  for (const { step, scheduled_for } of schedule) {
    const { error: queueError } = await admin
      .from("outreach_emails")
      .update({ status: "queued", scheduled_for, error_note: followUpNote(step) })
      .eq("deal_id", deal.id)
      .eq("step_number", step)
      .in("status", ["draft", "ready_to_send", "failed"]);
    if (queueError) throw new StrattError("outreach_update_failed", queueError.message, 500);
  }
  const { error: dealError } = await admin.from("pipeline_deals").update({ metadata: withFollowupState(deal.metadata, "scheduled", now) }).eq("id", deal.id);
  if (dealError) throw new StrattError("deal_update_failed", dealError.message, 500);
  return { ok: true, action, state: "scheduled", steps: schedule.map(({ step, scheduled_for }) => ({ step_number: step, scheduled_for })) };
}
