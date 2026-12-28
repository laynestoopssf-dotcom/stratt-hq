import "server-only";
import { createHash } from "node:crypto";
import { StrattError } from "@/lib/api/errors";
import { fillPlaceholders, tidyBody, toHtml, withFooter } from "./copy";
import { isResendConfigured, outreachEnv, sentLast24h } from "./outreach";
import {
  CENTRAVITY_TRACK,
  OUTREACH_STEPS,
  SENDABLE_STATUSES,
  emailBodyField,
  emailSubjectField,
  isOutreachClosed,
  stepDueAt,
  type OutreachStep,
  type SendOutreachResult,
} from "./sequence";
import { getSkill } from "@/lib/skills/loader";
import { findForbiddenTerms } from "@/lib/stratt/critic";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { asObject, furthestStage, trackStages } from "@/lib/webhooks/effects";
import type { Tables } from "@/types/database";

type Admin = ReturnType<typeof createSupabaseAdminClient>;

const RESEND_URL = "https://api.resend.com/emails";

export type SendOutreachInput = { taskId: string; stepNumber?: OutreachStep; dryRun?: boolean };

const bareAddress = (value: string) => /<([^>]+)>/.exec(value)?.[1]?.trim() ?? value.trim();

/** Prefers the task's draft_payload copy when Layne edited it after the outreach row was written. */
function latestCopy(task: Tables<"task_queue">, row: Tables<"outreach_emails">, step: OutreachStep, calUrl: string) {
  const payload = asObject(task.draft_payload);
  const subject = payload[emailSubjectField(step)];
  const body = payload[emailBodyField(step)];
  if (typeof subject === "string" && typeof body === "string" && Date.parse(task.updated_at) > Date.parse(row.updated_at)) {
    return { subject: fillPlaceholders(subject, calUrl).slice(0, 200), body: tidyBody(body, calUrl, step) };
  }
  return { subject: row.subject, body: row.body_text };
}

async function deliver(
  env: ReturnType<typeof outreachEnv>,
  message: { rowId: string; step: OutreachStep; to: string; subject: string; text: string },
) {
  const idempotency = createHash("sha256").update(`${message.rowId}\n${message.subject}\n${message.text}`).digest("hex").slice(0, 32);
  const response = await fetch(RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `outreach-${idempotency}`,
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

/**
 * Every pre-send guard (critic gate, booked/suppressed/sent, step order, OBA forbidden terms, daily cap) without
 * sending anything. The voice tool reads this back to Layne before he confirms.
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

  const dryRun = Boolean(requestedDryRun) || !isResendConfigured(env);
  const usage = await sentLast24h(admin);
  if (!dryRun && usage.sent >= env.dailyCap) {
    throw new StrattError("send_cap_reached", `Daily cap reached: ${usage.sent} / ${env.dailyCap} sent in the last 24h.`, 429);
  }

  const copy = latestCopy(task, row, step, env.calUrl);
  const text = withFooter(copy.body, env.postalAddress);
  const banned = findForbiddenTerms(`${copy.subject}\n${text}`, (await getSkill(task.skill_name))?.forbidden_terms ?? []);
  if (banned.length) {
    throw new StrattError("forbidden_terms", `Edited copy breaks the OBA wall: ${banned.join(", ")}. Re-run the Critic.`, 422);
  }

  return { env, task, deal, rows, row, step, subject: copy.subject, text, dryRun, usage };
}

/** Sends one approved Centravity outreach step via Resend (or records a dry run), then advances the prospect. */
export async function sendOutreachStep(admin: Admin, input: SendOutreachInput): Promise<SendOutreachResult> {
  const { env, task, deal, rows, row, step, subject, text, dryRun, usage } = await prepareOutreachStep(admin, input);

  let resendId: string;
  try {
    resendId = dryRun ? `dry_run_${Date.now()}` : await deliver(env, { rowId: row.id, step, to: row.to_email, subject, text });
  } catch (err) {
    if (err instanceof StrattError) {
      await admin.from("outreach_emails").update({ status: "failed", error_note: err.message }).eq("id", row.id);
    }
    throw err;
  }

  const sentAt = new Date().toISOString();
  const { error: sentError } = await admin
    .from("outreach_emails")
    .update({ status: "sent", sent_at: sentAt, resend_id: resendId, subject, body_text: text, error_note: null })
    .eq("id", row.id);
  if (sentError) throw new StrattError("outreach_update_failed", sentError.message, 500);

  let taskStatus = task.status;
  if (step === 1) {
    await admin
      .from("outreach_emails")
      .update({ status: "ready_to_send" })
      .eq("deal_id", deal.id)
      .gt("step_number", 1)
      .eq("status", "draft");
    if (task.status !== "approved") {
      const { error } = await admin.from("task_queue").update({ status: "approved" }).eq("id", task.id);
      if (error) throw new StrattError("task_update_failed", error.message, 500);
      taskStatus = "approved";
    }
  }

  const stage = furthestStage(trackStages("centravity", CENTRAVITY_TRACK), deal.stage, "sequence_active");
  const { error: dealError } = await admin
    .from("pipeline_deals")
    .update({
      stage,
      last_activity_at: sentAt,
      metadata: { ...asObject(deal.metadata), last_outreach_step: step, last_outreach_at: sentAt },
    })
    .eq("id", deal.id);
  if (dealError) throw new StrattError("deal_update_failed", dealError.message, 500);

  const step1SentAt = step === 1 ? sentAt : rows.find((candidate) => candidate.step_number === 1)?.sent_at;
  const nextRow = rows.find((candidate) => candidate.step_number > step && candidate.status !== "suppressed");
  const nextStep = OUTREACH_STEPS.find((candidate) => candidate === nextRow?.step_number);

  return {
    ok: true,
    step_number: step,
    dry_run: dryRun,
    resend_id: resendId,
    sent_at: sentAt,
    to_email: row.to_email,
    deal_stage: stage,
    task_status: taskStatus,
    next_step: nextStep ? { step_number: nextStep, due_at: stepDueAt(step1SentAt, nextStep)?.toISOString() ?? null } : null,
    sent_24h: usage.sent + (dryRun ? 0 : 1),
    daily_cap: env.dailyCap,
  };
}

/** A booked demo (or a manual move past cold outreach) ends the sequence: every unsent step is suppressed. */
export async function suppressPendingOutreach(admin: Admin, dealId: string, note: string) {
  const { data, error } = await admin
    .from("outreach_emails")
    .update({ status: "suppressed", error_note: note.slice(0, 500) })
    .eq("deal_id", dealId)
    .in("status", ["draft", "ready_to_send", "failed"])
    .select("step_number");
  if (error) throw new StrattError("outreach_update_failed", error.message, 500);
  return (data ?? []).map((row) => row.step_number).sort();
}
