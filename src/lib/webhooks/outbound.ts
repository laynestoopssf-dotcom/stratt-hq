import "server-only";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export type OutboundWebhook = { url: URL | null; invalid: boolean; secret: string | null };

/** A Make.com scenario URL from env, plus STRATT_WEBHOOK_SECRET for the `x-stratt-webhook-secret` header. */
export function outboundWebhook(
  envName: "MAKE_LORRETTA_WEBHOOK_URL" | "MAKE_DOC_SYNC_WEBHOOK_URL" | "MAKE_CENTRAVITY_OUTREACH_WEBHOOK_URL",
): OutboundWebhook {
  const raw = process.env[envName]?.trim();
  const secret = process.env.STRATT_WEBHOOK_SECRET?.trim() || null;
  if (!raw) return { url: null, invalid: false, secret };
  try {
    const url = new URL(raw);
    // Plain http is allowed only for a local mock scenario.
    const ok = url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname));
    return ok ? { url, invalid: false, secret } : { url: null, invalid: true, secret };
  } catch {
    return { url: null, invalid: true, secret };
  }
}

/** Make.com's Webhook response body as a plain object; anything else (e.g. "Accepted") reads as {}. */
export async function readJsonObject(response: Response): Promise<Record<string, unknown>> {
  const text = (await response.text().catch(() => "")).slice(0, 20_000).trim();
  if (!text.startsWith("{")) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
