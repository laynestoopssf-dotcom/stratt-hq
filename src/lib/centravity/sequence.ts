/** Client-safe Centravity cold-outreach sequence rules shared by the API routes and the cockpit UI. */
import type { Json } from "@/types/database";

export const CENTRAVITY_TRACK = "saas_pipeline";

/** Beta 2.0 seat: first 60 days free, then $75/mo locked in for life. */
export const BETA_PRICE_CENTS = 7500;
export const BETA_PLAN = "beta_75";
/** Stage key predates Beta 2.0 pricing; renaming it would need a data migration across deals and the Cal webhook. */
export const BETA_STAGE = "beta_50";

type BetaDeal = { value_cents: number; metadata: Json };

/** Seeds the Beta 2.0 seat value and plan when a Centravity card lands in Beta with no value set. */
export function betaDefaults(workspaceId: string, stage: string, deal: BetaDeal): { value_cents?: number; metadata?: { [key: string]: Json | undefined } } {
  if (workspaceId !== "centravity" || stage !== BETA_STAGE || deal.value_cents) return {};
  const metadata = deal.metadata && typeof deal.metadata === "object" && !Array.isArray(deal.metadata) ? deal.metadata : {};
  return { value_cents: BETA_PRICE_CENTS, metadata: { ...metadata, plan: BETA_PLAN } };
}

export const DEFAULT_CAL_URL = "https://cal.com/centravity/15min";
/** Gmail warmup: live sends per America/Los_Angeles calendar day. */
export const DEFAULT_DAILY_SEND_CAP = 20;
export const SEND_WINDOW_TZ = "America/Los_Angeles";
/** Queued sends become due at this Pacific hour on the next weekday; the cron drains them. */
export const SEND_WINDOW_HOUR = 8;

export const SIGNATURE = "Layne Stoops | Centravity HQ";
export const REPLY_OPTION = "Not a calendar person? Just reply with a time that works and I'll send the invite.";
export const OPT_OUT_LINE = `If this isn't a fit, just reply "no thanks" and I won't email again.`;

export type OutreachTransport = "resend" | "make_gmail" | "dry_run";

export const TRANSPORT_LABELS: Record<OutreachTransport, string> = {
  resend: "Resend",
  make_gmail: "Gmail via Make.com",
  dry_run: "Dry Run",
};

export const OUTREACH_STEPS = [1, 2, 3] as const;
export type OutreachStep = (typeof OUTREACH_STEPS)[number];

/** Business days after step 1 is sent: +3 nudge, +7 breakup. */
export const STEP_OFFSET_BUSINESS_DAYS: Record<OutreachStep, number> = { 1: 0, 2: 3, 3: 7 };

export const STEP_LABELS: Record<OutreachStep, string> = {
  1: "Step 1 - Hook",
  2: "Step 2 - Nudge (+3 bd)",
  3: "Step 3 - Breakup (+7 bd)",
};

/** Cold outreach runs only while a prospect sits in these stages. */
export const COLD_OUTREACH_STAGES = ["enriched", "sequence_active"] as const;

/** Once a prospect replies, books (or has booked and no-showed), converts, or is lost, cold outreach stops. */
export const OUTREACH_CLOSED_STAGES = ["replied", "demo_booked", "demo_noshow", "beta_50", "full_mrr", "closed_lost"] as const;

export const SENDABLE_STATUSES = ["draft", "ready_to_send", "queued", "failed"] as const;

export function isOutreachClosed(stage: string) {
  return (OUTREACH_CLOSED_STAGES as readonly string[]).includes(stage);
}

/**
 * When a follow-up step is due: the SEND_WINDOW_HOUR Pacific window on the Nth Pacific business day after
 * step 1 was sent. The same instant drives the "Due" label and the auto-scheduled `scheduled_for`.
 */
