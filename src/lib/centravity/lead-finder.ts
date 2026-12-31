import "server-only";
import { StrattError } from "@/lib/api/errors";
import { blockedRecipientDomain } from "./compliance";
import {
  EMAIL_SOURCES,
  carrierFocusFor,
  type EmailSource,
  type LeadCandidate,
  type LeadFinderConfig,
  type LeadFinderResult,
} from "./leads-shared";
import { CENTRAVITY_TRACK } from "./sequence";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { asObject } from "@/lib/webhooks/effects";

/**
 * In-app Apify agency lead finder with a multi-layer email waterfall:
 *   Maps   - compass/crawler-google-places (+ its website contact add-on)
 *   Step A - website contact actor on non-carrier vanity domains only (carrier agent microsites hide mailto:
 *            behind contact forms), also collecting linked Facebook pages
 *   Step B - one Google Search query per still-missing lead, emails parsed from result snippets
 *   Step C - optional Hunter Email Finder (vanity domain) / Apollo People Match, only when their keys are set
 * Corporate carrier inboxes (@statefarm.com) are discarded at every step. The carrier target is used only as
 * the Maps search string and the internal carrier_focus tag.
 */

type Admin = ReturnType<typeof createSupabaseAdminClient>;
type Item = Record<string, unknown>;

const APIFY_API = "https://api.apify.com/v2";
const DEFAULT_MAPS_ACTOR = "compass/crawler-google-places";
const DEFAULT_CONTACT_ACTOR = "vdrmota/contact-info-scraper";
const DEFAULT_SEARCH_ACTOR = "apify/google-search-scraper";
/** Route maxDuration is 300s; later steps are skipped (with a warning) once the budget runs low. */
const BUDGET_MS = 270_000;
const MAPS_TIMEOUT_S = 140;
const STEP_TIMEOUT_S = 50;
const MAX_SEARCH_QUERIES = 10;
const MAX_PAID_LOOKUPS = 10;
const PAID_LOOKUP_TIMEOUT_MS = 10_000;

/** Carrier agent-microsite hosts: listing websites here are not the agent's own domain. */
const CARRIER_SITE_DOMAINS = ["statefarm.com", "allstate.com", "farmers.com", "amfam.com", "nationwide.com", "libertymutual.com"];
const SOCIAL_DOMAINS = ["facebook.com", "fb.com", "instagram.com", "linkedin.com", "yelp.com", "google.com", "business.site", "linktr.ee"];
const JUNK_EMAIL_DOMAINS = [
  "sentry.io",
  "wixpress.com",
  "wix.com",
  "example.com",
  "example.org",
  "domain.com",
  "email.com",
  "yourdomain.com",
  "mysite.com",
  "godaddy.com",
  "sentry-next.wixpress.com",
];

const optionalActor = (value: string | undefined, fallback: string) => {
  const trimmed = value?.trim();
  return trimmed?.toLowerCase() === "none" ? null : trimmed || fallback;
};

function finderEnv() {
  return {
    token: process.env.APIFY_API_TOKEN?.trim() || null,
    mapsActor: process.env.APIFY_ACTOR_ID?.trim() || DEFAULT_MAPS_ACTOR,
    contactActor: optionalActor(process.env.APIFY_CONTACT_ACTOR_ID, DEFAULT_CONTACT_ACTOR),
    searchActor: optionalActor(process.env.APIFY_SEARCH_ACTOR_ID, DEFAULT_SEARCH_ACTOR),
    apolloKey: process.env.APOLLO_API_KEY?.trim() || null,
    hunterKey: process.env.HUNTER_API_KEY?.trim() || null,
  };
}

export function leadFinderConfig(): LeadFinderConfig {
  const env = finderEnv();
  return {
    configured: Boolean(env.token),
    token_env: "APIFY_API_TOKEN",
    maps_actor: env.mapsActor,
    contact_actor: env.contactActor,
    search_actor: env.searchActor,
    apollo: Boolean(env.apolloKey),
    hunter: Boolean(env.hunterKey),
  };
}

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
const hostOf = (url: string | null | undefined) => {
  try {
    return url ? new URL(url).hostname.toLowerCase().replace(/^www\./, "") : null;
  } catch {
    return null;
  }
};
const onDomain = (host: string | null, domains: string[]) => Boolean(host && domains.some((domain) => host === domain || host.endsWith(`.${domain}`)));

