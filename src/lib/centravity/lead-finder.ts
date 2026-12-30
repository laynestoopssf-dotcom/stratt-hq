import "server-only";
import { StrattError } from "@/lib/api/errors";
import { carrierFocusFor, type LeadCandidate, type LeadFinderConfig, type LeadFinderResult } from "./leads-shared";
import { CENTRAVITY_TRACK } from "./sequence";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { asObject } from "@/lib/webhooks/effects";

/**
 * In-app Apify agency lead finder. Step 1 runs the Google Maps actor (with its website contact-enrichment
 * add-on); step 2 runs a website contact-info actor only for places that still have no email. The carrier
 * target is used strictly as the Maps search string and as the internal carrier_focus tag.
 */

type Admin = ReturnType<typeof createSupabaseAdminClient>;

const APIFY_API = "https://api.apify.com/v2";
const DEFAULT_MAPS_ACTOR = "compass/crawler-google-places";
const DEFAULT_CONTACT_ACTOR = "vdrmota/contact-info-scraper";
const MAPS_TIMEOUT_S = 180;
const CONTACT_TIMEOUT_S = 90;

function apifyEnv() {
  const contact = process.env.APIFY_CONTACT_ACTOR_ID?.trim();
  return {
    token: process.env.APIFY_API_TOKEN?.trim() || null,
    mapsActor: process.env.APIFY_ACTOR_ID?.trim() || DEFAULT_MAPS_ACTOR,
    contactActor: contact?.toLowerCase() === "none" ? null : contact || DEFAULT_CONTACT_ACTOR,
  };
}

export function leadFinderConfig(): LeadFinderConfig {
  const env = apifyEnv();
  return { configured: Boolean(env.token), token_env: "APIFY_API_TOKEN", maps_actor: env.mapsActor, contact_actor: env.contactActor };
}

type Item = Record<string, unknown>;

/** Runs an actor synchronously and returns its dataset items. The token travels in a header, never the URL. */
async function runActor(token: string, actorId: string, input: Item, { timeoutS, maxItems }: { timeoutS: number; maxItems: number }) {
  const url = `${APIFY_API}/acts/${encodeURIComponent(actorId.replace("/", "~"))}/run-sync-get-dataset-items?timeout=${timeoutS}&maxItems=${maxItems}&clean=true`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout((timeoutS + 15) * 1000),
      cache: "no-store",
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new StrattError(timedOut ? "apify_timeout" : "apify_unreachable", timedOut ? `Apify ${actorId} did not finish within ${timeoutS}s.` : "Apify could not be reached.", timedOut ? 504 : 502);
  }
  if (response.status === 401 || response.status === 403) {
    throw new StrattError("apify_auth_failed", "Apify rejected APIFY_API_TOKEN. Check the token in .env.local / Vercel.", 502);
  }
  if (response.status === 402) throw new StrattError("apify_billing", "Apify reports insufficient credit for this actor run.", 502);
  if (response.status === 408) throw new StrattError("apify_timeout", `Apify ${actorId} timed out; try fewer leads.`, 504);
  if (!response.ok) throw new StrattError("apify_failed", `Apify ${actorId} failed (HTTP ${response.status}).`, 502);
  const items: unknown = await response.json().catch(() => []);
  return Array.isArray(items) ? (items.filter((item) => item && typeof item === "object") as Item[]) : [];
}

const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const strings = (value: unknown) => (Array.isArray(value) ? value.map(str).filter((item): item is string => Boolean(item)) : []);

const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const JUNK_EMAIL = /\.(png|jpe?g|gif|webp|svg)$|@(example|domain|email|sentry|wixpress|godaddy)\.|^(noreply|no-reply|donotreply)@/i;

/** The best outreach email: valid, not an asset/placeholder, preferring one that names the contact. */
export function pickEmail(emails: string[], contactName: string | null) {
  const valid = [...new Set(emails.map((email) => email.toLowerCase()))].filter((email) => EMAIL.test(email) && !JUNK_EMAIL.test(email));
  const parts = (contactName ?? "").toLowerCase().split(/\s+/).filter((part) => part.length > 2);
  return valid.find((email) => parts.some((part) => email.split("@")[0].includes(part))) ?? valid[0] ?? null;
}

/** "Dana Whitfield - State Farm Insurance Agent" -> "Dana Whitfield". Null when the title is just a business name. */
export function agentNameFromTitle(title: string) {
  const match = /^(.+?)\s*[-–—|:,]\s*(?:state\s*farm|insurance|allstate|farmers|american family)/i.exec(title);
  const name = match?.[1]?.trim();
  return name && /^[a-z][a-z.'’-]*(?:\s+[a-z][a-z.'’-]*){1,3}$/i.test(name) && !/insurance|agency|group|services/i.test(name) ? name : null;
}

