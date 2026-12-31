/**
 * Client-safe rules for auto-scheduled follow-ups (Steps 2 and 3), shared by the sender, the weekday cron drain,
 * POST /api/centravity/followups, and the deal drawer. Kept pure so tests/followups.test.ts can pin them down.
 */
import type { Json, Tables } from "@/types/database";
import {
  STEP_OFFSET_BUSINESS_DAYS,
  isOutreachClosed,
  nextWeekdayWindow,
  sendWindowStart,
  stepDueAt,
  windowOnOrAfter,
  type OutreachStep,
} from "./sequence";

type Row = Pick<Tables<"outreach_emails">, "step_number" | "status" | "sent_at" | "scheduled_for" | "error_note">;

/** `error_note` prefix that marks a queued row as an auto-scheduled follow-up rather than a warmup-cap overflow. */
export const FOLLOW_UP_NOTE = "Scheduled follow-up";

export const followUpNote = (step: OutreachStep) =>
  `${FOLLOW_UP_NOTE}: Step ${step} auto-scheduled +${STEP_OFFSET_BUSINESS_DAYS[step]} business days after Step 1.`;

export type QueueKind = "follow_up" | "warmup_cap";

export function queueKind(row: Pick<Row, "status" | "error_note">): QueueKind | null {
  if (row.status !== "queued") return null;
  return row.error_note?.startsWith(FOLLOW_UP_NOTE) ? "follow_up" : "warmup_cap";
}

/** Rows a schedule or resume may (re)queue: unsent and not already waiting in the queue. */
const SCHEDULABLE = ["draft", "ready_to_send", "failed"];

export const FOLLOWUP_STATES = ["pending", "scheduled", "paused", "cancelled"] as const;
export type FollowupState = (typeof FOLLOWUP_STATES)[number];

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** The opt-in state on `pipeline_deals.metadata.followups`, or null when the prospect never opted in. */
export function followupState(metadata: Json | undefined): FollowupState | null {
  const state = asRecord(asRecord(metadata).followups).state;
  return (FOLLOWUP_STATES as readonly unknown[]).includes(state) ? (state as FollowupState) : null;
}

export function withFollowupState(metadata: Json | undefined, state: FollowupState, now = new Date()) {
  return { ...asRecord(metadata), followups: { state, updated_at: now.toISOString() } } as { [key: string]: Json | undefined };
}

export type ScheduledStep = { step: OutreachStep; scheduled_for: string };

/** Steps 2 and 3 at their +3 / +7 business-day windows, measured from step 1's real send time. */
export function followUpSchedule(step1SentAt: string, rows: Row[]): ScheduledStep[] {
  return rows
    .filter((row) => row.step_number > 1 && SCHEDULABLE.includes(row.status))
    .sort((a, b) => a.step_number - b.step_number)
    .map((row) => {
      const step = row.step_number as OutreachStep;
      return { step, scheduled_for: stepDueAt(step1SentAt, step)!.toISOString() };
    });
}

/**
 * Resume after a pause: each unsent follow-up keeps its original window unless that has passed, and Step 3
 * always lands at least one weekday window after Step 2 so they never go out the same morning.
 */
export function resumeSchedule(step1SentAt: string, rows: Row[], now = new Date()): ScheduledStep[] {
  let floor = windowOnOrAfter(now);
  const out: ScheduledStep[] = [];
  for (const row of [...rows].filter((candidate) => candidate.step_number > 1).sort((a, b) => a.step_number - b.step_number)) {
    if (row.status === "queued" && row.scheduled_for) {
      floor = nextWeekdayWindow(new Date(row.scheduled_for));
      continue;
    }
    if (!SCHEDULABLE.includes(row.status)) continue;
    const step = row.step_number as OutreachStep;
    const original = stepDueAt(step1SentAt, step)!;
    const due = original.getTime() >= floor.getTime() ? original : floor;
    out.push({ step, scheduled_for: due.toISOString() });
    floor = nextWeekdayWindow(due);
  }
  return out;
}

export type DrainDecision = { action: "send" } | { action: "defer"; reason: string } | { action: "suppress"; reason: string };

/**
 * What the weekday cron does with one due queued row. A closed prospect is suppressed; a step whose
 * predecessor is unsent (or went out this morning) waits for the next window instead of failing.
 */
export function drainDecision(row: Row, siblings: Row[], dealStage: string | null, now = new Date()): DrainDecision {
  if (dealStage === null) return { action: "suppress", reason: "Prospect card no longer exists; follow-ups cancelled." };
  if (isOutreachClosed(dealStage)) return { action: "suppress", reason: `Prospect moved to ${dealStage}; follow-ups cancelled.` };
  if (row.step_number > 1) {
    const previous = siblings.find((candidate) => candidate.step_number === row.step_number - 1);
    if (previous?.status !== "sent") return { action: "defer", reason: `Step ${row.step_number - 1} has not been sent yet.` };
    if (previous.sent_at && Date.parse(previous.sent_at) >= sendWindowStart(now).getTime()) {
      return { action: "defer", reason: `Step ${row.step_number - 1} went out today.` };
    }
  }
  return { action: "send" };
}

export type FollowupControls = { pause: boolean; resume: boolean; cancel: boolean; pending: boolean };

/** Which deal-drawer follow-up buttons apply right now. */
export function followupControls(rows: Row[], state: FollowupState | null, stage: string): FollowupControls {
  const none = { pause: false, resume: false, cancel: false, pending: false };
  if (isOutreachClosed(stage)) return none;
  const step1 = rows.find((row) => row.step_number === 1);
  const followUps = rows.filter((row) => row.step_number > 1);
  const pending = state === "pending" && step1?.status === "queued";
  const pause = followUps.some((row) => row.status === "queued");
  const resume = state === "paused" && step1?.status === "sent" && followUps.some((row) => SCHEDULABLE.includes(row.status));
  return { pause, resume, cancel: pause || resume || pending, pending };
}
