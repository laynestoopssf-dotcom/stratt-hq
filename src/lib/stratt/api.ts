import type { ApiErrorBody } from "./types";

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; code: string; message: string; body: unknown };

/** Browser helper for STRATT API routes that normalizes error bodies into { code, message }. */
export async function callStratt<T>(path: string, body?: unknown, method?: "POST" | "PATCH"): Promise<ApiResult<T>> {
  try {
    const response = await fetch(path, {
      method: body === undefined ? "GET" : (method ?? "POST"),
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = (json as ApiErrorBody | null)?.error;
      return {
        ok: false,
        status: response.status,
        code: error?.code ?? `http_${response.status}`,
        message: error?.message ?? response.statusText,
        body: json,
      };
    }
    return { ok: true, status: response.status, data: json as T };
  } catch (err) {
    return { ok: false, status: 0, code: "network", message: err instanceof Error ? err.message : "Network error", body: null };
  }
}

const ERROR_TITLES: Record<string, string> = {
  gemini_not_configured: "Gemini is not configured",
  gemini_key_invalid: "Gemini API key rejected",
  gemini_rate_limited: "Gemini rate limit reached",
  gemini_bad_output: "Gemini returned unusable output",
  gemini_error: "Gemini request failed",
  gemini_billing_required: "Gemini paid tier required",
  image_billing_required: "Image generation needs Gemini billing",
  pack_incomplete: "KDP pack is incomplete",
  critic_required: "QC Critic has not passed",
  already_booked: "Prospect already booked a demo",
  already_sent: "Step already sent",
  suppressed: "Step suppressed",
  step_out_of_order: "Send the earlier step first",
  send_cap_reached: "Daily send cap reached",
  resend_failed: "Resend rejected the email",
  resend_unreachable: "Resend unreachable",
  forbidden_terms: "Compliance wall blocked the send",
  compliance_blocked: "Centravity compliance wall blocked this copy",
  webhook_url_invalid: "Make.com webhook URL is invalid",
  outreach_misconfigured: "Outreach sender is misconfigured",
  unauthorized: "Session expired",
  forbidden: "Owner access required",
  air_gap_violation: "Air-gap wall rejected the payload",
  pii_blocked: "PII is never stored",
  guardrail_protected: "Guardrail lines are protected",
  memory_key_taken: "Memory key already in use",
  invalid_name: "Invalid agent name",
  pr_url_required: "PR URL required",
  spec_code_taken: "Spec code already exists",
  not_a_reel: "Not a Bearded Agent reel",
  task_not_ready: "Mission is not ready to render",
  invalid_reel_draft: "Reel draft is incomplete",
  heygen_config_invalid: "HeyGen avatar config is invalid",
  video_not_ready: "No rendered video yet",
  lorretta_already_sent: "Already sent to Lorretta",
  handoff_in_flight: "Handoff already in flight",
  secret_not_configured: "Webhook secret not configured",
  make_failed: "Make.com rejected the request",
  snapshot_failed: "Executive snapshot failed",
  sync_log_failed: "Sync ledger write failed",
  make_timeout: "Make.com timed out",
  make_unreachable: "Make.com unreachable",
  network: "Network error",
  task_closed: "Critic is locked after approval",
  deal_missing_email: "Prospect has no recipient email",
  deal_not_found: "Prospect not found",
  email_in_use: "Email belongs to another prospect",
  skill_missing: "Outreach playbook missing",
  deal_upsert_conflict: "Lead import collided; retry",
  apify_not_configured: "Apify is not configured",
  apify_auth_failed: "Apify token rejected",
  apify_billing: "Apify credit exhausted",
  apify_timeout: "Apify search timed out",
  apify_unreachable: "Apify unreachable",
  apify_failed: "Apify actor run failed",
  carrier_inbox_blocked: "Corporate carrier inbox blocked",
};

export function strattErrorTitle(code: string, fallback: string): string {
  return ERROR_TITLES[code] ?? fallback;
}
