/**
 * Client-safe hard compliance wall for Centravity outbound copy. Prospects are sourced internally from captive
 * agency directories, but no outbound email may name a carrier or any of Layne's insurance-practice identities.
 * Mirrored in SQL by public.centravity_outbound_violations (migration 013); keep the two lists in sync.
 */

type ForbiddenTerm = { term: string; pattern: RegExp };

const SEP = String.raw`[\s._\-]*`;
const phrase = (term: string) =>
  new RegExp(String.raw`(?<![a-z0-9])${term.split(" ").join(SEP).replace(/neighbor/, "neighbou?r")}(?![a-z0-9])`, "gi");
const handle = (term: string) => new RegExp(term, "gi");

/** Longest first so a span matched by "like a good neighbor" is not reported again as "good neighbor". */
export const CENTRAVITY_FORBIDDEN_TERMS: readonly ForbiddenTerm[] = [
  { term: "like a good neighbor", pattern: phrase("like a good neighbor") },
  { term: "stoops insurance", pattern: phrase("stoops insurance") },
  { term: "inwinsurancegroup", pattern: handle("inwinsurancegroup") },
  { term: "beardedagentnw", pattern: handle("beardedagentnw") },
  { term: "laynestoopssf", pattern: handle("laynestoopssf") },
  { term: "good neighbor", pattern: phrase("good neighbor") },
  { term: "bearded agent", pattern: phrase("bearded agent") },
  { term: "state farm", pattern: phrase("state farm") },
  { term: "statefarm", pattern: handle("statefarm") },
];

/**
 * What Centravity writes. The recipient address is deliberately absent: agents often use their carrier inbox
 * (e.g. first.last.abcd@statefarm.com) and sending there is allowed; the wall governs copy only.
 */
export type CentravityCopy = {
  subject?: string | null;
  text?: string | null;
  html?: string | null;
  from?: string | null;
  replyTo?: string | null;
};
export type ComplianceResult = { valid: boolean; violations: string[] };

/**
 * Draft payload keys that route the email rather than form its copy, so a carrier domain in the recipient
 * address never trips the wall. Mirrored in SQL by enforce_centravity_task_wall (migration 015).
 */
export const ROUTING_FIELDS: ReadonlySet<string> = new Set(["deal_id", "to_email", "event_key"]);

/** The draft payload without routing keys: exactly the text a copy scanner or reviewer should judge. */
export function copyPayload<T>(payload: T): T {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  return Object.fromEntries(Object.entries(payload).filter(([key]) => !ROUTING_FIELDS.has(key))) as T;
}

/**
 * Beta 2.0 offer. The stage key `beta_50` predates it; never quote $50, and never say "$75/month for 60 days"
 * (that implies paying $75 during the free beta).
 */
export const BETA_OFFER_COPY =
  "Round 2 of our beta: first 60 days free, then locked in at $75/month for life if they stay";

const OUTDATED_PRICE_PATTERNS = [/\$\s?50(?![\d,.]\d)(?:\.00)?(?!\d)/gi, /(?<![\d$])\b50\s*(?:dollars|bucks|usd)\b/gi, /\bfifty\s+dollars\b/gi];

/** Backwards phrasing that charges $75 during the 60-day free beta. */
const BACKWARDS_BETA_PATTERNS = [
  /\$\s?75(?:\.00)?\s*(?:\/\s*mo(?:nth)?|(?:a|per)\s+month)\s+(?:for|over|during)\s+(?:the\s+)?(?:first\s+)?60[\s-]*days?/gi,
  /(?<![\d$])\b75\s*(?:dollars?\s+)?(?:a|per)\s+month\s+(?:for|over|during)\s+(?:the\s+)?(?:first\s+)?60[\s-]*days?/gi,
  /\b(?:(?:for|over|during)\s+(?:the\s+)?)?(?:first\s+)?60[\s-]*days?\s+(?:at|for)\s+\$?\s?75(?:\.00)?\s*(?:\/\s*mo(?:nth)?|(?:a|per)\s+month)?/gi,
  /\$\s?75(?:\.00)?\s*(?:\/\s*mo(?:nth)?|(?:a|per)\s+month)\s+(?:60[\s-]*day|sixty[\s-]*day)\s+(?:beta|trial)/gi,
  /\b60[\s-]*day\s+paid\s+beta\b/gi,
];