export const isCarrierSite = (url: string | null | undefined) => onDomain(hostOf(url), CARRIER_SITE_DOMAINS);
export const isCustomDomain = (url: string | null | undefined) => {
  const host = hostOf(url);
  return Boolean(host) && !onDomain(host, CARRIER_SITE_DOMAINS) && !onDomain(host, SOCIAL_DOMAINS);
};
const isFacebookUrl = (url: string | null | undefined) => onDomain(hostOf(url), ["facebook.com", "fb.com"]);

const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const EMAIL_IN_TEXT = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;

function isJunkEmail(email: string) {
  const [local, domain = ""] = email.split("@");
  return (
    /\.(png|jpe?g|gif|webp|svg)$/i.test(email) ||
    /^(noreply|no-reply|donotreply|do-not-reply)$/i.test(local) ||
    JUNK_EMAIL_DOMAINS.some((junk) => domain === junk || domain.endsWith(`.${junk}`))
  );
}

/** Valid outreach emails, with corporate carrier inboxes counted separately (they are never used). */
export function cleanEmails(emails: string[]) {
  const unique = [...new Set(emails.map((email) => email.trim().toLowerCase().replace(/[.,;:)]+$/, "")))].filter((email) => EMAIL.test(email) && !isJunkEmail(email));
  const carrier = unique.filter((email) => blockedRecipientDomain(email));
  return { valid: unique.filter((email) => !blockedRecipientDomain(email)), carrier };
}

export const emailsInText = (text: string) => text.match(EMAIL_IN_TEXT) ?? [];

/** The best outreach email: valid, not junk or a carrier inbox, preferring one that names the contact. */
export function pickEmail(emails: string[], contactName: string | null) {
  const { valid } = cleanEmails(emails);
  const parts = (contactName ?? "").toLowerCase().split(/\s+/).filter((part) => part.length > 2);
  return valid.find((email) => parts.some((part) => email.split("@")[0].includes(part))) ?? valid[0] ?? null;
}

/**
 * Search snippets can mention anyone, so step B only accepts an address that names the agent in its local part
 * or sits on the agent's own vanity domain.
 */
export function pickMatchingEmail(emails: string[], candidate: Pick<LeadCandidate, "contact_name" | "website" | "custom_domain">) {
  const { valid } = cleanEmails(emails);
  const parts = (candidate.contact_name ?? "").toLowerCase().split(/\s+/).filter((part) => part.length > 2);
  const domain = candidate.custom_domain ? hostOf(candidate.website) : null;
  return (
    valid.find((email) => parts.some((part) => email.split("@")[0].includes(part))) ??
    valid.find((email) => domain && email.split("@")[1] === domain) ??
    null
  );
}

/** "Dana Whitfield - State Farm Insurance Agent" -> "Dana Whitfield". Null when the title is just a business name. */
export function agentNameFromTitle(title: string) {
  const match = /^(.+?)\s*[-–—|:,]\s*(?:state\s*farm|insurance|allstate|farmers|american family|nationwide)/i.exec(title);
  const name = match?.[1]?.trim();
  return name && /^[a-z][a-z.'’-]*(?:\s+[a-z][a-z.'’-]*){1,3}$/i.test(name) && !/insurance|agency|group|services/i.test(name) ? name : null;
}

