/**
 * Inbound Gmail triage for /api/webhooks/outreach-reply (Make.com "Watch Emails"). Pure: no I/O, so the
 * classification rules are unit-tested directly. Order matters: a bounce also carries `Auto-Submitted`, and
 * an opt-out is a human reply.
 */
import { OPT_OUT_LINE } from "./sequence";

export type InboundKind = "bounce" | "auto_reply" | "opt_out" | "reply";

export type InboundEmail = {
  from_email: string;
  subject?: string;
  snippet?: string;
  text_body?: string;
  thread_id?: string;
  message_id?: string;
  headers?: { auto_submitted?: string; x_autoreply?: string };
};

const ADDRESS = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;

/** `"Marcus Vance <Marcus@Agency.com>"` or a bare address -> `marcus@agency.com`; `+tag` aliases are kept. */
export function parseAddress(raw: string | null | undefined) {
  if (!raw) return null;
  const angled = /<([^>]+)>/.exec(raw)?.[1] ?? raw;
  const match = angled.match(ADDRESS)?.[0];
  return match ? match.toLowerCase() : null;
}

const BOUNCE_SENDER = /^(mailer-daemon|postmaster|mail-daemon|maildelivery|bounces?)([+@])/i;
const BOUNCE_SUBJECT =
  /delivery status notification|undeliver(?:able|ed)|delivery (?:has )?failed|mail delivery (?:failed|subsystem)|returned mail|failure notice|address not found|message not delivered|could not be delivered|delivery failure/i;
const AUTO_SUBJECT =
  /\b(?:out of (?:the )?office|automatic reply|auto[- ]?reply|auto[- ]?response|autoreply|away from (?:my|the) (?:desk|office)|on vacation|on leave|ooo)\b/i;
const HEADER_OFF = /^(?:no|false|0|none)$/i;
const OPT_OUT =
  /\b(?:no thanks|no thank you|not interested|unsubscribe|remove me|take me off|stop (?:emailing|contacting|sending)|please stop|do not (?:email|contact)|don'?t (?:email|contact))\b/i;
/** Where the quoted thread starts in a reply: Gmail / Apple "On ... wrote:", Outlook headers or rule, `>` lines. */
const QUOTE_START = /^(?:On .{0,200}wrote:\s*$|-{2,}\s*Original Message|_{8,}|From:\s|Sent from my |>)/im;
/** Gmail snippets flatten the thread onto one line, so the "On Tue, Dec 30 ... wrote:" marker can sit mid-line. */
const QUOTE_INLINE = /\s+On (?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,? [^\n]{0,200}?wrote:/i;
/** Our own opt-out instruction, in case a truncated quote survives the cut. */
const OUR_OPT_OUT = /reply\s+["“]?no thanks["”]?/gi;

/** The prospect's own words: the body (or snippet) above the quoted thread, minus our opt-out sentence. */
export function freshText(email: Pick<InboundEmail, "text_body" | "snippet">) {
  let body = (email.text_body?.trim() || email.snippet?.trim() || "").replace(/\r\n/g, "\n");
  for (const marker of [QUOTE_START, QUOTE_INLINE]) {
    const cut = marker.exec(body);
    if (cut) body = body.slice(0, cut.index);
  }
  return body.replace(OPT_OUT_LINE, "").replace(OUR_OPT_OUT, "").trim();
}

const headerOn = (value: string | undefined) => Boolean(value?.trim()) && !HEADER_OFF.test(value!.trim());

export function classifyInbound(email: InboundEmail): InboundKind {
  const sender = parseAddress(email.from_email) ?? "";
  const subject = email.subject ?? "";
  if (BOUNCE_SENDER.test(sender) || BOUNCE_SUBJECT.test(subject)) return "bounce";
  if (headerOn(email.headers?.auto_submitted) || headerOn(email.headers?.x_autoreply) || AUTO_SUBJECT.test(subject)) return "auto_reply";
  return OPT_OUT.test(freshText(email)) ? "opt_out" : "reply";
}

const EXPLICIT_RECIPIENT = [
  /(?:Original|Final)-Recipient:\s*rfc822;\s*<?([^\s<>;]+@[^\s<>;]+)/gi,
  /wasn'?t delivered to\s+<?([^\s<>]+@[^\s<>]+?)>?(?=[\s.,;]|$)/gi,
  /(?:following recipients?|could not be delivered to|delivery to)\b[^@\n]{0,60}?<?([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/gi,
];

/**
 * Candidate failed recipients from a bounce, most specific first: DSN recipient fields and the Gmail /
 * Outlook "wasn't delivered to" lines, then any other address in the body except daemons and `ignore`
 * (our own sending inbox).
 */
export function bouncedRecipients(email: Pick<InboundEmail, "text_body" | "snippet" | "from_email">, ignore: (string | null | undefined)[] = []) {
  const body = [email.text_body, email.snippet].filter(Boolean).join("\n");
  const skip = new Set([parseAddress(email.from_email), ...ignore.map((value) => parseAddress(value))].filter(Boolean));
  const explicit = EXPLICIT_RECIPIENT.flatMap((pattern) => [...body.matchAll(pattern)].map((match) => match[1]));
  const loose = body.match(ADDRESS) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...explicit, ...loose]) {
    const address = parseAddress(raw);
    if (!address || seen.has(address) || skip.has(address) || BOUNCE_SENDER.test(address) || /@(?:[a-z0-9-]+\.)*(?:google|googlemail)\.com$/.test(address)) continue;
    seen.add(address);
    out.push(address);
  }
  return out;
}
