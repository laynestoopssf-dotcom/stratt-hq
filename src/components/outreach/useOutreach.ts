"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { callStratt } from "@/lib/stratt/api";
import { TRANSPORT_LABELS, type OutreachConfig, type OutreachStep, type SendOutreachResult } from "@/lib/centravity/sequence";
import type { Tables } from "@/types/database";

export type OutreachRow = Tables<"outreach_emails">;

export const OUTREACH_STATUS_COLORS: Record<string, string> = {
  draft: "#8b98b0",
  ready_to_send: "#06b6d4",
  queued: "#6366f1",
  sent: "#10b981",
  suppressed: "#f59e0b",
  failed: "#ef4444",
};

/** Active transport + today's (America/Los_Angeles) warmup usage from GET /api/stratt/send-outreach (no secrets). */
export function useOutreachConfig() {
  const [config, setConfig] = useState<OutreachConfig | null>(null);

  const refresh = useCallback(() => {
    void callStratt<OutreachConfig>("/api/stratt/send-outreach").then((result) => {
      if (result.ok) setConfig(result.data);
    });
  }, []);

  useEffect(refresh, [refresh]);
  return { config, refresh };
}

/** The three live sequence steps for one prospect card. */
export function useDealOutreach(dealId: string | null) {
  const { rows, loading } = useRealtimeTable("outreach_emails", { orderBy: "step_number", ascending: true });
  const steps = useMemo(
    () => rows.filter((row) => row.deal_id === dealId).sort((a, b) => a.step_number - b.step_number),
    [rows, dealId],
  );
  return { steps, loading };
}

export const stepRow = (steps: OutreachRow[], step: number) => steps.find((row) => row.step_number === step);

export function canSendStep(steps: OutreachRow[], step: OutreachStep) {
  const row = stepRow(steps, step);
  if (!row || row.status === "sent" || row.status === "suppressed") return false;
  return step === 1 || stepRow(steps, step - 1)?.status === "sent";
}

export const isDryRunId = (resendId: string | null) => Boolean(resendId?.startsWith("dry_run_"));

/** Which provider delivered a sent row, from its stored provider id. */
export function deliveredVia(resendId: string | null) {
  if (!resendId || isDryRunId(resendId)) return "dry run, not delivered";
  return resendId.startsWith("make:") ? "Gmail via Make.com" : `Resend ${resendId}`;
}

export function formatDay(value: Date | string | null | undefined) {
  if (!value) return "-";
  return new Date(value).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/** Toast copy for a send result: sent, recorded as a dry run, or queued past the warmup cap. */
export function sendResultToast(result: SendOutreachResult) {
  if (result.queued) {
    return {
      kind: "info" as const,
      title: `Step ${result.step_number} queued`,
      body: `Warmup cap ${result.sent_today} / ${result.daily_cap} reached. Sends ${formatDay(result.scheduled_for)} in the morning window.`,
    };
  }
  return {
    kind: "success" as const,
    title: result.dry_run
      ? `Step ${result.step_number} recorded (dry run)`
      : `Step ${result.step_number} sent via ${TRANSPORT_LABELS[result.transport]}`,
    body: `${result.to_email} - ${result.sent_today} / ${result.daily_cap} sent today`,
  };
}
