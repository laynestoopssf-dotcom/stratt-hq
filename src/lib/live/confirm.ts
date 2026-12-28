import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { StrattError } from "@/lib/api/errors";

/** A read-back stays confirmable for 10 minutes. */
const TTL_MS = 10 * 60 * 1000;

function secret() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new StrattError("server_misconfigured", "SUPABASE_SERVICE_ROLE_KEY is not set.", 503);
  return key;
}

/** Whitespace-insensitive, key-order-insensitive form, so a faithful echo of the previewed args still matches. */
function canonical(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value.replace(/\s+/g, " ").trim());
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function sign(scope: string, expires: number, payload: unknown) {
  return createHmac("sha256", `stratt-voice-confirm:${secret()}`)
    .update(`${scope}|${expires}|${canonical(payload)}`)
    .digest("base64url")
    .slice(0, 32);
}

/**
 * Proof that a write was previewed (and read back to Layne) before `confirmed: true`. Bound to the exact
 * action, so a confirmed call with different args gets a fresh preview instead of writing.
 */
export function issueConfirmation(scope: string, payload: unknown): string {
  const expires = Date.now() + TTL_MS;
  return `${expires.toString(36)}.${sign(scope, expires, payload)}`;
}

export function verifyConfirmation(scope: string, payload: unknown, token: string | undefined): boolean {
  if (!token) return false;
  const [expiresPart, mac] = token.split(".");
  const expires = parseInt(expiresPart ?? "", 36);
  if (!mac || !Number.isFinite(expires) || expires < Date.now()) return false;
  const expected = Buffer.from(sign(scope, expires, payload));
  const given = Buffer.from(mac);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
