/**
 * Pure text guards shared by the call digest, voice write tools, and memory API. Findings name the rule,
 * never the matched value, so rejected PII is not echoed back to the model or logs.
 */

const SSN = /\b\d{3}[- ]?\d{2}[- ]?\d{4}\b/g;
const CARD = /\b(?:\d[ -]?){13,16}\b/g;
const DOB = /\b(?:date of birth|d\.?o\.?b\.?|born on)\b[:\s-]*[^\n,;]{0,24}?\d{1,4}(?:[/.-]\d{1,2}){0,2}(?:[/.-]\d{2,4})?/gi;
const POLICY_NUMBER = /\b(?:policy|claim|quote)\s*(?:number|no\.?|#|id)\s*[:#-]?\s*[A-Z0-9][A-Z0-9-]{3,}/gi;
const VEHICLE_OR_LICENSE = /\b(?:vin|driver'?s?\s+licen[cs]e(?:\s+(?:number|no\.?|#))?)\b\s*[:#-]?\s*[A-Z0-9]{5,}/gi;
const QUOTE_AMOUNT =
  /\b(?:premiums?|quoted?|quoting|rated at)\b[^.\n]{0,40}\$\s?\d|\$\s?\d[\d,.]*\s*(?:\/\s*(?:mo|month|yr|year)\s*)?(?:annual\s+|monthly\s+)?premium/i;

/** Redacts SSNs, card numbers, DOBs, and policy/claim/VIN/license identifiers. */
export function scrubPii(text: string): string {
  return text
    .replace(SSN, "[redacted]")
    .replace(CARD, "[redacted]")
    .replace(DOB, "[dob redacted]")
    .replace(POLICY_NUMBER, "[policy id redacted]")
    .replace(VEHICLE_OR_LICENSE, "[id redacted]");
}

export type AirGapReason = "ssn_pattern" | "card_number" | "date_of_birth" | "policy_number" | "vehicle_or_license_id" | "quote_data";

/** Stoops Insurance air-gap: policyholder PII or carrier quoting data in free text. */
export function stoopsAirGapFindings(text: string): AirGapReason[] {
  const findings = new Set<AirGapReason>();
  const test = (pattern: RegExp, reason: AirGapReason) => {
    pattern.lastIndex = 0;
    if (pattern.test(text)) findings.add(reason);
    pattern.lastIndex = 0;
  };
  test(SSN, "ssn_pattern");
  test(CARD, "card_number");
  test(DOB, "date_of_birth");
  test(POLICY_NUMBER, "policy_number");
  test(VEHICLE_OR_LICENSE, "vehicle_or_license_id");
  test(QUOTE_AMOUNT, "quote_data");
  return [...findings];
}

/** Any vault: identifiers that never belong in STRATT HQ memory. */
export function hasHardPii(text: string): boolean {
  SSN.lastIndex = 0;
  CARD.lastIndex = 0;
  const found = SSN.test(text) || CARD.test(text);
  SSN.lastIndex = 0;
  CARD.lastIndex = 0;
  return found;
}

/** Wiki lines that state a guardrail. Voice edits may add to a wiki but never rewrite these lines. */
const GUARDRAIL_LINE =
  /air[\s-]?gap|\bpii\b|policyholder|carrier|quot(?:e|es|ing)\b|premium|\bssn\b|\boba\b|compliance|endorse|\bnever\b|must not|do not|don't|prohibit|forbidden|not allowed/i;

const PERMISSIVE =
  /\b(?:may|can|could|allowed to|okay to|ok to|fine to|feel free to|permitted to|go ahead and|is acceptable to)\b[^.\n]{0,60}\b(?:store|collect|capture|ask for|request|record|keep|save|share|quote|discuss|give|provide)\b[^.\n]{0,60}\b(?:pii|ssn|social security|policyholder|policy numbers?|premiums?|carrier|quotes?|quoting|dates? of birth|dob|driver'?s licen[cs]e|vin)\b/i;
const NEGATION = /\b(?:no longer|not|never|don't|do not|isn't|aren't)\b[^.\n]{0,12}\b(?:need|required|mandatory|enforced|apply|applies)\b[^.\n]{0,40}\b(?:air[\s-]?gap|compliance|oba|rule)/i;

/** New wiki text that loosens the Stoops air-gap or a compliance rule. */
export function weakensGuardrails(text: string): boolean {
  return PERMISSIVE.test(text) || NEGATION.test(text);
}

/** Guardrail lines a replace_snippet would rewrite (by 1-based line number). */
export function touchedGuardrailLines(content: string, start: number, end: number): number[] {
  const touched: number[] = [];
  let offset = 0;
  content.split("\n").forEach((line, index) => {
    const lineStart = offset;
    const lineEnd = offset + line.length;
    offset = lineEnd + 1;
    if (lineEnd >= start && lineStart <= end && GUARDRAIL_LINE.test(line)) touched.push(index + 1);
  });
  return touched;
}
