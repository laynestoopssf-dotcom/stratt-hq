/** Client-safe Centravity cold-outreach sequence rules shared by the API routes and the cockpit UI. */

export const CENTRAVITY_TRACK = "saas_pipeline";

export const DEFAULT_CAL_URL = "https://cal.com/centravity/15min";
export const DEFAULT_DAILY_SEND_CAP = 25;

export const OPT_OUT_LINE = `If this isn't a fit, just reply "no thanks" and I won't email again.`;

export const OUTREACH_STEPS = [1, 2, 3] as const;
export type OutreachStep = (typeof OUTREACH_STEPS)[number];

/** Business days after step 1 is sent: +3 nudge, +7 breakup. */
export const STEP_OFFSET_BUSINESS_DAYS: Record<OutreachStep, number> = { 1: 0, 2: 3, 3: 7 };

export const STEP_LABELS: Record<OutreachStep, string> = {
  1: "Step 1 - Hook",
  2: "Step 2 - Nudge (+3 bd)",
  3: "Step 3 - Breakup (+7 bd)",
};

/** Once a prospect books (or has booked and no-showed) or converts, cold outreach stops. */
export const OUTREACH_CLOSED_STAGES = ["demo_booked", "demo_noshow", "beta_50", "full_mrr"] as const;

export const SENDABLE_STATUSES = ["draft", "ready_to_send", "failed"] as const;

export function isOutreachClosed(stage: string) {
  return (OUTREACH_CLOSED_STAGES as readonly string[]).includes(stage);
}

export function addBusinessDays(from: Date, days: number) {
  const date = new Date(from);
  let remaining = days;
  while (remaining > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    const day = date.getUTCDay();
    if (day !== 0 && day !== 6) remaining--;
  }
  return date;
}

/** When a follow-up step is due, given step 1's send time. */
export function stepDueAt(step1SentAt: string | null | undefined, step: OutreachStep) {
  if (!step1SentAt) return null;
  return addBusinessDays(new Date(step1SentAt), STEP_OFFSET_BUSINESS_DAYS[step]);
}

export const emailSubjectField = (step: OutreachStep) => `email_${step}_subject`;
export const emailBodyField = (step: OutreachStep) => `email_${step}_body`;

/** GET /api/stratt/send-outreach */
export type OutreachConfig = {
  resend_configured: boolean;
  from: string | null;
  reply_to: string | null;
  cal_url: string;
  daily_cap: number;
  sent_24h: number;
  dry_runs_24h: number;
  postal_address_set: boolean;
};

/** POST /api/stratt/send-outreach */
export type SendOutreachResult = {
  ok: true;
  step_number: OutreachStep;
  dry_run: boolean;
  resend_id: string;
  sent_at: string;
  to_email: string;
  deal_stage: string;
  task_status: string;
  next_step: { step_number: OutreachStep; due_at: string | null } | null;
  sent_24h: number;
  daily_cap: number;
};