export function stepDueAt(step1SentAt: string | null | undefined, step: OutreachStep) {
  if (!step1SentAt) return null;
  const day = pacificDay(new Date(step1SentAt));
  let cursor = new Date(Date.UTC(day.year, day.month - 1, day.day, 12));
  for (let remaining = STEP_OFFSET_BUSINESS_DAYS[step]; remaining > 0; ) {
    cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000);
    if (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6) remaining--;
  }
  return pacificInstant(
    { year: cursor.getUTCFullYear(), month: cursor.getUTCMonth() + 1, day: cursor.getUTCDate(), weekday: cursor.getUTCDay() },
    SEND_WINDOW_HOUR,
  );
}

export const emailSubjectField = (step: OutreachStep) => `email_${step}_subject`;
export const emailBodyField = (step: OutreachStep) => `email_${step}_body`;

type PacificDay = { year: number; month: number; day: number; weekday: number };

function pacificDay(date: Date): PacificDay {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: SEND_WINDOW_TZ, year: "numeric", month: "numeric", day: "numeric", weekday: "short" })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday),
  };
}

/** The UTC instant of `hour`:00 Pacific on a Pacific calendar date (DST-aware). */
function pacificInstant({ year, month, day }: PacificDay, hour: number) {
  const guess = new Date(Date.UTC(year, month - 1, day, hour + 8));
  const shown = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: SEND_WINDOW_TZ, hour: "numeric", hourCycle: "h23" }).format(guess),
  );
  return new Date(guess.getTime() - (shown - hour) * 60 * 60 * 1000);
}

/** Midnight Pacific today: the daily warmup cap counts live sends since this instant. */
export function sendWindowStart(now = new Date()) {
  return pacificInstant(pacificDay(now), 0);
}

/** SEND_WINDOW_HOUR Pacific on the next weekday after `now` (Friday and weekend roll to Monday). */
export function nextWeekdayWindow(now = new Date()) {
  const today = pacificDay(now);
  let cursor = new Date(Date.UTC(today.year, today.month - 1, today.day, 12));
  do cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000);
  while (cursor.getUTCDay() === 0 || cursor.getUTCDay() === 6);
  return pacificInstant(
    { year: cursor.getUTCFullYear(), month: cursor.getUTCMonth() + 1, day: cursor.getUTCDate(), weekday: cursor.getUTCDay() },
    SEND_WINDOW_HOUR,
  );
}

/** Today's send window if it is a weekday and the window is still ahead, else the next weekday window. */
export function windowOnOrAfter(now = new Date()) {
  const today = pacificDay(now);
  const window = pacificInstant(today, SEND_WINDOW_HOUR);
  return ![0, 6].includes(today.weekday) && window.getTime() >= now.getTime() ? window : nextWeekdayWindow(now);
}

export const isWeekendPacific = (now = new Date()) => [0, 6].includes(pacificDay(now).weekday);

/** GET /api/stratt/send-outreach */
export type OutreachConfig = {
  transport: OutreachTransport;
  resend_configured: boolean;
  make_configured: boolean;
  from: string | null;
  reply_to: string | null;
  cal_url: string;
  daily_cap: number;
  cap_window: typeof SEND_WINDOW_TZ;
  sent_today: number;
  dry_runs_today: number;
  queued: number;
  next_window_at: string;
  postal_address_set: boolean;
};

/** POST /api/stratt/send-outreach */
export type SendOutreachResult = {
  ok: true;
  step_number: OutreachStep;
  transport: OutreachTransport;
  dry_run: boolean;
  /** Cap reached: the step waits in the queue until `scheduled_for` instead of sending now. */
  queued: boolean;
  scheduled_for: string | null;
  resend_id: string | null;
  sent_at: string | null;
  to_email: string;
  deal_stage: string;
  task_status: string;
  next_step: { step_number: OutreachStep; due_at: string | null } | null;
  /** Step 1 only: follow-ups auto-scheduled now, or pending until a cap-queued step 1 actually sends. */
  followups: "scheduled" | "pending" | null;
  sent_today: number;
  daily_cap: number;
};
