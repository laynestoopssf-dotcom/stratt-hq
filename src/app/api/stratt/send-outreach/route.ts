import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { StrattError, apiError, errorResponse } from "@/lib/api/errors";
import { fillPlaceholders, tidyBody, toHtml, withFooter } from "@/lib/centravity/copy";
import { isResendConfigured, outreachEnv, sentLast24h } from "@/lib/centravity/outreach";
import {
  CENTRAVITY_TRACK,
  OUTREACH_STEPS,
  SENDABLE_STATUSES,
  emailBodyField,
  emailSubjectField,
  isOutreachClosed,
  stepDueAt,
  type OutreachConfig,
  type OutreachStep,
  type SendOutreachResult,
} from "@/lib/centravity/sequence";
import { getSkill } from "@/lib/skills/loader";
import { findForbiddenTerms } from "@/lib/stratt/critic";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { asObject, furthestStage, trackStages } from "@/lib/webhooks/effects";
import type { Tables } from "@/types/database";

const RESEND_URL = "https://api.resend.com/emails";

const sendSchema = z.object({
  task_id: z.uuid(),
  step_number: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  dry_run: z.boolean().optional(),
});

/** Cockpit config for the Approval Drawer: whether Resend is live and today's cap usage. Never returns secrets. */
export async function GET() {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;
  try {
    const env = outreachEnv();
    const { sent, dryRuns } = await sentLast24h(createSupabaseAdminClient());
    const config: OutreachConfig = {
      resend_configured: isResendConfigured(env),
      from: env.from,
      reply_to: env.replyTo,
      cal_url: env.calUrl,
      daily_cap: env.dailyCap,
      sent_24h: sent,
      dry_runs_24h: dryRuns,
      postal_address_set: Boolean(env.postalAddress),
    };
    return NextResponse.json(config);
  } catch (err) {
    return errorResponse(err);
  }
}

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

/** Sends one approved Centravity outreach step via Resend (or records a dry run), then advances the prospect. */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const parsed = sendSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", z.prettifyError(parsed.error));
  const { task_id: taskId, dry_run: requestedDryRun } = parsed.data;

  const admin = createSupabaseAdminClient();
  const env = outreachEnv();
  let failRowId: string | null = null;

  try {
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
      parsed.data.step_number ??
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
    failRowId = row.id;
    const resendId = dryRun
      ? `dry_run_${Date.now()}`
      : await deliver(env, { rowId: row.id, step, to: row.to_email, subject: copy.subject, text });
    failRowId = null;

    const sentAt = new Date().toISOString();
    const { error: sentError } = await admin
      .from("outreach_emails")
      .update({ status: "sent", sent_at: sentAt, resend_id: resendId, subject: copy.subject, body_text: text, error_note: null })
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

    const result: SendOutreachResult = {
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
    return NextResponse.json(result);
  } catch (err) {
    if (failRowId && err instanceof StrattError) {
      await admin.from("outreach_emails").update({ status: "failed", error_note: err.message }).eq("id", failRowId);
    }
    return errorResponse(err);
  }
}
