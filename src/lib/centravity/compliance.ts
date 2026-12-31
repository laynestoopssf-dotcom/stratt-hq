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

/** Beta 2.0 pricing. The stage key `beta_50` predates it; never quote $50 in outbound copy. */
export const BETA_OFFER_COPY = "$75/month (60-day Beta 2.0)";

const OUTDATED_PRICE_PATTERNS = [/\$\s?50(?![\d,.]\d)(?:\.00)?(?!\d)/gi, /(?<![\d$])\b50\s*(?:dollars|bucks|usd)\b/gi, /\bfifty\s+dollars\b/gi];

/** Retired $50 beta pricing quoted anywhere in a draft field ("$50/mo", "50 dollars", "fifty dollars"). */
export function findOutdatedPricing(label: string, text: string | null | undefined) {
  if (!text) return [];
  const found = new Set<string>();
  for (const pattern of OUTDATED_PRICE_PATTERNS) for (const match of text.matchAll(pattern)) found.add(match[0].trim());
  return [...found].map((hit) => `${label}: "${hit}" is outdated beta pricing (Beta 2.0 is ${BETA_OFFER_COPY})`);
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

/** Prompt block for Alfred (Centravity Supervisor) on every outbound Centravity playbook. */
export const CENTRAVITY_DRAFTER_RULES = `CENTRAVITY OUTBOUND COMPLIANCE WALL (hard rule, checked deterministically before approval, queueing, and send):
- Frame every email around captive P&C agency floor scoreboards, producer commission pacing, and AI objection coaching. Speak to the agency owner's floor, producers, and month-end pacing without naming any carrier, brand, or carrier slogan.
- Prospect lists are sourced internally; never reveal where a lead came from or which carrier an agency writes for.
- Never write any of these (any casing, spacing, or inside a URL/email): ${TERM_LIST}.
- Sign off exactly "Layne Stoops | Centravity HQ". Never sign as or mention Stoops Insurance or any insurance practice.
- Write "AI coaching" or "an AI coaching tool", never "an AI coaching" on its own.
- Beta pricing, whenever it is mentioned, is exactly ${BETA_OFFER_COPY}. Never quote $50 or any other beta price.`;

/** Prompt block for the Centravity QC Critic. */
export const CENTRAVITY_CRITIC_RULES = `CENTRAVITY OUTBOUND COMPLIANCE WALL: automatically FAIL (passed=false, score <= 0.3) any outbound draft that names a carrier or uses any of ${TERM_LIST}, in any casing, spacing, URL, or email address. Quote each offending phrase as a violation. Copy should be framed around captive P&C agency floor scoreboards, producer commission pacing, and AI objection coaching without naming any carrier, and signed "Layne Stoops | Centravity HQ".
CENTRAVITY PRICING: the beta offer is ${BETA_OFFER_COPY}. FAIL any draft quoting $50 (or "50 dollars") as outdated pricing, and flag any other beta price as a violation.
RECIPIENTS: the recipient address is routing, not copy, and is not shown to you. Sending to an agent's carrier inbox (for example @statefarm.com) is allowed; judge only what the email says.`;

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
