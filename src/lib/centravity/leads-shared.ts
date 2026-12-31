/** Client-safe request schemas and types for the /pipelines Centravity lead tools. */
import { z } from "zod";
import { leadSchema } from "@/lib/schemas/webhooks";

export const CARRIER_FOCUS_OPTIONS = [
  { value: "state_farm", label: "State Farm (internal)" },
  { value: "independent", label: "Independent" },
  { value: "other", label: "Other" },
] as const;

export const MAX_IMPORT_LEADS = 20;
export const LEAD_FINDER_SIZES = [5, 10, 20] as const;
export const DEFAULT_CARRIER_TARGET = "State Farm Insurance Agent";

/** Internal carrier_focus tag for a search target. Never reaches outbound copy. */
export function carrierFocusFor(target: string) {
  if (/state[\s._-]*farm/i.test(target)) return "state_farm";
  if (/independent/i.test(target)) return "independent";
  return "other";
}

/** POST /api/centravity/leads: owner-authenticated twin of the lead-ingest webhook (no shared secret in the browser). */
export const pipelineLeadsSchema = z.object({
  origin: z.enum(["manual_ui", "apify"]),
  leads: z.array(leadSchema).min(1).max(MAX_IMPORT_LEADS),
});

export type PipelineLeadsResult = {
  ok: true;
  received: number;
  /** deal_id / stage are null when the lead was rejected (e.g. drafting "rejected:carrier_inbox"). */
  results: { email: string; deal_id: string | null; deal_created: boolean; stage: string | null; task_id?: string; drafting: string }[];
};

export const REJECTION_LABELS: Record<string, string> = {
  "rejected:carrier_inbox": "corporate @statefarm.com inbox blocked",
};

export const recipientSchema = z.object({
  deal_id: z.uuid(),
  email: z.email().max(254).transform((value) => value.toLowerCase()),
});

export const dealIdSchema = z.object({ deal_id: z.uuid() });

export const leadFinderSearchSchema = z.object({
  city: z.string().trim().min(1).max(80),
  state: z.string().trim().min(2).max(40),
  carrier_target: z.string().trim().min(2).max(80).default(DEFAULT_CARRIER_TARGET),
  max_leads: z.union([z.literal(5), z.literal(10), z.literal(20)]).default(10),
});

export const EMAIL_SOURCES = ["maps", "website", "search", "apollo", "hunter"] as const;
export type EmailSource = (typeof EMAIL_SOURCES)[number];

export type LeadCandidate = {
  key: string;
  /** "Bob Smith Agency" when the Maps title is "Bob Smith - State Farm Insurance Agent", else the title. */
  agency_name: string;
  listing_title: string;
  contact_name: string | null;
  email: string | null;
  /** Which waterfall step found the email; null when none was found and the user must type one. */
  email_source: EmailSource | null;
  city: string | null;
  state: string | null;
  website: string | null;
  /** True for a non-carrier vanity domain (not a statefarm.com-style agent microsite). */
  custom_domain: boolean;
  facebook_url: string | null;
  maps_url: string | null;
  already_in_pipeline: boolean;
  /** Existing prospect card matched by email or agency + city + state. */
  existing_deal_id: string | null;
};

/** One-click manual lookups for a lead the scrapers could not find an email for. */
export function manualLookupLinks(candidate: Pick<LeadCandidate, "contact_name" | "agency_name" | "city">) {
  const who = candidate.contact_name ?? candidate.agency_name;
  const quoted = `"${who}"${candidate.city ? ` "${candidate.city}"` : ""} insurance email`;
  const plain = [who, candidate.city, "insurance"].filter(Boolean).join(" ");
  return {
    linkedin: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(plain)}`,
    google: `https://www.google.com/search?q=${encodeURIComponent(quoted)}`,
    facebook: `https://www.facebook.com/search/top/?q=${encodeURIComponent(plain)}`,
  };
}

export type LeadFinderConfig = {
  configured: boolean;
  token_env: "APIFY_API_TOKEN";
  maps_actor: string;
  contact_actor: string | null;
  search_actor: string | null;
  /** Optional paid fallbacks detected from env (never the keys themselves). */
  apollo: boolean;
  hunter: boolean;
};

export type LeadFinderResult = {
  candidates: LeadCandidate[];
  stats: {
    found: number;
    with_email: number;
    already_in_pipeline: number;
    /** Emails found per waterfall step, plus corporate carrier addresses discarded. */
    by_source: Record<EmailSource, number>;
    carrier_inboxes_stripped: number;
  };
  carrier_focus: string;
  warnings: string[];
};

export type PurgePreview = { deals: { id: string; entity_name: string; reason: string }[]; tasks: number };
export type PurgeResult = { deleted_deals: number; deleted_tasks: number; deleted_outreach_rows: number };
