import "server-only";
import { StrattError } from "@/lib/api/errors";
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
 *   Site   - free direct fetch of each listing website (+ /contact on a live vanity domain): mailto / visible
 *            emails, Facebook pages, and whether a vanity domain redirects to a carrier microsite
 *   Step A - website contact actor on vanity domains that still serve their own site
 *   Step B - one Google Search query per still-missing lead, emails parsed from result titles/snippets
 *   Step C - optional Hunter Email Finder (vanity domain) / Apollo People Match, only when their keys are set
 * An agent's own carrier inbox (first.last.abcd@statefarm.com) is a valid recipient; generic corporate mailboxes
 * (claims@, support@, ...) are not. The carrier target is used only as the Maps search string, the internal
 * carrier_focus tag, and the carrier email domain searched in step B.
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
const CRAWL_TIMEOUT_S = 60;
/** Google SERP runs regularly need 50-80s (proxy retries); a shorter run-sync timeout fails the whole batch. */
const SEARCH_TIMEOUT_S = 90;
/**
 * Explicit per-run cost ceilings. All three actors are pay-per-event, and Apify rejects a run whose cap (explicit
 * or derived from maxItems) is under its $0.50 minimum with HTTP 400. Actual spend is a few cents per search.
 */
const MAPS_MAX_CHARGE_USD = 1;
const STEP_MAX_CHARGE_USD = 0.5;
const CONTACT_PAGES_PER_SITE = 5;
const MAX_SEARCH_QUERIES = 10;
const MAX_QUERY_WORDS = 32;
const MAX_PAID_LOOKUPS = 10;
const PAID_LOOKUP_TIMEOUT_MS = 10_000;
const SITE_FETCH_TIMEOUT_MS = 4_000;
const SITE_FETCH_CONCURRENCY = 6;
const SITE_MAX_REDIRECTS = 5;
const SITE_MAX_BYTES = 1_000_000;
const SITE_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** Carrier agent-microsite hosts: listing websites here are not the agent's own domain. */
const CARRIER_SITE_DOMAINS = ["statefarm.com", "allstate.com", "farmers.com", "amfam.com", "nationwide.com", "libertymutual.com"];
/** Carrier email domain searched in step B, by carrier_focus. */
const CARRIER_EMAIL_DOMAINS: Record<string, string> = { state_farm: "statefarm.com" };
const FREE_MAIL_DOMAINS = [
  "gmail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "aol.com",
  "icloud.com",
  "me.com",
  "comcast.net",
  "protonmail.com",
  "proton.me",
];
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
/** Corporate role mailboxes on a carrier domain: never an agent's own inbox. */
const GENERIC_CARRIER_MAILBOX =
  /^(claims?|support|privacy|press|media|news(room)?|help|info|webmaster|postmaster|abuse|security|legal|compliance|careers|jobs|recruiting|hr|marketing|feedback|contact(us)?|customer[._-]?(care|service)|service|admin)$/i;
const FACEBOOK_NON_PAGE = /^\/(sharer|share\.php|plugins|dialog|tr|login|policies|privacy|help|legal|watch|hashtag|events)\b/i;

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

/** Apify's JSON `error.message` (+ type) for a failed call, trimmed and stripped of anything token-like. */
async function apifyErrorDetail(response: Response, token: string) {
  const body = asRecord(await response.json().catch(() => null));
  const error = asRecord(body.error);
  const message = [str(error.type), str(error.message)].filter(Boolean).join(": ");
  return message ? `: ${message.split(token).join("<token>").slice(0, 240)}` : "";
}

type RunOptions = { timeoutS: number; maxItems: number; maxChargeUsd: number };

