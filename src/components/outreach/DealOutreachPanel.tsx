"use client";

import { useMemo, useState } from "react";
import { CalendarClock, Loader2, Mail, Pause, Play, Sparkles, XCircle } from "lucide-react";
import { followupControls, followupState, queueKind, type FollowupState } from "@/lib/centravity/followups";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useToast } from "@/components/ui/Toast";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { isOutreachClosed } from "@/lib/centravity/sequence";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import { humanize } from "@/lib/workspaces";
import type { Tables } from "@/types/database";
import { OutreachComposer } from "./OutreachComposer";
import { formatWindow, useDealOutreach, type OutreachRow } from "./useOutreach";

type FollowupAction = "pause" | "cancel" | "resume";
type FollowupResponse = { ok: true; action: FollowupAction; state: FollowupState; steps: { step_number: number; scheduled_for: string | null }[] };

const ACTION_TOASTS: Record<FollowupAction, string> = {
  pause: "Follow-ups paused",
  cancel: "Follow-ups cancelled",
  resume: "Follow-ups rescheduled",
};

const INBOUND_LABELS: Record<string, string> = {
  reply: "Prospect replied",
  opt_out: "Opted out by reply",
  bounce: "Email bounced",
  auto_reply: "Auto-reply (sequence continues)",
};

/** metadata.last_inbound, written by the Make.com Gmail reply & bounce webhook. */
function lastInbound(deal: Tables<"pipeline_deals">) {
  const meta = deal.metadata && typeof deal.metadata === "object" && !Array.isArray(deal.metadata) ? deal.metadata : {};
  const value = meta.last_inbound;
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.kind !== "string") return null;
  const text = (key: string) => (typeof value[key] === "string" ? (value[key] as string) : "");
  return { kind: value.kind, at: text("at"), subject: text("subject"), excerpt: text("excerpt") };
}

/** Pause / Cancel / Resume for auto-scheduled Steps 2 and 3. */
function FollowupControls({ deal, steps }: { deal: Tables<"pipeline_deals">; steps: OutreachRow[] }) {
  const toast = useToast();
  const [pending, setPending] = useState<FollowupAction | null>(null);
  const state = followupState(deal.metadata);
  const controls = followupControls(steps, state, deal.stage);
  if (!controls.pause && !controls.resume && !controls.pending) return null;

  const scheduled = steps.filter((row) => row.step_number > 1 && row.status === "queued");
  const summary = controls.pending
    ? "Steps 2 and 3 auto-schedule once the warmup-capped Step 1 goes out."
    : scheduled.length
      ? scheduled
          .map((row) => `Step ${row.step_number} ${queueKind(row) === "follow_up" ? "auto-sends" : "cap-queued for"} ${formatWindow(row.scheduled_for)}`)
          .join(" · ")
      : "Follow-ups are paused. Send them manually from the composer, or resume the schedule.";

  async function run(action: FollowupAction) {
    setPending(action);
    const result = await callStratt<FollowupResponse>("/api/centravity/followups", { deal_id: deal.id, action });
    setPending(null);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Follow-up update failed"), body: result.message });
      return;
    }
    const steps = result.data.steps;
    toast({
      kind: "success",
      title: ACTION_TOASTS[action],
      body: steps.length
        ? steps.map((step) => `Step ${step.step_number}${step.scheduled_for ? ` → ${formatWindow(step.scheduled_for)}` : ""}`).join(" · ")
        : "No unsent follow-ups remained.",
    });
  }

  const button =
    "flex min-h-11 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition disabled:opacity-40 md:min-h-0";
  return (
    <div className="rounded-md border border-signal-indigo/40 bg-signal-indigo/5 p-2.5">
      <p className="flex items-start gap-1.5 text-[11px] text-ink-dim">
        <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-signal-indigo" />
        <span>{summary}</span>
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {controls.pause && (
          <button type="button" onClick={() => run("pause")} disabled={pending !== null} className={`${button} border-line text-ink-dim hover:text-ink`}>
            {pending === "pause" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Pause className="h-3 w-3" />}
            Pause Scheduled Follow-ups
          </button>
        )}
        {controls.resume && (
          <button
            type="button"
            onClick={() => run("resume")}
            disabled={pending !== null}
            className={`${button} border-signal-cyan/50 text-signal-cyan hover:bg-signal-cyan/10`}
          >
            {pending === "resume" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
            Resume Follow-ups
          </button>
        )}
        {controls.cancel && (
          <button
            type="button"
            onClick={() => run("cancel")}
            disabled={pending !== null}
            className={`${button} border-signal-crimson/40 text-signal-crimson hover:bg-signal-crimson/10`}
          >
            {pending === "cancel" ? <Loader2 className="h-3 w-3 animate-spin" /> : <XCircle className="h-3 w-3" />}
            Cancel Follow-ups
          </button>
        )}
      </div>
    </div>
  );
}

