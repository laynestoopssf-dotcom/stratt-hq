/** Pure, client-safe text helpers for Centravity outreach copy. */
import { OPT_OUT_LINE } from "./sequence";

export function fillPlaceholders(text: string, calUrl: string) {
  return text.replace(/\{\{\s*cal_(?:link|url)\s*\}\}|\[cal(?:\.com)?[ _]link\]/gi, calUrl).trim();
}

const SIGNATURE = "Layne\nFounder, Centravity HQ";
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Drafts sometimes arrive as one run-on line. Puts the Cal.com link, signature, and opt-out on their own
 * lines, and guarantees the link in steps 1 and 3 (the playbook requires it there).
 */
export function tidyBody(body: string, calUrl: string, step: number) {
  let text = fillPlaceholders(body.replace(/\r\n/g, "\n"), calUrl);
  text = text.replace(new RegExp(`[ \\t]*\\n*[ \\t]*${escapeRegex(calUrl)}[ \\t]*\\n*[ \\t]*`, "g"), `\n\n${calUrl}\n\n`);
  text = text.replace(/\s*\bLayne\s*,?\s*Founder,\s*Centravity HQ\.?\s*/g, `\n\n${SIGNATURE}\n\n`);
  text = text.replace(/\s*If this isn['’]t a fit, just reply/g, "\n\nIf this isn't a fit, just reply");
  if (step !== 2 && !text.includes(calUrl)) {
    text = text.includes(SIGNATURE) ? text.replace(SIGNATURE, `${calUrl}\n\n${SIGNATURE}`) : `${text}\n\n${calUrl}`;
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
