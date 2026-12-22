"use client";

import { useState } from "react";
import { Loader2, Mail, Save, Send } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { useToast } from "@/components/ui/Toast";
import {
  OUTREACH_STEPS,
  STEP_LABELS,
  emailBodyField,
  emailSubjectField,
  stepDueAt,
  type OutreachStep,
  type SendOutreachResult,
} from "@/lib/centravity/sequence";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Tables } from "@/types/database";
import {
  OUTREACH_STATUS_COLORS,
  canSendStep,
  formatDay,
  isDryRunId,
  stepRow,
  useDealOutreach,
  useOutreachConfig,
} from "./useOutreach";

type Copy = { subject: string; body: string };

type OutreachComposerProps = {
  task: Tables<"task_queue">;
  onPatched: (id: string, patch: Partial<Tables<"task_queue">>) => void;
};

/** Approval Drawer panel for Centravity cold outreach: recipient, cap, editable steps, and the Resend send. */
export function OutreachComposer({ task, onPatched }: OutreachComposerProps) {
  const toast = useToast();
  const { config, refresh } = useOutreachConfig();
  const { steps, loading } = useDealOutreach(task.deal_id);
  const [active, setActive] = useState<OutreachStep>(1);
  const [edits, setEdits] = useState<Partial<Record<OutreachStep, Copy>>>({});
  const [pending, setPending] = useState<"save" | "send" | null>(null);

  const row = stepRow(steps, active);
  const edit = edits[active];
  const copy: Copy = edit ?? { subject: row?.subject ?? "", body: row?.body_text ?? "" };
  const dirty = Boolean(edit && row && (edit.subject !== row.subject || edit.body !== row.body_text));
  const locked = !row || row.status === "sent" || row.status === "suppressed";
  const dryRun = !config?.resend_configured;
  const capReached = Boolean(config && !dryRun && config.sent_24h >= config.daily_cap);
  const recipient = steps[0];

  const blocker = !task.critic_passed
    ? "Critic gate: the QC Critic must pass this sequence first"
    : dirty
      ? "Save your edits first"
      : capReached
        ? "Daily send cap reached"
        : !canSendStep(steps, active)
          ? locked
            ? undefined
            : `Send step ${active - 1} first`
          : undefined;
  const canSend = !locked && !blocker && pending === null;

  const sendLabel =
    active === 1
      ? dryRun
        ? "Approve & Send (Dry Run)"
        : "Approve & Send Step 1 via Resend"
      : dryRun
        ? `Send Step ${active} (Dry Run)`
        : `Send Step ${active} via Resend`;

  async function saveEdits() {
    if (!row || !edit) return;
    if (!edit.subject.trim() || !edit.body.trim()) {
      toast({ kind: "error", title: "Subject and body are required" });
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
    toast({ kind: "success", title: `Step ${active} saved`, body: "The send re-checks forbidden terms on the edited copy." });
  }

  async function send() {
    setPending("send");
    const result = await callStratt<SendOutreachResult>("/api/stratt/send-outreach", { task_id: task.id, step_number: active });
    setPending(null);
    refresh();
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Send failed"), body: result.message });
      return;
    }
    const sent = result.data;
    onPatched(task.id, { status: sent.task_status as Tables<"task_queue">["status"] });
    toast({
      kind: "success",
      title: sent.dry_run ? `Step ${sent.step_number} recorded (dry run)` : `Step ${sent.step_number} sent via Resend`,
      body: `${sent.to_email}. Prospect at ${sent.deal_stage}.${
        sent.next_step ? ` Step ${sent.next_step.step_number} due ${formatDay(sent.next_step.due_at)}.` : ""
      }`,
    });
    if (sent.next_step) setActive(sent.next_step.step_number);
  }

  const step1SentAt = stepRow(steps, 1)?.sent_at;

  return (
    <section className="rounded-lg border border-signal-cyan/30 bg-signal-cyan/5 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Mail className="h-4 w-4 text-signal-cyan" />
        <span className="text-sm font-medium text-ink">Resend Outreach</span>
        <Badge color={dryRun ? "#f59e0b" : "#10b981"}>{config ? (dryRun ? "dry run mode" : "resend live") : "checking"}</Badge>
        {config && (
          <span className={`ml-auto font-mono text-[11px] ${capReached ? "text-signal-crimson" : "text-ink-dim"}`}>
            {config.sent_24h} / {config.daily_cap} sent today
          </span>
        )}
      </div>

      {recipient ? (
        <p className="mb-2 text-xs text-ink-dim">
          To <span className="text-ink">{recipient.to_name ? `${recipient.to_name} <${recipient.to_email}>` : recipient.to_email}</span>
          {recipient.agency_name ? ` - ${recipient.agency_name}` : ""}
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

      {steps.length > 0 && (
        <>
          <div className="mb-2 grid grid-cols-3 gap-1 rounded-lg border border-line bg-obsidian/50 p-1" role="tablist">
            {OUTREACH_STEPS.map((step) => {
              const status = stepRow(steps, step)?.status ?? "draft";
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
                  <span className="font-mono text-[9px] uppercase" style={{ color: OUTREACH_STATUS_COLORS[status] }}>
                    {status.replace(/_/g, " ")}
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

          <p className="mt-1 text-[11px] text-ink-faint">
            {row?.status === "sent"
              ? `Sent ${formatDay(row.sent_at)}${isDryRunId(row.resend_id) ? " (dry run, not delivered)" : ` - Resend ${row.resend_id}`}`
              : row?.status === "suppressed"
                ? row.error_note ?? "Suppressed"
                : row?.status === "failed"
                  ? `Last attempt failed: ${row.error_note ?? "unknown error"}`
                  : active > 1 && step1SentAt
                    ? `Due ${formatDay(stepDueAt(step1SentAt, active))}`
                    : "Opt-out line and postal address are enforced at send time."}
          </p>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            {dirty && (
              <button
                type="button"
                onClick={saveEdits}
                disabled={pending !== null}
                className="flex min-h-11 items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-xs text-ink-dim transition hover:text-ink disabled:opacity-40 md:min-h-0"
              >
                {pending === "save" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Save step {active}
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