/** Retired $50 pricing, or the backwards "$75/month for 60 days" phrasing, in a draft field. */
export function findOutdatedPricing(label: string, text: string | null | undefined) {
  if (!text) return [];
  const found = new Set<string>();
  for (const pattern of OUTDATED_PRICE_PATTERNS) for (const match of text.matchAll(pattern)) found.add(match[0].trim());
  const outdated = [...found].map((hit) => `${label}: "${hit}" is outdated beta pricing (Beta 2.0 is ${BETA_OFFER_COPY})`);
  const backwards = new Set<string>();
  for (const pattern of BACKWARDS_BETA_PATTERNS) for (const match of text.matchAll(pattern)) backwards.add(match[0].trim());
  return [
    ...outdated,
    ...[...backwards].map(
      (hit) => `${label}: "${hit}" charges $75 during the free beta. Say "first 60 days free", then "$75/month" or "$75 a month" locked in for life`,
    ),
  ];
}

type Hit = { term: string; text: string; start: number; end: number };

function scan(text: string): Hit[] {
  const hits: Hit[] = [];
  for (const { term, pattern } of CENTRAVITY_FORBIDDEN_TERMS) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (!hits.some((hit) => hit.start <= start && hit.end >= end)) hits.push({ term, text: match[0], start, end });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

function fieldViolations(label: string, text: string | null | undefined) {
  if (!text) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const hit of scan(text)) {
    const message = `${label}: "${hit.text.replace(/\s+/g, " ")}" (forbidden: ${hit.term})`;
    if (!seen.has(message)) {
      seen.add(message);
      out.push(message);
    }
  }
  return out;
}

/** Deterministic case-insensitive phrase/handle check of the subject, both bodies, and our own sender headers. */
export function validateCentravityOutboundCopy({ subject, text, html, from, replyTo }: CentravityCopy): ComplianceResult {
  const violations = [
    ...fieldViolations("subject", subject),
    ...fieldViolations("text_body", text),
    ...fieldViolations("html_body", html),
    ...fieldViolations("from", from),
    ...fieldViolations("reply-to", replyTo),
  ];
  return { valid: violations.length === 0, violations };
}

const TERM_LIST = CENTRAVITY_FORBIDDEN_TERMS.map(({ term }) => JSON.stringify(term)).join(", ");

/** The one founder story outbound copy may tell. His agency, its carrier, and his handles are never named. */
export const FOUNDER_STORY =
  "Layne runs an agency up in Spokane with his own team of producers. He got tired of duct-taping spreadsheets together just to see daily pacing and where everyone stood between commission statements, so he built Centravity for his own floor (live sales leaderboards, commission tracking, and AI producer coaching) and is opening a small second round of beta for a few other agency owners.";

/** Prompt block for Alfred (Centravity Supervisor) on every outbound Centravity playbook. */
export const CENTRAVITY_DRAFTER_RULES = `CENTRAVITY OUTBOUND VOICE (one working agency owner writing to another, never an AI sales template):
- Write as Layne, peer to peer: plain, conversational, grounded. ${FOUNDER_STORY}
- Greet by first name only and casually ("Hey Marcus," or "Marcus,"). Never put the prospect's full agency or DBA name in a subject line or the opening lines.
- Never write "captive" in any form ("captive agent", "captive agency", "captive P&C"), and never name or allude to the prospect's city or state ("your agency in Boise", "agents in ID"). Fellow owners don't talk like that; it reads as a scraped lead list.
- No SaaS buzzwords: unlock, supercharge, streamline, game-changer, revolutionize, seamless, cutting-edge, next-level, empower, synergy.
- Keep the value arc: daily pacing, where every producer stands between commission statements, live sales leaderboards, commission tracking, and AI producer coaching.

CENTRAVITY OUTBOUND COMPLIANCE WALL (hard rule, checked deterministically before approval, queueing, and send):
- Layne may say he runs his own agency in Spokane with his own producers. Never name that agency, its carrier, Stoops Insurance, The Bearded Agent, his personal handles or email, or any other STRATT venture, and never imply any carrier built, endorses, or partners with Centravity.
- Prospect lists are sourced internally; never reveal where a lead came from or which carrier an agency writes for.
- Never write any of these (any casing, spacing, or inside a URL/email): ${TERM_LIST}.
- Sign off exactly "Layne Stoops | Centravity HQ".
- Write "AI coaching" or "an AI coaching tool", never "an AI coaching" on its own.
- Beta offer, whenever it is mentioned: ${BETA_OFFER_COPY}. Never write "$75/month for 60 days" or "$75 a month for 60 days" (that implies paying during the free beta). Never quote $50 or any other beta price.
- Pace the offer: Step 1 may casually mention a small second round of beta with the first 60 days free, without a heavy pricing pitch. Step 2 may note that Round 2 spots get the first 60 days free on their live floor. Step 3 gives the full close: wrapping up the second beta cohort, first 60 days completely free with hands-on setup, and if they keep it afterward they are locked in at $75/month for life instead of post-beta retail.`;

