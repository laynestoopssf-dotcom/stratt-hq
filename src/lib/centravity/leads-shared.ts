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
  results: { email: string; deal_id: string; deal_created: boolean; stage: string; task_id?: string; drafting: string }[];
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

export type LeadCandidate = {
  key: string;
  agency_name: string;
  contact_name: string | null;
  email: string | null;
  /** Where the email came from; null when none was found and the user must type one. */
  email_source: "maps" | "website" | null;
  city: string | null;
  state: string | null;
  website: string | null;
  maps_url: string | null;
  already_in_pipeline: boolean;
  /** Existing prospect card matched by email or agency + city + state. */
  existing_deal_id: string | null;
};

export type LeadFinderConfig = {
  configured: boolean;
  token_env: "APIFY_API_TOKEN";
  maps_actor: string;
  contact_actor: string | null;
};

export type LeadFinderResult = {
  candidates: LeadCandidate[];
  stats: { found: number; with_email: number; already_in_pipeline: number };
  carrier_focus: string;
  warnings: string[];
};

export type PurgePreview = { deals: { id: string; entity_name: string; reason: string }[]; tasks: number };
export type PurgeResult = { deleted_deals: number; deleted_tasks: number; deleted_outreach_rows: number };