const norm = (value: string | null | undefined) => (value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const urlKey = (value: string | null | undefined) => (value ?? "").toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
export const agencyKey = (agency: string, city: string | null, state: string | null) => `${norm(agency)}|${norm(city)}|${norm(state)}`;

/** Maps actor items -> candidates (before dedupe). */
export function candidatesFromPlaces(items: Item[], fallback: { city: string; state: string }): LeadCandidate[] {
  const seen = new Set<string>();
  const out: LeadCandidate[] = [];
  for (const item of items) {
    const title = str(item.title);
    if (!title || item.permanentlyClosed === true) continue;
    const key = str(item.placeId) ?? norm(`${title}${str(item.address) ?? ""}`);
    if (seen.has(key)) continue;
    seen.add(key);
    const contactName = agentNameFromTitle(title);
    const email = pickEmail(strings(item.emails), contactName);
    const itemState = str(item.state);
    out.push({
      key,
      agency_name: title,
      contact_name: contactName,
      email,
      email_source: email ? "maps" : null,
      city: str(item.city) ?? fallback.city,
      state: itemState && itemState.length === 2 ? itemState.toUpperCase() : fallback.state.toUpperCase(),
      website: str(item.website),
      maps_url: str(item.url),
      already_in_pipeline: false,
      existing_deal_id: null,
    });
  }
  return out;
}

/** Fills missing emails from contact-info actor rows, matched by start URL. */
export function applyWebsiteContacts(candidates: LeadCandidate[], rows: Item[]) {
  const byUrl = new Map<string, string[]>();
  for (const row of rows) {
    const key = urlKey(str(row.originalStartUrl) ?? str(row.url));
    if (key) byUrl.set(key, [...(byUrl.get(key) ?? []), ...strings(row.emails)]);
  }
  return candidates.map((candidate) => {
    if (candidate.email || !candidate.website) return candidate;
    const email = pickEmail(byUrl.get(urlKey(candidate.website)) ?? [], candidate.contact_name);
    return email ? { ...candidate, email, email_source: "website" as const } : candidate;
  });
}

/** Marks candidates already in the Centravity funnel, by email or normalized agency + city + state. */
async function markExisting(admin: Admin, candidates: LeadCandidate[]) {
  const { data, error } = await admin.from("pipeline_deals").select("id, entity_name, metadata").eq("workspace_id", "centravity").eq("track", CENTRAVITY_TRACK);
  if (error) throw new StrattError("deal_lookup_failed", error.message, 500);
  const byEmail = new Map<string, string>();
  const byAgency = new Map<string, string>();
  for (const deal of data) {
    const meta = asObject(deal.metadata);
    const email = typeof meta.email === "string" ? meta.email.toLowerCase() : null;
    if (email) byEmail.set(email, deal.id);
    byAgency.set(agencyKey(deal.entity_name, str(meta.city), str(meta.state)), deal.id);
  }
  return candidates.map((candidate) => {
    const existing = (candidate.email && byEmail.get(candidate.email)) || byAgency.get(agencyKey(candidate.agency_name, candidate.city, candidate.state)) || null;
    return { ...candidate, already_in_pipeline: Boolean(existing), existing_deal_id: existing };
  });
}

export async function findAgencyLeads(
  admin: Admin,
  { city, state, carrier_target, max_leads }: { city: string; state: string; carrier_target: string; max_leads: number },
): Promise<LeadFinderResult> {
  const env = apifyEnv();
  if (!env.token) throw new StrattError("apify_not_configured", "Set APIFY_API_TOKEN in .env.local (and Vercel) to search for agency leads.", 503);

  const warnings: string[] = [];
  const places = await runActor(
    env.token,
    env.mapsActor,
    {
      searchStringsArray: [carrier_target],
      locationQuery: `${city}, ${state}`,
      maxCrawledPlacesPerSearch: max_leads,
      language: "en",
      skipClosedPlaces: true,
      scrapeContacts: true,
    },
    { timeoutS: MAPS_TIMEOUT_S, maxItems: max_leads },
  );
  let candidates = candidatesFromPlaces(places, { city, state }).slice(0, max_leads);

  const missing = candidates.filter((candidate) => !candidate.email && candidate.website);
  if (env.contactActor && missing.length) {
    try {
      const rows = await runActor(
        env.token,
        env.contactActor,
        { startUrls: missing.map((candidate) => ({ url: candidate.website })), maxRequestsPerStartUrl: 3, maxDepth: 1, sameDomain: true, mergeContacts: true },
        { timeoutS: CONTACT_TIMEOUT_S, maxItems: missing.length * 3 },
      );
      candidates = applyWebsiteContacts(candidates, rows);
    } catch (err) {
      warnings.push(`Website email lookup skipped: ${err instanceof StrattError ? err.message : "unexpected error"}`);
    }
  }

  candidates = await markExisting(admin, candidates);
  return {
    candidates,
    stats: {
      found: candidates.length,
      with_email: candidates.filter((candidate) => candidate.email).length,
      already_in_pipeline: candidates.filter((candidate) => candidate.already_in_pipeline).length,
    },
    carrier_focus: carrierFocusFor(carrier_target),
    warnings,
  };
}
