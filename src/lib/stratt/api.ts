import type { ApiErrorBody } from "./types";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; code: string; message: string };

/** Browser helper for /api/stratt/* that normalizes error bodies into { code, message }. */
export async function callStratt<T>(path: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = (json as ApiErrorBody | null)?.error;
      return {
        ok: false,
        code: error?.code ?? `http_${response.status}`,
        message: error?.message ?? response.statusText,
      };
    }
    return { ok: true, data: json as T };
  } catch (err) {
    return { ok: false, code: "network", message: err instanceof Error ? err.message : "Network error" };
  }
}

const ERROR_TITLES: Record<string, string> = {
  gemini_not_configured: "Gemini is not configured",
  gemini_key_invalid: "Gemini API key rejected",
  gemini_rate_limited: "Gemini rate limit reached",
  gemini_bad_output: "Gemini returned unusable output",
  gemini_error: "Gemini request failed",
  unauthorized: "Session expired",
  forbidden: "Owner access required",
  network: "Network error",
};

export function strattErrorTitle(code: string, fallback: string): string {
  return ERROR_TITLES[code] ?? fallback;
}