/** Prompt block for the Centravity QC Critic. */
export const CENTRAVITY_CRITIC_RULES = `CENTRAVITY OUTBOUND COMPLIANCE WALL: automatically FAIL (passed=false, score <= 0.3) any outbound draft that names a carrier or uses any of ${TERM_LIST}, in any casing, spacing, URL, or email address. Quote each offending phrase as a violation. Copy must be signed "Layne Stoops | Centravity HQ".
FOUNDER STORY: Layne saying he runs his own agency up in Spokane with his own producers and built Centravity for his own floor is ALLOWED and on-voice. It is a violation only if the copy names that agency, its carrier, Stoops Insurance, The Bearded Agent, his handles, or implies carrier endorsement.
CENTRAVITY VOICE: the target is one working agency owner writing to another. Flag as violations (quoting the text) these robotic, scraped-lead tells: any "captive" phrasing ("captive P&C", "captive agent", "captive agency"), any callout of the prospect's city or state ("your agency in Boise", "agents in ID"), the prospect's full agency/DBA name stuffed into a subject line or the opening lines, and SaaS buzzwords (unlock, supercharge, streamline, game-changer, and the like). Do NOT penalize a draft for omitting the prospect's city, state, or agency name: a casual first-name greeting ("Hey Marcus," or "Marcus,") is exactly right.
CENTRAVITY PRICING: the beta offer is ${BETA_OFFER_COPY}. FAIL any draft quoting $50 (or "50 dollars") as outdated pricing. FAIL any draft that says "$75/month for 60 days" or "$75 a month for 60 days" (or close variants such as "$75/mo for 60 days"): that implies paying $75 during the free 60 days. PASS "first 60 days free" plus "$75/month" or "$75 a month" as a lifetime lock-in after the free beta. Flag any other beta price as a violation. Step 1 should stay conversational and must not lead with a heavy pricing pitch.
RECIPIENTS: the recipient address is routing, not copy, and is not shown to you. Sending to an agent's carrier inbox (for example @statefarm.com) is allowed; judge only what the email says.`;

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
/** `hookOnly` tells are checked in subjects and the opening lines of each body, not the whole email. */
type Tell = { label: string; pattern: RegExp; hookOnly?: boolean };

const GENERIC_TELLS: readonly Tell[] = [
  { label: "captive phrasing", pattern: /\bcaptive(?:[\s-]+(?:p\s*&\s*c|agents?|agency|agencies|affiliated|insurance|owners?|offices?))?\b/gi },
  { label: "city/state callout", pattern: /\b(?:your|the)\s+(?:agency|office|team|shop|floor|agents?)\s+(?:in|out of|over in|down in|up in)\s+(?!Spokane\b)[A-Z][a-z]+/g },
  {
    label: "city/state callout",
    pattern: new RegExp(String.raw`\b(?:agents|agencies|agency owners)\s+(?:in|around|across|throughout)\s+(?!Spokane\b|${MONTHS}\b)(?:[A-Z]{2}\b|[A-Z][a-z]+)`, "g"),
  },
  {
    label: "SaaS buzzword",
    pattern:
      /\b(?:unlock(?:s|ed|ing)?|supercharg(?:e|es|ed|ing)|streamlin(?:e|es|ed|ing)|game[\s-]?chang(?:er|ers|ing)|revolutioniz(?:e|es|ed|ing)|cutting[\s-]edge|next[\s-]level|seamless(?:ly)?|synerg(?:y|ies)|empower(?:s|ed|ing)?)\b/gi,
  },
];

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What the Critic knows about the prospect, so it can catch their city, state, or DBA name in the copy. */
export type ProspectContext = { city?: string | null; state?: string | null; agencyName?: string | null };

