/** Pure, client-safe text helpers for Centravity outreach copy. */
import { OPT_OUT_LINE, REPLY_OPTION, SIGNATURE } from "./sequence";

export function fillPlaceholders(text: string, calUrl: string) {
  return text.replace(/\{\{\s*cal_(?:link|url)\s*\}\}|\[cal(?:\.com)?[ _]link\]/gi, calUrl).trim();
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every legacy or drafted sign-off variant, rewritten to the one sanctioned signature. */
const SIGNOFF_PATTERN =
  /\s*(?:[-–—]\s*)?\bLayne(?:\s+Stoops)?\s*(?:[,|\n]\s*)*(?:Founder\s*,?\s*(?:of\s+)?)?Centravity(?:\s+HQ)?\b\.?\s*/g;

/** Small deterministic grammar fixes for recurring drafter slips. */
export function polishGrammar(text: string) {
  return text
    .replace(/\ban?\s+AI[- ]coaching(?=\s*(?:[.,;:!?)]|$)|\s+(?:for|to|that|and|or|on|in|with|so|which|from|built)\b)/gim, "AI coaching")
    .replace(/\ba\s+AI\b/g, "an AI")
    .replace(/\ban\s+(?=(?:producer|commission|scoreboard|floor)\b)/gi, "a ")
    .replace(/[ \t]+([,.;:!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ");
}

/** A subject is never blank: falls back to a specific, non-clickbait line. */
export function ensureSubject(subject: string | null | undefined, step: number) {
  const text = polishGrammar((subject ?? "").replace(/\s+/g, " ").trim());
  if (text) return text.slice(0, 200);
  return step === 3 ? "Closing the loop on your floor scoreboard" : "Month-end pacing for your producers";
}

/**
 * Drafts sometimes arrive as one run-on line. Puts the Cal.com link, the reply option, the signature, and the
 * opt-out on their own lines, and guarantees the link + reply option and the exact signature in every step.
 */
export function tidyBody(body: string, calUrl: string) {
  let text = polishGrammar(fillPlaceholders(body.replace(/\r\n/g, "\n"), calUrl));
  text = text.replace(new RegExp(`[ \\t]*\\n*[ \\t]*${escapeRegex(calUrl)}[ \\t]*\\n*[ \\t]*`, "g"), `\n\n${calUrl}\n\n`);
  text = text.replace(SIGNOFF_PATTERN, `\n\n${SIGNATURE}\n\n`);
  text = text.replace(/\s*If this isn['’]t a fit, just reply/g, "\n\nIf this isn't a fit, just reply");

  const optOutAt = text.search(/If this isn't a fit, just reply/);
  const insertBefore = (marker: string, block: string) => {
    const at = text.indexOf(marker);
    text = at >= 0 ? `${text.slice(0, at)}${block}\n\n${text.slice(at)}` : `${text}\n\n${block}`;
  };
  if (!text.includes(SIGNATURE)) {
    text = optOutAt >= 0 ? `${text.slice(0, optOutAt)}${SIGNATURE}\n\n${text.slice(optOutAt)}` : `${text}\n\n${SIGNATURE}`;
  }
  if (!text.includes(calUrl)) insertBefore(SIGNATURE, calUrl);
  if (!/\breply with\b/i.test(text)) {
    const at = text.indexOf(calUrl) + calUrl.length;
    text = `${text.slice(0, at)}\n\n${REPLY_OPTION}${text.slice(at)}`;
  }
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

/** Appends the opt-out line (if the draft lost it) and the CAN-SPAM postal address. */
export function withFooter(body: string, postalAddress: string | null) {
  let text = body.trim();
  if (!/reply\s+["“]?no thanks/i.test(text)) text = `${text}\n\n${OPT_OUT_LINE}`;
  if (postalAddress && !text.includes(postalAddress)) text = `${text}\n${postalAddress}`;
  return text;
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Minimal HTML twin of the plain-text body: one <p> per paragraph, bare URLs linked. */
export function toHtml(text: string) {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => {
      const html = escapeHtml(paragraph.trim())
        .replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`)
        .replace(/\n/g, "<br>");
      return `<p style="margin:0 0 14px">${html}</p>`;
    })
    .join("\n");
}