const norm = (value: string | null | undefined) => (value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const urlKey = (value: string | null | undefined) => (value ?? "").toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
export const agencyKey = (agency: string, city: string | null, state: string | null) => `${norm(agency)}|${norm(city)}|${norm(state)}`;

/** Search query for step B: public emails tied to the agent outside the carrier microsite. */
export function emailSearchQuery(candidate: Pick<LeadCandidate, "contact_name" | "agency_name" | "city">) {
  const who = candidate.contact_name ?? candidate.agency_name;
  return `"${who}"${candidate.city ? ` "${candidate.city}"` : ""} ("@gmail.com" OR "email" OR "agency") -site:statefarm.com`;
}

type Tally = { stripped: number };

/** Maps actor items -> candidates (before enrichment and dedupe). */
export function candidatesFromPlaces(items: Item[], fallback: { city: string; state: string }, tally: Tally = { stripped: 0 }): LeadCandidate[] {
  const seen = new Set<string>();
  const out: LeadCandidate[] = [];
  for (const item of items) {
    const title = str(item.title);
    if (!title || item.permanentlyClosed === true) continue;
    const key = str(item.placeId) ?? norm(`${title}${str(item.address) ?? ""}`);
    if (seen.has(key)) continue;
    seen.add(key);
    const contactName = agentNameFromTitle(title);
    const scraped = strings(item.emails);
    tally.stripped += cleanEmails(scraped).carrier.length;
    const email = pickEmail(scraped, contactName);
    const website = str(item.website);
    const itemState = str(item.state);
    out.push({
      key,
      agency_name: contactName ? `${contactName} Agency` : title,
      listing_title: title,
      contact_name: contactName,
      email,
      email_source: email ? "maps" : null,
      city: str(item.city) ?? fallback.city,
      state: itemState && itemState.length === 2 ? itemState.toUpperCase() : fallback.state.toUpperCase(),
      website,
      custom_domain: isCustomDomain(website),
      facebook_url: (isFacebookUrl(website) ? website : null) ?? strings(item.facebooks).find(isFacebookUrl) ?? null,
      maps_url: str(item.url),
      already_in_pipeline: false,
      existing_deal_id: null,
    });
  }
  return out;
}

/** Step A: fills missing emails (and Facebook pages) from contact-info actor rows, matched by start URL. */
export function applyWebsiteContacts(candidates: LeadCandidate[], rows: Item[], tally: Tally = { stripped: 0 }) {
  const byUrl = new Map<string, { emails: string[]; facebooks: string[] }>();
  for (const row of rows) {
    const key = urlKey(str(row.originalStartUrl) ?? str(row.url));
    if (!key) continue;
    const entry = byUrl.get(key) ?? { emails: [], facebooks: [] };
    entry.emails.push(...strings(row.emails));
    entry.facebooks.push(...strings(row.facebooks));
    byUrl.set(key, entry);
  }
  return candidates.map((candidate) => {
    const found = candidate.website ? byUrl.get(urlKey(candidate.website)) : undefined;
    if (!found) return candidate;
    const facebook = candidate.facebook_url ?? found.facebooks.find(isFacebookUrl) ?? null;
    if (candidate.email) return { ...candidate, facebook_url: facebook };
    tally.stripped += cleanEmails(found.emails).carrier.length;
    const email = pickEmail(found.emails, candidate.contact_name);
    return { ...candidate, facebook_url: facebook, ...(email ? { email, email_source: "website" as const } : {}) };
  });
}

/** Step B: emails (and Facebook pages) parsed from Google result titles/snippets, matched by query term. */
export function applySearchResults(candidates: LeadCandidate[], pages: Item[], queryByKey: Map<string, string>, tally: Tally = { stripped: 0 }) {
  const byQuery = new Map<string, { emails: string[]; facebooks: string[] }>();
  for (const page of pages) {
    const term = str(asRecord(page.searchQuery).term);
    if (!term) continue;
    const entry = byQuery.get(term) ?? { emails: [], facebooks: [] };
    for (const result of Array.isArray(page.organicResults) ? page.organicResults : []) {
      const record = asRecord(result);
      const url = str(record.url);
      if (isCarrierSite(url)) continue;
      entry.emails.push(...emailsInText(`${str(record.title) ?? ""} ${str(record.description) ?? ""}`));
      if (isFacebookUrl(url)) entry.facebooks.push(url!);
    }
    byQuery.set(term, entry);
  }
  return candidates.map((candidate) => {
    const query = queryByKey.get(candidate.key);
    const found = query ? byQuery.get(query) : undefined;
    if (!found) return candidate;
    const facebook = candidate.facebook_url ?? found.facebooks[0] ?? null;
    if (candidate.email) return { ...candidate, facebook_url: facebook };
    tally.stripped += cleanEmails(found.emails).carrier.length;
    const email = pickMatchingEmail(found.emails, candidate);
    return { ...candidate, facebook_url: facebook, ...(email ? { email, email_source: "search" as const } : {}) };
  });
}

function asRecord(value: unknown): Item {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Item) : {};
}