/** Runs an actor synchronously and returns its dataset items. The token travels in a header, never the URL. */
async function runActor(token: string, actorId: string, input: Item, { timeoutS, maxItems, maxChargeUsd }: RunOptions) {
  const params = new URLSearchParams({ timeout: String(timeoutS), maxItems: String(maxItems), maxTotalChargeUsd: String(maxChargeUsd), clean: "true" });
  const url = `${APIFY_API}/acts/${encodeURIComponent(actorId.replace("/", "~"))}/run-sync-get-dataset-items?${params}`;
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
  if (!response.ok) {
    const detail = await apifyErrorDetail(response, token);
    if (response.status === 401 || response.status === 403) {
      throw new StrattError("apify_auth_failed", `Apify rejected APIFY_API_TOKEN (HTTP ${response.status}${detail}). Check the token in .env.local / Vercel.`, 502);
    }
    if (response.status === 402) throw new StrattError("apify_billing", `Apify reports insufficient credit (HTTP 402${detail}).`, 502);
    if (response.status === 408 || detail.includes("TIMED-OUT")) {
      throw new StrattError("apify_timeout", `Apify ${actorId} did not finish within ${timeoutS}s (HTTP ${response.status}${detail}); try fewer leads.`, 504);
    }
    throw new StrattError("apify_failed", `Apify ${actorId} failed (HTTP ${response.status}${detail}).`, 502);
  }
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

function asRecord(value: unknown): Item {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Item) : {};
}

export const isCarrierSite = (url: string | null | undefined) => onDomain(hostOf(url), CARRIER_SITE_DOMAINS);
export const isCustomDomain = (url: string | null | undefined) => {
  const host = hostOf(url);
  return Boolean(host) && !onDomain(host, CARRIER_SITE_DOMAINS) && !onDomain(host, SOCIAL_DOMAINS);
};
const CARRIER_FACEBOOK_HANDLES = new Set(CARRIER_SITE_DOMAINS.map((domain) => domain.split(".")[0]));

/** A Facebook business page link (not a share widget, tracking pixel, or the carrier's corporate page). */
export function isFacebookPage(url: string | null | undefined) {
  if (!onDomain(hostOf(url), ["facebook.com", "fb.com"])) return false;
  const path = new URL(url!).pathname;
  const handle = path.split("/")[1]?.toLowerCase() ?? "";
  return path.length > 1 && !FACEBOOK_NON_PAGE.test(path) && !CARRIER_FACEBOOK_HANDLES.has(handle);
}

const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const EMAIL_IN_TEXT = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;

function isJunkEmail(email: string) {
  const [local, domain = ""] = email.split("@");
  return (
    /\.(png|jpe?g|gif|webp|svg|css|js)$/i.test(email) ||
    /^(noreply|no-reply|donotreply|do-not-reply)$/i.test(local) ||
    JUNK_EMAIL_DOMAINS.some((junk) => domain === junk || domain.endsWith(`.${junk}`)) ||
    (onDomain(domain, CARRIER_SITE_DOMAINS) && GENERIC_CARRIER_MAILBOX.test(local))
  );
}

const isCarrierEmail = (email: string) => onDomain(email.split("@")[1] ?? null, CARRIER_SITE_DOMAINS);

/** Usable outreach emails, deduped and lowercased: agent carrier inboxes included, role/junk mailboxes dropped. */
export function cleanEmails(emails: string[]) {
  return [...new Set(emails.map((email) => email.trim().toLowerCase().replace(/[.,;:)]+$/, "")))].filter((email) => EMAIL.test(email) && !isJunkEmail(email));
}

export const emailsInText = (text: string) => text.match(EMAIL_IN_TEXT) ?? [];

const nameParts = (contactName: string | null) => (contactName ?? "").toLowerCase().split(/\s+/).filter((part) => part.length > 2);

type EmailOwner = Pick<LeadCandidate, "contact_name" | "vanity_domain">;

/**
 * The best email for the agent, ranked: names the contact, then the agent's vanity domain, an agent carrier
 * inbox, a personal mail provider. Pages embed vendor addresses (analytics license headers, theme authors), so
 * anything else is rejected unless `strict` is off (a person-match API that already resolved the agent).
 */
export function pickEmail(emails: string[], owner: EmailOwner, { strict = true }: { strict?: boolean } = {}) {
  const valid = cleanEmails(emails);
  const parts = nameParts(owner.contact_name);
  const domainOf = (email: string) => email.split("@")[1] ?? null;
  return (
    valid.find((email) => parts.some((part) => email.split("@")[0].includes(part))) ??
    valid.find((email) => owner.vanity_domain && domainOf(email) === owner.vanity_domain) ??
    valid.find(isCarrierEmail) ??
    valid.find((email) => onDomain(domainOf(email), FREE_MAIL_DOMAINS)) ??
    (strict ? null : (valid[0] ?? null))
  );
}

