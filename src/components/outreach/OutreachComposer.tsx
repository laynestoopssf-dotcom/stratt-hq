"use client";

import { useState } from "react";
import { Check, Loader2, Mail, Pencil, RefreshCw, Save, Send, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { useToast } from "@/components/ui/Toast";
import { validateCentravityOutboundCopy } from "@/lib/centravity/compliance";
import {
  OUTREACH_STEPS,
  SENDABLE_STATUSES,
  STEP_LABELS,
  TRANSPORT_LABELS,
  emailBodyField,
  emailSubjectField,
  stepDueAt,
  type OutreachStep,
  type SendOutreachResult,
} from "@/lib/centravity/sequence";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import type { CriticResult } from "@/lib/stratt/types";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Tables } from "@/types/database";
import { queueKind } from "@/lib/centravity/followups";
import {
  canSendStep,
  deliveredVia,
  formatDay,
  formatWindow,
  sendResultToast,
  stepBadge,
  stepRow,
  useDealOutreach,
  useOutreachConfig,
} from "./useOutreach";

type Copy = { subject: string; body: string };

type OutreachComposerProps = {
  task: Tables<"task_queue">;
  onPatched: (id: string, patch: Partial<Tables<"task_queue">>) => void;
  initialStep?: OutreachStep;
  /** Inline QC Critic verdict + re-run, for surfaces without the Approval Drawer's Critic panel. */
  showCritic?: boolean;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Centravity cold outreach panel (Flight Deck + /pipelines): recipient, warmup cap, editable steps, compliance wall, and the send. */
export function OutreachComposer({ task, onPatched, initialStep, showCritic = false }: OutreachComposerProps) {
  const toast = useToast();
  const { config, refresh } = useOutreachConfig();
  const { steps, loading } = useDealOutreach(task.deal_id);
  const [active, setActive] = useState<OutreachStep>(initialStep ?? 1);
  const [edits, setEdits] = useState<Partial<Record<OutreachStep, Copy>>>({});
  const [pending, setPending] = useState<"save" | "send" | "critic" | "recipient" | null>(null);
  const [toDraft, setToDraft] = useState<string | null>(null);
  const [autoSchedule, setAutoSchedule] = useState(false);

  const row = stepRow(steps, active);
  const edit = edits[active];
  const copy: Copy = edit ?? { subject: row?.subject ?? "", body: row?.body_text ?? "" };
  const dirty = Boolean(edit && row && (edit.subject !== row.subject || edit.body !== row.body_text));
  const locked = !row || row.status === "sent" || row.status === "suppressed";
  const transport = config?.transport ?? "dry_run";
  const dryRun = transport === "dry_run";
  const capReached = Boolean(config && !dryRun && config.sent_today >= config.daily_cap);
  const recipient = steps[0];
  const recipientEditable = steps.some((step) => (SENDABLE_STATUSES as readonly string[]).includes(step.status));
  const criticLocked = task.status === "approved";
  const compliance = validateCentravityOutboundCopy({
    subject: copy.subject,
    text: copy.body,
    from: config?.from,
    replyTo: config?.reply_to,
  });

  const blocker = !task.critic_passed
    ? "Critic gate: the QC Critic must pass this sequence first"
    : !compliance.valid
      ? "Compliance wall: remove the carrier / Stoops references below"
      : dirty
        ? "Save your edits first"
        : !canSendStep(steps, active)
          ? locked
            ? undefined
            : `Send step ${active - 1} first`
          : undefined;
  const canSend = !locked && !blocker && pending === null;

  const sendLabel = capReached
    ? `Queue Step ${active} for next weekday (cap reached)`
    : active === 1
      ? dryRun
        ? "Approve & Send (Dry Run)"
        : `Approve & Send Step 1 via ${TRANSPORT_LABELS[transport]}`
      : dryRun
        ? `Send Step ${active} (Dry Run)`
        : `Send Step ${active} via ${TRANSPORT_LABELS[transport]}`;

  async function saveEdits() {
    if (!row || !edit) return;
    if (!edit.subject.trim() || !edit.body.trim()) {
      toast({ kind: "error", title: "Subject and body are required" });
      return;
    }
    if (!compliance.valid) {
      toast({ kind: "error", title: "Centravity compliance wall", body: compliance.violations.join("; ") });
      return;
    }
    setPending("save");
    const supabase = getSupabaseBrowserClient();
    const { error: rowError } = await supabase
      .from("outreach_emails")
      .update({ subject: edit.subject.trim(), body_text: edit.body.trim() })
      .eq("id", row.id);
    const payload = task.draft_payload && typeof task.draft_payload === "object" && !Array.isArray(task.draft_payload) ? task.draft_payload : {};
    const { data, error: taskError } = rowError
      ? { data: null, error: rowError }
      : await supabase
          .from("task_queue")
          .update({
            draft_payload: { ...payload, [emailSubjectField(active)]: edit.subject.trim(), [emailBodyField(active)]: edit.body.trim() },
          })
          .eq("id", task.id)
          .select()
          .single();
    setPending(null);
    if (taskError || !data) {
      toast({ kind: "error", title: "Save failed", body: taskError?.message });
      return;
    }
    onPatched(task.id, data);
    setEdits((current) => ({ ...current, [active]: undefined }));
    toast({ kind: "success", title: `Step ${active} saved`, body: "The send re-checks the compliance wall on the edited copy." });
  }

  async function send() {
    setPending("send");
    const result = await callStratt<SendOutreachResult>("/api/stratt/send-outreach", {
      task_id: task.id,
      step_number: active,
      ...(active === 1 && autoSchedule ? { auto_schedule_followups: true } : {}),
    });
    setPending(null);
    refresh();
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Send failed"), body: result.message });
      return;
    }
    const sent = result.data;
    onPatched(task.id, { status: sent.task_status as Tables<"task_queue">["status"] });
    const summary = sendResultToast(sent);
    toast({
      ...summary,
      body: sent.queued
        ? summary.body
        : `${sent.to_email}. Prospect at ${sent.deal_stage}.${
            sent.next_step
              ? ` Step ${sent.next_step.step_number} ${sent.followups === "scheduled" ? "auto-sends" : "due"} ${formatDay(sent.next_step.due_at)}.`
              : ""
          }`,
    });
    if (sent.next_step) setActive(sent.next_step.step_number);
  }

  async function saveRecipient() {
    if (toDraft === null || !task.deal_id) return;
    const email = toDraft.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(email)) {
      toast({ kind: "error", title: "Enter a valid email address" });
      return;
    }
    if (email === recipient?.to_email) {
      setToDraft(null);
      return;
    }
    setPending("recipient");
    const result = await callStratt<{ email: string; updated_rows: number }>("/api/centravity/recipient", { deal_id: task.deal_id, email });
    setPending(null);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Recipient update failed"), body: result.message });
      return;
    }
    setToDraft(null);
    toast({ kind: "success", title: "Recipient updated", body: `${result.data.updated_rows} unsent step(s) now go to ${result.data.email}.` });
  }

  async function rerunCritic() {
    setPending("critic");
    const result = await callStratt<CriticResult>("/api/stratt/critic", { task_id: task.id });
    setPending(null);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Critic failed to run"), body: result.message });
      return;
    }
    const verdict = result.data;
    onPatched(task.id, { critic_passed: verdict.passed, critic_notes: verdict.notes, status: verdict.passed ? "awaiting_layne" : "failed" });
    toast({
      kind: verdict.passed ? "success" : "error",
      title: verdict.passed ? "Critic passed - ready to send" : "Critic blocked this sequence",
      body: `Score ${verdict.score.toFixed(2)} (min ${verdict.min_score.toFixed(2)}). ${verdict.violations.slice(0, 2).join("; ")}`,
    });
  }

  const step1SentAt = stepRow(steps, 1)?.sent_at;

  return (
    <section className="rounded-lg border border-signal-cyan/30 bg-signal-cyan/5 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Mail className="h-4 w-4 text-signal-cyan" />
        <span className="text-sm font-medium text-ink">Cold Outreach</span>
        <Badge color={dryRun ? "#f59e0b" : "#10b981"}>
          {config ? (dryRun ? "dry run mode" : `${TRANSPORT_LABELS[transport]} live`) : "checking"}
        </Badge>
        {config && (
          <span className={`ml-auto font-mono text-[11px] ${capReached ? "text-signal-crimson" : "text-ink-dim"}`}>
            {config.sent_today} / {config.daily_cap} sent today{config.queued ? ` - ${config.queued} queued` : ""}
          </span>
        )}
      </div>

      {recipient && toDraft !== null ? (
        <form
          className="mb-2 flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void saveRecipient();
          }}
        >
          <label htmlFor={`to-${task.id}`} className="text-xs text-ink-dim">
            To:
          </label>
          <input
            id={`to-${task.id}`}
            type="email"
            value={toDraft}
            onChange={(e) => setToDraft(e.target.value)}
            disabled={pending !== null}
            autoFocus
            maxLength={254}
            className="min-w-0 flex-1 rounded-md border border-line bg-obsidian px-2 py-1 text-base text-ink outline-none focus:border-signal-cyan/50 md:text-xs"
          />
          <button
            type="submit"
            disabled={pending !== null}
            aria-label="Save recipient"
            className="rounded-md border border-signal-emerald/40 p-1.5 text-signal-emerald transition hover:bg-signal-emerald/10 disabled:opacity-40"
          >
            {pending === "recipient" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setToDraft(null)}
            disabled={pending !== null}
            aria-label="Cancel recipient edit"
            className="rounded-md border border-line p-1.5 text-ink-faint transition hover:text-ink disabled:opacity-40"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </form>
      ) : recipient ? (
        <p className="mb-2 flex flex-wrap items-center gap-1 text-xs text-ink-dim">
          To: <span className="text-ink">{recipient.to_name ? `${recipient.to_name} <${recipient.to_email}>` : recipient.to_email}</span>
          {recipient.agency_name ? ` - ${recipient.agency_name}` : ""}
          {recipientEditable && (
            <button
              type="button"
              onClick={() => setToDraft(recipient.to_email)}
              disabled={pending !== null}
              className="ml-1 inline-flex items-center gap-1 rounded px-1 text-[11px] text-signal-cyan transition hover:bg-signal-cyan/10 disabled:opacity-40"
            >
              <Pencil className="h-3 w-3" />
              Edit
            </button>
          )}
        </p>
      ) : (
        <p className="text-xs text-ink-faint">
          {loading ? "Loading sequence..." : "The three emails appear here once the Supervisor finishes drafting."}
        </p>
      )}
      {config && !config.postal_address_set && (
        <p className="mb-2 text-[11px] text-signal-gold">
          CENTRAVITY_POSTAL_ADDRESS is not set. CAN-SPAM requires a postal address before real sends.
        </p>
      )}

      {showCritic && steps.length > 0 && (
        <div
          className={`mb-2 rounded-md border p-2 ${task.critic_passed ? "border-signal-emerald/40 bg-signal-emerald/5" : "border-line bg-panel-raised/50"}`}
        >
          <div className="flex flex-wrap items-center gap-2">
            {pending === "critic" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-signal-cyan" />
            ) : task.critic_passed ? (
              <ShieldCheck className="h-3.5 w-3.5 text-signal-emerald" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5 text-ink-faint" />
            )}
            <span className="text-xs font-medium text-ink">QC Critic</span>
            <Badge color={task.critic_passed ? "#10b981" : "#8b98b0"} solid={task.critic_passed}>
              {pending === "critic" ? "evaluating" : task.critic_passed ? "passed" : "not passed"}
            </Badge>
            <button
              type="button"
              onClick={rerunCritic}
              disabled={pending !== null || criticLocked || dirty}
              title={criticLocked ? "Step 1 is approved; the Critic verdict is locked" : dirty ? "Save your edits first" : undefined}
              className="ml-auto flex min-h-11 items-center gap-1.5 rounded-md border border-line px-2.5 py-1 text-[11px] text-ink-dim transition hover:text-ink disabled:opacity-40 md:min-h-0"
            >
              <RefreshCw className={`h-3 w-3 ${pending === "critic" ? "animate-spin" : ""}`} />
              Re-run QC Critic
            </button>
          </div>
          <p className="mt-1.5 line-clamp-6 whitespace-pre-line text-[11px] text-ink-dim">{task.critic_notes ?? "No Critic verdict yet."}</p>
        </div>
      )}

      {steps.length > 0 && (
        <>
          <div className="mb-2 grid grid-cols-3 gap-1 rounded-lg border border-line bg-obsidian/50 p-1" role="tablist">
            {OUTREACH_STEPS.map((step) => {
              const badge = stepBadge(stepRow(steps, step));
              return (
                <button
                  key={step}
                  type="button"
                  role="tab"
                  aria-selected={active === step}
                  onClick={() => setActive(step)}
                  className={`flex min-h-11 flex-col items-center justify-center rounded-md px-1 py-1 text-[11px] transition md:min-h-0 ${
                    active === step ? "bg-panel-raised text-ink" : "text-ink-dim hover:text-ink"
                  }`}
                >
                  <span>Step {step}</span>
                  <span className="font-mono text-[9px] uppercase" style={{ color: badge.color }}>
                    {badge.label}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="mb-1 font-mono text-[10px] uppercase tracking-wider text-ink-faint">{STEP_LABELS[active]}</p>
          <input
            value={copy.subject}
            onChange={(e) => setEdits((current) => ({ ...current, [active]: { ...copy, subject: e.target.value } }))}
            disabled={locked || pending !== null}
            maxLength={200}
            aria-label={`Step ${active} subject`}
            className="mb-2 w-full rounded-md border border-line bg-obsidian px-3 py-2 text-base text-ink outline-none focus:border-signal-cyan/50 disabled:opacity-60 md:text-xs"
          />
          <textarea
            value={copy.body}
            onChange={(e) => setEdits((current) => ({ ...current, [active]: { ...copy, body: e.target.value } }))}
            disabled={locked || pending !== null}
            rows={10}
            maxLength={5000}
            aria-label={`Step ${active} body`}
            className="w-full resize-y rounded-md border border-line bg-obsidian p-3 text-base leading-relaxed text-ink outline-none focus:border-signal-cyan/50 disabled:opacity-60 md:text-xs"
          />

          {!compliance.valid && (
            <div role="alert" className="mt-2 rounded-md border border-signal-crimson/40 bg-signal-crimson/10 p-2 text-[11px] text-signal-crimson">
              <p className="mb-1 flex items-center gap-1.5 font-semibold">
                <ShieldAlert className="h-3.5 w-3.5" />
                Centravity compliance wall: this copy cannot be approved, queued, or sent
              </p>
              <ul className="list-disc space-y-0.5 pl-5">
                {compliance.violations.map((violation) => (
                  <li key={violation}>{violation}</li>
                ))}
              </ul>
            </div>
          )}

          <p className="mt-1 text-[11px] text-ink-faint">
            {row?.status === "sent"
              ? `Sent ${formatDay(row.sent_at)} (${deliveredVia(row.resend_id)})`
              : row && queueKind(row) === "follow_up"
                ? `Scheduled follow-up - auto-sends ${formatWindow(row.scheduled_for)} unless the deal moves on or you pause it`
                : row?.status === "queued"
                ? `Warmup cap queued - sends ${formatWindow(row.scheduled_for)} in the morning window`
                : row?.status === "suppressed"
                  ? row.error_note ?? "Suppressed"
                  : row?.status === "failed"
                    ? `Last attempt failed: ${row.error_note ?? "unknown error"}`
                    : active > 1 && step1SentAt
                      ? `Due ${formatDay(stepDueAt(step1SentAt, active))}`
                      : "Opt-out line, postal address, and the compliance wall are enforced at send time."}
          </p>

          {active === 1 && !locked && (
            <label className="mt-2 flex items-start gap-2 text-[11px] text-ink-dim">
              <input
                type="checkbox"
                checked={autoSchedule}
                onChange={(e) => setAutoSchedule(e.target.checked)}
                disabled={pending !== null}
                className="mt-0.5 accent-signal-cyan"
              />
              <span>
                Auto-schedule Step 2 (+3 business days) &amp; Step 3 (+7 business days)
                <span className="block text-ink-faint">
                  Sends at 8:00 AM PT on weekdays. Cancels automatically if the deal replies, books, converts, or is lost.
                </span>
              </span>
            </label>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-2">
            {!locked && (
              <button
                type="button"
                onClick={saveEdits}
                disabled={!dirty || pending !== null || !compliance.valid}
                title={dirty ? undefined : "No unsaved edits"}
                className="flex min-h-11 items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-xs text-ink-dim transition hover:text-ink disabled:opacity-40 md:min-h-0"
              >
                {pending === "save" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Save Draft
              </button>
            )}
            {!locked && (
              <button
                type="button"
                onClick={send}
                disabled={!canSend}
                title={blocker}
                className="ml-auto flex min-h-11 items-center gap-1.5 rounded-md bg-signal-cyan px-3 py-1.5 text-xs font-semibold text-obsidian transition hover:bg-signal-cyan/90 disabled:opacity-40 md:min-h-0"
              >
                {pending === "send" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                {sendLabel}
              </button>
            )}
          </div>
          {blocker && !locked && <p className="mt-1 text-right text-[11px] text-ink-faint">{blocker}</p>}
        </>
      )}
    </section>
  );
}