const OUTREACH_SKILL = "cold_demo_outreach";
const IN_FLIGHT = ["researching", "drafting", "qc_review"];

type DraftResponse = { ok: true; drafting: string; task_id: string | null };

const DRAFT_OUTCOMES: Record<string, string> = {
  "skipped:gemini_not_configured": "GEMINI_API_KEY is not set, so the Supervisor cannot draft.",
  "skipped:already_contacted": "Step 1 was already sent; the sequence cannot be re-drafted.",
  "skipped:drafting_in_progress": "The Supervisor is already drafting this sequence.",
  "skipped:already_drafted": "A sequence already exists for this prospect.",
};

function metaText(deal: Tables<"pipeline_deals">, key: string) {
  const meta = deal.metadata && typeof deal.metadata === "object" && !Array.isArray(deal.metadata) ? deal.metadata : {};
  const value = (meta as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Deal drawer: the full Centravity Outreach Composer, or the Draft 3-Step Sequence entry point. */
export function DealOutreachPanel({ deal }: { deal: Tables<"pipeline_deals"> }) {
  const toast = useToast();
  const { rows: tasks, loading: tasksLoading, patchLocal } = useRealtimeTable("task_queue", { orderBy: "created_at" });
  const { steps, loading: stepsLoading } = useDealOutreach(deal.id);
  const [drafting, setDrafting] = useState(false);
  const [emailDraft, setEmailDraft] = useState("");
  const [savingEmail, setSavingEmail] = useState(false);

  const task = useMemo(() => {
    const linkedId = steps.find((row) => row.task_id)?.task_id;
    const candidates = tasks.filter((candidate) => candidate.deal_id === deal.id && candidate.skill_name === OUTREACH_SKILL);
    return candidates.find((candidate) => candidate.id === linkedId) ?? candidates[0] ?? null;
  }, [tasks, steps, deal.id]);

  const email = metaText(deal, "email");
  const inbound = lastInbound(deal);
  const closed = isOutreachClosed(deal.stage);
  const inFlight = Boolean(task && IN_FLIGHT.includes(task.status));
  const anySent = steps.some((row) => row.status === "sent");
  const draftFailed = task?.status === "failed";
  const showDraftButton = !closed && !anySent && !inFlight && (steps.length === 0 || draftFailed || !task);

  async function draftSequence() {
    setDrafting(true);
    const result = await callStratt<DraftResponse>("/api/centravity/draft-sequence", { deal_id: deal.id });
    setDrafting(false);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Drafting failed to start"), body: result.message });
      return;
    }
    const outcome = result.data.drafting;
    toast(
      outcome === "queued"
        ? { kind: "success", title: "Drafting 3-step sequence", body: "Supervisor draft + QC Critic run in the background; this panel updates live." }
        : { kind: "info", title: "Nothing to draft", body: DRAFT_OUTCOMES[outcome] ?? humanize(outcome.replace("skipped:", "")) },
    );
  }

  async function saveEmail() {
    const value = emailDraft.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      toast({ kind: "error", title: "Enter a valid email address" });
      return;
    }
    setSavingEmail(true);
    const result = await callStratt<{ email: string }>("/api/centravity/recipient", { deal_id: deal.id, email: value });
    setSavingEmail(false);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Recipient update failed"), body: result.message });
      return;
    }
    setEmailDraft("");
    toast({ kind: "success", title: "Recipient saved", body: value });
  }

  if (tasksLoading || stepsLoading) {
    return (
      <section>
        <SectionLabel>Cold outreach</SectionLabel>
        <p className="flex items-center gap-2 text-xs text-ink-faint">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading sequence...
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-2">
      <SectionLabel>Cold outreach</SectionLabel>

      {closed && (
        <p className="text-[11px] text-ink-faint">
          Prospect is at {humanize(deal.stage)}; cold outreach is closed and unsent steps are suppressed.
        </p>
      )}

      {inbound && (
        <div className="rounded-md border border-line bg-obsidian/60 p-2.5 text-[11px] text-ink-dim">
          <p className="font-mono text-[10px] uppercase tracking-wider text-ink-faint">
            {INBOUND_LABELS[inbound.kind] ?? humanize(inbound.kind)}
            {inbound.at ? ` · ${new Date(inbound.at).toLocaleString()}` : ""}
          </p>
          {inbound.subject && <p className="mt-1 text-ink">{inbound.subject}</p>}
          {inbound.excerpt && <p className="mt-0.5 line-clamp-3 whitespace-pre-line">{inbound.excerpt}</p>}
        </div>
      )}

      {inFlight && (
        <div className="flex items-center gap-2 rounded-md border border-signal-indigo/40 bg-signal-indigo/5 p-2.5 text-xs text-ink-dim">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-signal-indigo" />
          <span>
            Supervisor drafting ({humanize(task!.status)})... the composer opens here when the QC Critic finishes.
          </span>
        </div>
      )}

      {draftFailed && (
        <p className="whitespace-pre-line rounded-md border border-signal-crimson/40 bg-signal-crimson/10 p-2 text-[11px] text-signal-crimson">
          {task?.critic_notes ?? "The last drafting attempt failed."}
        </p>
      )}

      {!email && !closed && (
        <form
          className="flex items-center gap-1.5 rounded-md border border-signal-gold/40 bg-signal-gold/5 p-2"
          onSubmit={(event) => {
            event.preventDefault();
            void saveEmail();
          }}
        >
          <label htmlFor={`deal-email-${deal.id}`} className="shrink-0 text-xs text-signal-gold">
            To:
          </label>
          <input
            id={`deal-email-${deal.id}`}
            type="email"
            placeholder="owner@agency.com"
            value={emailDraft}
            onChange={(e) => setEmailDraft(e.target.value)}
            disabled={savingEmail}
            maxLength={254}
            className="min-w-0 flex-1 rounded-md border border-line bg-obsidian px-2 py-1 text-base text-ink outline-none focus:border-signal-cyan/50 md:text-xs"
          />
          <button
            type="submit"
            disabled={savingEmail || !emailDraft.trim()}
            className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-ink-dim transition hover:text-ink disabled:opacity-40"
          >
            {savingEmail ? <Loader2 className="h-3 w-3 animate-spin" /> : <Mail className="h-3 w-3" />}
            Save
          </button>
        </form>
      )}

      {showDraftButton && (
        <button
          type="button"
          onClick={draftSequence}
          disabled={drafting || !email}
          title={email ? undefined : "Add a recipient email first"}
          className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md border border-signal-cyan/50 bg-signal-cyan/10 px-3 py-2 text-xs font-semibold text-signal-cyan transition hover:bg-signal-cyan/20 disabled:opacity-40 md:min-h-0"
        >
          {drafting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          {steps.length ? "Re-draft 3-Step Sequence" : "Draft 3-Step Sequence"}
        </button>
      )}

      {steps.length > 0 && <FollowupControls deal={deal} steps={steps} />}

      {task && steps.length > 0 && <OutreachComposer key={task.id} task={task} onPatched={patchLocal} showCritic />}
    </section>
  );
}