/**
 * Search snippets can mention anyone, so step B only accepts an address that names the agent in its local part
 * (e.g. marcus.vance.abcd@statefarm.com) or sits on the agent's own vanity domain.
 */
export function pickMatchingEmail(emails: string[], candidate: Pick<LeadCandidate, "contact_name" | "vanity_domain">) {
  const valid = cleanEmails(emails);
  const parts = nameParts(candidate.contact_name);
  return (
    valid.find((email) => parts.some((part) => email.split("@")[0].includes(part))) ??
    valid.find((email) => candidate.vanity_domain && email.split("@")[1] === candidate.vanity_domain) ??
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

/**
 * Step B query: public emails for the agent on their carrier inbox, vanity domain, Gmail, or any page saying
 * "email", e.g. `"Bob Smith" "Boise" ("@statefarm.com" OR "@bobsmithins.com" OR "@gmail.com" OR "email")`.
 * Name and city are capped so the line stays well under Google's 32-word limit.
 */
export function emailSearchQuery(candidate: Pick<LeadCandidate, "contact_name" | "agency_name" | "city" | "vanity_domain">, carrierEmailDomain: string | null) {
  const words = (value: string, max: number) => value.replace(/"/g, "").split(/\s+/).filter(Boolean).slice(0, max).join(" ");
  const who = words(candidate.contact_name ?? candidate.agency_name, 6);
  const city = candidate.city ? words(candidate.city, 4) : null;
  const domains = [...new Set([carrierEmailDomain, candidate.vanity_domain, "gmail.com"].filter((domain): domain is string => Boolean(domain)))];
  const query = `"${who}"${city ? ` "${city}"` : ""} (${[...domains.map((domain) => `"@${domain}"`), '"email"'].join(" OR ")})`;
  return query.split(/\s+/).length < MAX_QUERY_WORDS ? query : `"${who}" ("email")`;
}

/** Maps actor items -> candidates (before enrichment and dedupe). */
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
    const website = str(item.website);
    const vanityDomain = isCustomDomain(website) ? hostOf(website) : null;
    const email = pickEmail(strings(item.emails), { contact_name: contactName, vanity_domain: vanityDomain });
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
      vanity_domain: vanityDomain,
      facebook_url: (isFacebookPage(website) ? website : null) ?? strings(item.facebooks).find(isFacebookPage) ?? null,
      maps_url: str(item.url),
      already_in_pipeline: false,
      existing_deal_id: null,
    });
  }
  return out;
}

/**
 * Emails and Facebook page links in HTML: mailto: links, visible text, attributes, and JSON-LD. Other script
 * bodies are skipped (bundled libraries carry vendor and author addresses).
 */
