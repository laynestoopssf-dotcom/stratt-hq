import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/requireOwner";
import { apiError } from "@/lib/api/errors";

export type CallerCheck = { ok: true; via: "secret" | "owner" } | { ok: false; response: NextResponse };

/** Constant-time compare; hashing first makes the comparison independent of input length. */
function secretsMatch(provided: string, expected: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(provided), digest(expected));
}

function checkSecret(provided: string, envName: "STRATT_WEBHOOK_SECRET" | "Q_RELAY_SECRET" | "CRON_SECRET"): CallerCheck {
  const expected = process.env[envName];
  if (!expected) {
    return { ok: false, response: apiError(503, "secret_not_configured", `${envName} is not set on the server.`) };
  }
  if (!secretsMatch(provided, expected)) {
    return { ok: false, response: apiError(401, "invalid_secret", "Credential rejected.") };
  }
  return { ok: true, via: "secret" };
}

async function ownerFallback(): Promise<CallerCheck> {
  const owner = await requireOwner();
  return owner.ok ? { ok: true, via: "owner" } : owner;
}

/**
 * /api/webhooks/*: `x-stratt-webhook-secret` for automations (Make.com), or a signed-in owner
 * session for the in-app simulator. A presented-but-wrong secret never falls back to the session.
 */
export async function authorizeWebhook(request: Request): Promise<CallerCheck> {
  const provided = request.headers.get("x-stratt-webhook-secret");
  return provided ? checkSecret(provided, "STRATT_WEBHOOK_SECRET") : ownerFallback();
}

/** /api/q-relay: `Authorization: Bearer <Q_RELAY_SECRET>` for Q/Cursor, or a signed-in owner session. */
export async function authorizeQRelay(request: Request): Promise<CallerCheck> {
  const header = request.headers.get("authorization");
  if (!header) return ownerFallback();
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return { ok: false, response: apiError(401, "invalid_secret", "Expected Authorization: Bearer <token>.") };
  return checkSecret(match[1], "Q_RELAY_SECRET");
}

/** /api/cron/*: Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`. No session fallback. */
export function authorizeCron(request: Request): CallerCheck {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization")?.trim() ?? "");
  if (!match) return { ok: false, response: apiError(401, "invalid_secret", "Expected Authorization: Bearer <CRON_SECRET>.") };
  return checkSecret(match[1], "CRON_SECRET");
}
