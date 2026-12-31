"use client";

import { useMemo, useState } from "react";
import { Loader2, Mail, Sparkles } from "lucide-react";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useToast } from "@/components/ui/Toast";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { recipientViolation } from "@/lib/centravity/compliance";
import { isOutreachClosed } from "@/lib/centravity/sequence";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import { humanize } from "@/lib/workspaces";
import type { Tables } from "@/types/database";
import { OutreachComposer } from "./OutreachComposer";
import { useDealOutreach } from "./useOutreach";

const OUTREACH_SKILL = "cold_demo_outreach";
const IN_FLIGHT = ["researching", "drafting", "qc_review"];

type DraftResponse = { ok: true; drafting: string; task_id: string | null };

const DRAFT_OUTCOMES: Record<string, string> = {
  "skipped:gemini_not_configured": "GEMINI_API_KEY is not set, so the Supervisor cannot draft.",
  "skipped:already_contacted": "Step 1 was already sent; the sequence cannot be re-drafted.",
  "skipped:drafting_in_progress": "The Supervisor is already drafting this sequence.",
  "skipped:already_drafted": "A sequence already exists for this prospect.",
  "skipped:carrier_inbox": "The recipient is a corporate @statefarm.com inbox. Change the To: address first.",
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

  const storedEmail = metaText(deal, "email");
  const carrierInbox = recipientViolation(storedEmail);
  const email = carrierInbox ? null : storedEmail;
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

      {carrierInbox && steps.length === 0 && (
        <p role="alert" className="rounded-md border border-signal-crimson/40 bg-signal-crimson/10 p-2 text-[11px] text-signal-crimson">
          {carrierInbox}. Enter the agent&apos;s own inbox below.
        </p>
      )}

      {!email && !closed && steps.length === 0 && (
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

      {task && steps.length > 0 && <OutreachComposer key={task.id} task={task} onPatched={patchLocal} showCritic />}
    </section>
  );
}
