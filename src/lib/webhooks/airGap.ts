import "server-only";

/** Normalized (lowercase, no separators) key names that may never cross the stoops_spokane air-gap. */
const BLOCKED_KEYS = new Set(
  [
    "ssn", "social_security", "social_security_number", "dob", "date_of_birth", "birthdate", "birthday",
    "policy", "policy_number", "policy_id", "policyholder", "carrier", "carrier_name", "premium",
    "quote", "quote_id", "coverage", "vin", "driver_license", "drivers_license", "license_number",
    "medical", "health_history", "beneficiary", "underwriting", "claim_number",
  ].map(normalizeKey),
);

const SSN_PATTERN = /\b\d{3}[- ]?\d{2}[- ]?\d{4}\b/;

function normalizeKey(key: string) {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export type AirGapFinding = { path: string; reason: "blocked_key" | "ssn_pattern" };

/**
 * Walks every nested key and string value. Findings report paths only, never values, so rejected PII is
 * not echoed back or logged.
 */
export function scanAirGap(value: unknown, path = "$", findings: AirGapFinding[] = []): AirGapFinding[] {
  if (typeof value === "string") {
    if (SSN_PATTERN.test(value)) findings.push({ path, reason: "ssn_pattern" });
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => scanAirGap(item, `${path}[${index}]`, findings));
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      const childPath = `${path}.${key}`;
      if (BLOCKED_KEYS.has(normalizeKey(key))) findings.push({ path: childPath, reason: "blocked_key" });
      scanAirGap(child, childPath, findings);
    }
  }
  return findings;
}