/** Step C (optional): Hunter Email Finder for a vanity domain. Returns null on no match; throws a sanitized message. */
async function hunterLookup(key: string, candidate: LeadCandidate) {
  const domain = hostOf(candidate.website);
  if (!domain || !candidate.contact_name) return null;
  const params = new URLSearchParams({ domain, full_name: candidate.contact_name, max_duration: "8" });
  const response = await fetch(`https://api.hunter.io/v2/email-finder?${params}`, {
    headers: { "X-API-KEY": key },
    signal: AbortSignal.timeout(PAID_LOOKUP_TIMEOUT_MS),
    cache: "no-store",
  });
  if (response.status === 404 || response.status === 451) return null;
  if (!response.ok) throw new Error(`Hunter lookup failed (HTTP ${response.status})`);
  const data = asRecord(asRecord(await response.json().catch(() => ({}))).data);
  const score = typeof data.score === "number" ? data.score : 0;
  const verified = str(asRecord(data.verification).status) === "valid";
  const email = str(data.email);
  return email && (verified || score >= 70) ? pickEmail([email], candidate.contact_name) : null;
}

/** Step C (optional): Apollo People Match by name + organization (+ vanity domain), including personal emails. */
async function apolloLookup(key: string, candidate: LeadCandidate) {
  if (!candidate.contact_name) return null;
  const params = new URLSearchParams({ name: candidate.contact_name, organization_name: candidate.agency_name, reveal_personal_emails: "true" });
  const domain = candidate.custom_domain ? hostOf(candidate.website) : null;
  if (domain) params.set("domain", domain);
  const response = await fetch(`https://api.apollo.io/api/v1/people/match?${params}`, {
    method: "POST",
    headers: { "X-Api-Key": key, "Content-Type": "application/json", "Cache-Control": "no-cache" },
    signal: AbortSignal.timeout(PAID_LOOKUP_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Apollo lookup failed (HTTP ${response.status})`);
  const person = asRecord(asRecord(await response.json().catch(() => ({}))).person);
  const city = str(person.city);
  if (city && candidate.city && norm(city) !== norm(candidate.city)) return null;
  const emails = [str(person.email), ...strings(person.personal_emails)].filter((email): email is string => Boolean(email && !email.includes("email_not_unlocked")));
  return pickEmail(emails, candidate.contact_name);
}

/** Marks candidates already in the Centravity funnel, by email or normalized agency/listing + city + state. */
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
    const existing =
      (candidate.email && byEmail.get(candidate.email)) ||
      byAgency.get(agencyKey(candidate.agency_name, candidate.city, candidate.state)) ||
      byAgency.get(agencyKey(candidate.listing_title, candidate.city, candidate.state)) ||
      null;
    return { ...candidate, already_in_pipeline: Boolean(existing), existing_deal_id: existing };
  });
}

/** Runs `lookup` over still-missing leads, three at a time, stopping at the first auth/quota failure. */
async function paidFallback(
  candidates: LeadCandidate[],
  eligible: (candidate: LeadCandidate) => boolean,
  source: EmailSource,
  lookup: (candidate: LeadCandidate) => Promise<string | null>,
  warnings: string[],
) {
  const queue = candidates.filter((candidate) => !candidate.email && eligible(candidate)).slice(0, MAX_PAID_LOOKUPS);
  const found = new Map<string, string>();
  let failed = false;
  await Promise.all(
    Array.from({ length: Math.min(3, queue.length) }, async () => {
      for (let next = queue.shift(); next && !failed; next = queue.shift()) {
        try {
          const email = await lookup(next);
          if (email) found.set(next.key, email);
        } catch (err) {
          failed = true;
          warnings.push(`${err instanceof Error && /lookup failed/.test(err.message) ? err.message : `${source} lookup failed`}; remaining ${source} lookups skipped.`);
        }
      }
    }),
  );
  return candidates.map((candidate) => (found.has(candidate.key) ? { ...candidate, email: found.get(candidate.key)!, email_source: source } : candidate));
}

export async function findAgencyLeads(
  admin: Admin,
  { city, state, carrier_target, max_leads }: { city: string; state: string; carrier_target: string; max_leads: number },
): Promise<LeadFinderResult> {
  const env = finderEnv();
  if (!env.token) throw new StrattError("apify_not_configured", "Set APIFY_API_TOKEN in .env.local (and Vercel) to search for agency leads.", 503);
  const token = env.token;

  const started = Date.now();
  const remainingS = () => Math.floor((BUDGET_MS - (Date.now() - started)) / 1000);
  const warnings: string[] = [];
  const tally: Tally = { stripped: 0 };

  const places = await runActor(
    token,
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
  let candidates = candidatesFromPlaces(places, { city, state }, tally).slice(0, max_leads);

  const runStep = async (label: string, run: (timeoutS: number) => Promise<void>) => {
    const timeoutS = Math.min(STEP_TIMEOUT_S, remainingS() - 10);
    if (timeoutS < 15) {
      warnings.push(`${label} skipped: search time budget used up.`);
      return;
    }
    try {
      await run(timeoutS);
    } catch (err) {
      warnings.push(`${label} skipped: ${err instanceof StrattError ? err.message : "unexpected error"}`);
    }
  };

  const vanity = candidates.filter((candidate) => candidate.custom_domain && (!candidate.email || !candidate.facebook_url));
  if (env.contactActor && vanity.length) {
    await runStep("Website email lookup", async (timeoutS) => {
      const rows = await runActor(
        token,
        env.contactActor!,
        { startUrls: vanity.map((candidate) => ({ url: candidate.website })), maxRequestsPerStartUrl: 3, maxDepth: 1, sameDomain: true, mergeContacts: true },
        { timeoutS, maxItems: vanity.length * 3 },
      );
      candidates = applyWebsiteContacts(candidates, rows, tally);
    });
  }

  const missing = candidates.filter((candidate) => !candidate.email).slice(0, MAX_SEARCH_QUERIES);
  if (env.searchActor && missing.length) {
    await runStep("Google email search", async (timeoutS) => {
      const queryByKey = new Map(missing.map((candidate) => [candidate.key, emailSearchQuery(candidate)]));
      const pages = await runActor(
        token,
        env.searchActor!,
        { queries: [...new Set(queryByKey.values())].join("\n"), maxPagesPerQuery: 1, countryCode: "us", languageCode: "en", mobileResults: false },
        { timeoutS, maxItems: missing.length },
      );
      candidates = applySearchResults(candidates, pages, queryByKey, tally);
    });
  }

  if (remainingS() > 20) {
    if (env.hunterKey) {
      const key = env.hunterKey;
      candidates = await paidFallback(candidates, (candidate) => candidate.custom_domain && Boolean(candidate.contact_name), "hunter", (candidate) => hunterLookup(key, candidate), warnings);
    }
    if (env.apolloKey && remainingS() > 20) {
      const key = env.apolloKey;
      candidates = await paidFallback(candidates, (candidate) => Boolean(candidate.contact_name), "apollo", (candidate) => apolloLookup(key, candidate), warnings);
    }
  } else if (env.hunterKey || env.apolloKey) {
    warnings.push("Apollo / Hunter fallback skipped: search time budget used up.");
  }

  candidates = await markExisting(admin, candidates);
  const bySource = Object.fromEntries(EMAIL_SOURCES.map((source) => [source, candidates.filter((candidate) => candidate.email_source === source).length])) as Record<EmailSource, number>;
  return {
    candidates,
    stats: {
      found: candidates.length,
      with_email: candidates.filter((candidate) => candidate.email).length,
      already_in_pipeline: candidates.filter((candidate) => candidate.already_in_pipeline).length,
      by_source: bySource,
      carrier_inboxes_stripped: tally.stripped,
    },
    carrier_focus: carrierFocusFor(carrier_target),
    warnings,
  };
}