function prospectTells({ city, state, agencyName }: ProspectContext) {
  const tells: Tell[] = [];
  const cityName = city?.trim();
  if (cityName && cityName.length > 2 && !/^spokane$/i.test(cityName)) {
    tells.push({ label: `prospect's city (${cityName})`, pattern: new RegExp(String.raw`(?<![a-z])${escapeRegex(cityName)}(?![a-z])`, "gi") });
  }
  const stateName = state?.trim();
  if (stateName && /^[A-Z]{2}$/.test(stateName) && stateName !== "WA") {
    tells.push({ label: `prospect's state (${stateName})`, pattern: new RegExp(String.raw`(?:\b(?:in|from|across|around|of)\s+|,\s*)${stateName}\b`, "g") });
  } else if (stateName && stateName.length > 3 && !/^washington$/i.test(stateName)) {
    tells.push({ label: `prospect's state (${stateName})`, pattern: new RegExp(String.raw`\b${escapeRegex(stateName)}\b`, "gi") });
  }
  const agency = stripCarrierMentions(agencyName);
  if (agency && agency.split(/\s+/).length >= 2) {
    tells.push({ label: "full agency/DBA name in the subject or hook", pattern: new RegExp(escapeRegex(agency), "gi"), hookOnly: true });
  }
  return tells;
}

/** The greeting plus the first paragraph of a body: where a stuffed DBA name reads most like a mail merge. */
const hookOf = (body: string) => body.split(/\n{2,}/).slice(0, 2).join("\n\n");

/**
 * QC Critic pre-flight for the fellow-owner voice: "captive" phrasing, city/state callouts, the prospect's
 * full DBA name in a subject or hook, and SaaS buzzwords. Omitting city or agency name is never flagged.
 */
export function roboticToneInDraft(skillName: string, payload: unknown, prospect: ProspectContext = {}) {
  if (!isCentravityOutboundSkill(skillName) || !payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const specific = prospectTells(prospect);
  const out = new Set<string>();
  for (const [key, value] of Object.entries(payload)) {
    if (INTERNAL_FIELDS.has(key) || ROUTING_FIELDS.has(key)) continue;
    const text = leafText(value);
    const hook = key.endsWith("_subject") ? text : key.endsWith("_body") ? hookOf(text) : "";
    for (const { label, pattern, hookOnly } of [...GENERIC_TELLS, ...specific]) {
      for (const match of (hookOnly ? hook : text).matchAll(pattern)) {
        out.add(`${key}: "${match[0].replace(/\s+/g, " ")}" reads like a scraped-lead template (${label})`);
      }
    }
  }
  return [...out];
}

/** Centravity playbooks whose output is internal to Layne (never sent) and so outside the outbound wall. */
const INTERNAL_SKILLS = new Set(["demo_precall_brief"]);
const INTERNAL_FIELDS = new Set(["personalization_rationale"]);

export function isCentravityOutboundSkill(skillName: string) {
  return !INTERNAL_SKILLS.has(skillName);
}

const leafText = (value: unknown): string =>
  typeof value === "string"
    ? value
    : Array.isArray(value)
      ? value.map(leafText).join("\n")
      : value && typeof value === "object"
        ? Object.values(value).map(leafText).join("\n")
        : "";

/** Runs the wall over every outbound field of a Centravity draft payload, labelled by field name. */
export function validateCentravityDraft(skillName: string, payload: unknown): ComplianceResult {
  if (!isCentravityOutboundSkill(skillName) || !payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { valid: true, violations: [] };
  }
  const violations = Object.entries(payload)
    .filter(([key]) => !INTERNAL_FIELDS.has(key) && !ROUTING_FIELDS.has(key))
    .flatMap(([key, value]) => fieldViolations(key, leafText(value)));
  return { valid: violations.length === 0, violations };
}

/** QC Critic pre-flight: retired $50 beta pricing in any outbound field of a Centravity draft. */
export function outdatedPricingInDraft(skillName: string, payload: unknown) {
  if (!isCentravityOutboundSkill(skillName) || !payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  return Object.entries(payload)
    .filter(([key]) => !INTERNAL_FIELDS.has(key) && !ROUTING_FIELDS.has(key))
    .flatMap(([key, value]) => findOutdatedPricing(key, leafText(value)));
}

/**
 * Strips carrier and practice references from scraped merge variables (agency name, title, pain signal) so
 * "Dana Whitfield - State Farm Insurance Agent" never interpolates into cold copy. Returns null when nothing
 * meaningful is left.
 */
export function stripCarrierMentions(value: string | null | undefined) {
  if (!value) return null;
  let text = value.replace(/(?:https?:\/\/)?\S*(?:statefarm|laynestoopssf|beardedagentnw|inwinsurancegroup)\S*/gi, " ");
  for (const hit of scan(text).reverse()) text = `${text.slice(0, hit.start)} ${text.slice(hit.end)}`;
  text = text
    .replace(/\s*[-|·•,:/]\s*(?=[-|·•,:/]|$)/g, "")
    .replace(/^\s*[-|·•,:/]\s*/, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return /[a-z0-9]/i.test(text) ? text : null;
}