export function contactsFromHtml(html: string) {
  const decoded = html
    .replace(/<script\b(?![^>]*application\/ld\+json)[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/&#0*64;|&#x0*40;|&commat;|%40/gi, "@")
    .replace(/&#0*46;|&#x0*2e;|&period;/gi, ".");
  const emails = emailsInText(decoded);
  const facebooks = [...decoded.matchAll(/https?:\/\/(?:www\.|m\.|business\.)?(?:facebook|fb)\.com\/[^"'\s<>)\\]+/gi)]
    .map((match) => match[0].replace(/[?#].*$/, "").replace(/\/+$/, ""))
    .filter(isFacebookPage);
  return { emails, facebooks: [...new Set(facebooks)] };
}

/** Only public http(s) hostnames: no IP literals, localhost, or internal suffixes (the URLs come from scraped data). */
function publicHttpUrl(raw: string, base?: string) {
  try {
    const url = new URL(raw, base);
    const host = url.hostname.toLowerCase();
    const internal = /(^|\.)(localhost|local|internal|lan|home|corp)$/.test(host) || /^[\d.]+$/.test(host) || host.includes(":") || host.includes("[");
    return (url.protocol === "https:" || url.protocol === "http:") && host.includes(".") && !internal ? url : null;
  } catch {
    return null;
  }
}

async function readCapped(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let html = "";
  let bytes = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    bytes += chunk.value.byteLength;
    html += decoder.decode(chunk.value, { stream: true });
    if (bytes >= SITE_MAX_BYTES) {
      await reader.cancel();
      break;
    }
  }
  return html;
}

/** GET with manual redirects (each hop re-checked as a public URL) under one 4s budget. Null on any failure. */
async function fetchPage(start: string) {
  const signal = AbortSignal.timeout(SITE_FETCH_TIMEOUT_MS);
  let url = publicHttpUrl(start);
  try {
    for (let hop = 0; url && hop <= SITE_MAX_REDIRECTS; hop++) {
      const response = await fetch(url, {
        redirect: "manual",
        headers: { "User-Agent": SITE_USER_AGENT, Accept: "text/html,application/xhtml+xml" },
        signal,
        cache: "no-store",
      });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        const location = response.headers.get("location");
        url = location ? publicHttpUrl(location, url.toString()) : null;
        continue;
      }
      if (!response.ok || !/html|text/i.test(response.headers.get("content-type") ?? "")) {
        await response.body?.cancel();
        return null;
      }
      return { finalUrl: url.toString(), html: await readCapped(response) };
    }
  } catch {
    return null;
  }
  return null;
}

async function mapPool<T, R>(items: T[], concurrency: number, run: (item: T) => Promise<R>) {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      for (let index = next++; index < items.length; index = next++) results[index] = await run(items[index]);
    }),
  );
  return results;
}

/**
 * Free direct scan of each listing website (and /contact while still on the agent's vanity domain). Returns the
 * enriched candidates plus the keys whose vanity domain 301s to a carrier microsite, which step A then skips.
 */
async function scanSites(candidates: LeadCandidate[]) {
  const targets = candidates.filter((candidate) => candidate.website && !onDomain(hostOf(candidate.website), SOCIAL_DOMAINS) && (!candidate.email || !candidate.facebook_url));
  const redirected = new Set<string>();
  const scans = await mapPool(targets, SITE_FETCH_CONCURRENCY, async (candidate) => {
    const home = await fetchPage(candidate.website!);
    if (!home) return null;
    const onVanity = Boolean(candidate.vanity_domain && onDomain(hostOf(home.finalUrl), [candidate.vanity_domain]));
    if (candidate.vanity_domain && isCarrierSite(home.finalUrl)) redirected.add(candidate.key);
    const contact = onVanity && !candidate.email ? await fetchPage(new URL("/contact", home.finalUrl).toString()) : null;
    return contactsFromHtml(`${home.html}\n${contact?.html ?? ""}`);
  });
  const byKey = new Map(targets.map((candidate, index) => [candidate.key, scans[index]]));
  const enriched = candidates.map((candidate) => {
    const found = byKey.get(candidate.key);
    if (!found) return candidate;
    const facebook = candidate.facebook_url ?? found.facebooks[0] ?? null;
    const email = candidate.email ? null : pickEmail(found.emails, candidate);
    return { ...candidate, facebook_url: facebook, ...(email ? { email, email_source: "site" as const } : {}) };
  });
  return { candidates: enriched, redirected };
}

/** Step A: fills missing emails (and Facebook pages) from contact-info actor rows, matched by start URL. */
export function applyWebsiteContacts(candidates: LeadCandidate[], rows: Item[]) {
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
    const facebook = candidate.facebook_url ?? found.facebooks.find(isFacebookPage) ?? null;
    if (candidate.email) return { ...candidate, facebook_url: facebook };
    const email = pickEmail(found.emails, candidate);
    return { ...candidate, facebook_url: facebook, ...(email ? { email, email_source: "website" as const } : {}) };
  });
}

/** Step B: emails (and Facebook pages) parsed from Google result titles/snippets, matched by query term. */
export function applySearchResults(candidates: LeadCandidate[], pages: Item[], queryByKey: Map<string, string>) {
  const byQuery = new Map<string, { emails: string[]; facebooks: string[] }>();
  for (const page of pages) {
    const term = str(asRecord(page.searchQuery).term);
    if (!term) continue;
    const entry = byQuery.get(term) ?? { emails: [], facebooks: [] };
    for (const result of Array.isArray(page.organicResults) ? page.organicResults : []) {
      const record = asRecord(result);
      const url = str(record.url);
      entry.emails.push(...emailsInText(`${str(record.title) ?? ""} ${str(record.description) ?? ""}`));
      if (isFacebookPage(url)) entry.facebooks.push(url!);
    }
    byQuery.set(term, entry);
  }
  return candidates.map((candidate) => {
    const query = queryByKey.get(candidate.key);
    const found = query ? byQuery.get(query) : undefined;
    if (!found) return candidate;
    const facebook = candidate.facebook_url ?? found.facebooks[0] ?? null;
    if (candidate.email) return { ...candidate, facebook_url: facebook };
    const email = pickMatchingEmail(found.emails, candidate);
    return { ...candidate, facebook_url: facebook, ...(email ? { email, email_source: "search" as const } : {}) };
  });
}

/** Step C (optional): Hunter Email Finder for a vanity domain. Returns null on no match; throws a sanitized message. */
async function hunterLookup(key: string, candidate: LeadCandidate) {
  const domain = candidate.vanity_domain;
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
  return email && (verified || score >= 70) ? pickEmail([email], candidate) : null;
}

/** Step C (optional): Apollo People Match by name + organization (+ vanity domain), including personal emails. */
async function apolloLookup(key: string, candidate: LeadCandidate) {
  if (!candidate.contact_name) return null;
  const params = new URLSearchParams({ name: candidate.contact_name, organization_name: candidate.agency_name, reveal_personal_emails: "true" });
  if (candidate.vanity_domain) params.set("domain", candidate.vanity_domain);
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
  return pickEmail(emails, candidate, { strict: false });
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
  const carrierFocus = carrierFocusFor(carrier_target);

  const started = Date.now();
  const remainingS = () => Math.floor((BUDGET_MS - (Date.now() - started)) / 1000);
  const warnings: string[] = [];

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
    { timeoutS: MAPS_TIMEOUT_S, maxItems: max_leads, maxChargeUsd: MAPS_MAX_CHARGE_USD },
  );
  let candidates = candidatesFromPlaces(places, { city, state }).slice(0, max_leads);

  let redirected = new Set<string>();
  if (remainingS() > 40) ({ candidates, redirected } = await scanSites(candidates));
  else warnings.push("Direct website scan skipped: search time budget used up.");

  const runStep = async (label: string, maxTimeoutS: number, run: (timeoutS: number) => Promise<void>) => {
    const timeoutS = Math.min(maxTimeoutS, remainingS() - 10);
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

  const deeper = candidates.filter((candidate) => candidate.vanity_domain && !redirected.has(candidate.key) && !candidate.email);
  if (env.contactActor && deeper.length) {
    await runStep("Website email crawl", CRAWL_TIMEOUT_S, async (timeoutS) => {
      const urls = deeper.map((candidate) => candidate.website!);
      const rows = await runActor(
        token,
        env.contactActor!,
        {
          startUrls: urls.map((url) => ({ url })),
          maxRequestsPerStartUrl: CONTACT_PAGES_PER_SITE,
          maxDepth: 1,
          maxRequests: urls.length * CONTACT_PAGES_PER_SITE,
          sameDomain: true,
          mergeContacts: true,
          proxyConfig: { useApifyProxy: true },
        },
        { timeoutS, maxItems: urls.length * CONTACT_PAGES_PER_SITE, maxChargeUsd: STEP_MAX_CHARGE_USD },
      );
      candidates = applyWebsiteContacts(candidates, rows);
    });
  }

  const missing = candidates.filter((candidate) => !candidate.email).slice(0, MAX_SEARCH_QUERIES);
  if (env.searchActor && missing.length) {
    await runStep("Google email search", SEARCH_TIMEOUT_S, async (timeoutS) => {
      const carrierDomain = CARRIER_EMAIL_DOMAINS[carrierFocus] ?? null;
      const queryByKey = new Map(missing.map((candidate) => [candidate.key, emailSearchQuery(candidate, carrierDomain)]));
      const queries = [...new Set(queryByKey.values())];
      const pages = await runActor(
        token,
        env.searchActor!,
        { queries: queries.join("\n"), maxPagesPerQuery: 1, countryCode: "us", languageCode: "en", mobileResults: false },
        { timeoutS, maxItems: queries.length, maxChargeUsd: STEP_MAX_CHARGE_USD },
      );
      candidates = applySearchResults(candidates, pages, queryByKey);
    });
  }

  if (remainingS() > 20) {
    if (env.hunterKey) {
      const key = env.hunterKey;
      candidates = await paidFallback(candidates, (candidate) => Boolean(candidate.vanity_domain && candidate.contact_name), "hunter", (candidate) => hunterLookup(key, candidate), warnings);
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
    },
    carrier_focus: carrierFocus,
    warnings,
  };
}
