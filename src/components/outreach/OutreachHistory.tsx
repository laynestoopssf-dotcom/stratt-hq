"use client";

import { useState } from "react";
import { Loader2, Send } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useToast } from "@/components/ui/Toast";
import { OUTREACH_STEPS, stepDueAt, type OutreachStep, type SendOutreachResult } from "@/lib/centravity/sequence";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import type { Tables } from "@/types/database";
import {
  OUTREACH_STATUS_COLORS,
  canSendStep,
  formatDay,
  isDryRunId,
  sendResultToast,
  stepRow,
  useDealOutreach,
  useOutreachConfig,
} from "./useOutreach";

const FOLLOW_UP_LABELS: Partial<Record<OutreachStep, string>> = { 2: "Send Follow-Up Step 2", 3: "Send Step 3" };

/** Deal Inspector: delivery history for a Centravity prospect plus the step 2 / 3 follow-up sends. */
export function OutreachHistory({ deal }: { deal: Tables<"pipeline_deals"> }) {
  const toast = useToast();
  const { config, refresh } = useOutreachConfig();
  const { steps, loading } = useDealOutreach(deal.id);
  const [sending, setSending] = useState<OutreachStep | null>(null);

  if (loading || steps.length === 0) return null;

  const dryRun = !config || config.transport === "dry_run";
  const step1SentAt = stepRow(steps, 1)?.sent_at;
  const followUpsOpen = deal.stage === "sequence_active";

  async function send(step: OutreachStep, taskId: string) {
    setSending(step);
    const result = await callStratt<SendOutreachResult>("/api/stratt/send-outreach", { task_id: taskId, step_number: step });
    setSending(null);
    refresh();
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Send failed"), body: result.message });
      return;
    }
    toast(sendResultToast(result.data));
  }

  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <SectionLabel>Outreach delivery</SectionLabel>
        {config && (
          <span className="font-mono text-[10px] text-ink-faint">
            {dryRun ? "dry run mode - " : ""}
            {config.sent_today} / {config.daily_cap} sent today{config.queued ? ` - ${config.queued} queued` : ""}
          </span>
        )}
      </div>
      <ol className="space-y-2">
        {OUTREACH_STEPS.map((step) => {
          const row = stepRow(steps, step);
          if (!row) return null;
          const due = step > 1 ? stepDueAt(step1SentAt, step) : null;
          const label = FOLLOW_UP_LABELS[step];
          const showSend = followUpsOpen && label && row.task_id && canSendStep(steps, step);
          return (
            <li key={row.id} className="rounded-md border border-line bg-obsidian/50 p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] text-ink">Step {step}</span>
                <Badge color={OUTREACH_STATUS_COLORS[row.status] ?? "#8b98b0"}>{row.status.replace(/_/g, " ")}</Badge>
                <span className="ml-auto text-[11px] text-ink-faint">
                  {row.status === "sent"
                    ? `${formatDay(row.sent_at)}${isDryRunId(row.resend_id) ? " (dry run)" : ""}`
                    : row.status === "queued"
                      ? `sends ${formatDay(row.scheduled_for)}`
                      : due
                      ? `due ${formatDay(due)}`
                      : ""}
                </span>
              </div>
              <p className="mt-1 truncate text-xs text-ink-dim">{row.subject}</p>
              {(row.status === "failed" || row.status === "suppressed" || row.status === "queued") && row.error_note && (
                <p className="mt-1 text-[11px] text-ink-faint">{row.error_note}</p>
              )}
              {showSend && (
                <button
                  type="button"
                  disabled={sending !== null}
                  onClick={() => send(step, row.task_id!)}
                  className="mt-2 flex min-h-11 items-center gap-1.5 rounded-md bg-signal-cyan px-3 py-1.5 text-xs font-semibold text-obsidian transition hover:bg-signal-cyan/90 disabled:opacity-40 md:min-h-0"
                >
                  {sending === step ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  {label}
                  {dryRun ? " (Dry Run)" : ""}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
