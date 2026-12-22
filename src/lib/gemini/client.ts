import "server-only";
import {
  ApiError,
  GoogleGenAI,
  type GenerateContentResponse,
  type GenerateContentResponseUsageMetadata,
} from "@google/genai";
import { z } from "zod";
import { estimateCostUsd } from "./pricing";

export const ORCHESTRATOR_MODEL = process.env.GEMINI_ORCHESTRATOR_MODEL || "gemini-3.5-flash-lite";
export const CRITIC_MODEL = process.env.GEMINI_CRITIC_MODEL || "gemini-3.5-flash-lite";

export type GeminiErrorCode =
  | "gemini_not_configured"
  | "gemini_key_invalid"
  | "gemini_rate_limited"
  | "gemini_bad_output"
  | "gemini_live_unavailable"
  | "gemini_billing_required"
  | "gemini_error";

export class GeminiError extends Error {
  /** Set when Gemini answered (and billed tokens) but the output was unusable. */
  usage?: GeminiUsage;

  constructor(
    readonly code: GeminiErrorCode,
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

export type GeminiUsage = {
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  duration_ms: number;
};

export type GeminiResult<T> = { data: T; usage: GeminiUsage };

/** Usage carried by a failed call, if Gemini responded before it failed. */
export function usageOf(err: unknown): GeminiUsage | undefined {
  return err instanceof GeminiError ? err.usage : undefined;
}

function toUsage(model: string, metadata: GenerateContentResponseUsageMetadata | undefined, startedAt: number): GeminiUsage {
  const prompt = metadata?.promptTokenCount ?? 0;
  const completion = (metadata?.candidatesTokenCount ?? 0) + (metadata?.thoughtsTokenCount ?? 0);
  return {
    model,
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: metadata?.totalTokenCount ?? prompt + completion,
    estimated_cost_usd: estimateCostUsd(model, prompt, completion),
    duration_ms: Math.round(performance.now() - startedAt),
  };
}

let client: GoogleGenAI | null = null;

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

export function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiError("gemini_not_configured", "GEMINI_API_KEY is not set in .env.local.", 503);
  }
  client ??= new GoogleGenAI({ apiKey });
  return client;
}

type GenerateJsonOptions<T> = {
  model: string;
  system: string;
  prompt: string;
  /** JSON Schema subset accepted by Gemini `responseJsonSchema`. */
  jsonSchema: Record<string, unknown>;
  schema: z.ZodType<T>;
  temperature: number;
};

/**
 * Structured-output call: Gemini is constrained to `jsonSchema`, then the result is re-validated with Zod.
 * Returns wall-clock latency and token usage alongside the data for the agent_runs ledger.
 */
export async function generateJson<T>({
  model,
  system,
  prompt,
  jsonSchema,
  schema,
  temperature,
}: GenerateJsonOptions<T>): Promise<GeminiResult<T>> {
  const startedAt = performance.now();
  let response: GenerateContentResponse;
  try {
    response = await getClient().models.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction: system,
        temperature,
        responseMimeType: "application/json",
        responseJsonSchema: jsonSchema,
      },
    });
  } catch (err) {
    throw toGeminiError(err, model);
  }

  const usage = toUsage(model, response.usageMetadata, startedAt);
  const badOutput = (message: string) => Object.assign(new GeminiError("gemini_bad_output", message), { usage });

  const text = response.text;
  if (!text) throw badOutput("Gemini returned an empty response.");

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw badOutput("Gemini returned malformed JSON.");
  }

  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw badOutput(`Gemini output failed validation: ${z.prettifyError(parsed.error)}`);
  }
  return { data: parsed.data, usage };
}

/** Free-tier keys get 402s or zero-limit free_tier quota errors for paid-only output such as images. */
const BILLING_PATTERN = /billing|paid tier|requires? (a )?paid|prepa(y|id)|free_tier[\s\S]*limit:\s*0/i;

export function toGeminiError(err: unknown, model: string): GeminiError {
  if (err instanceof GeminiError) return err;
  if (err instanceof ApiError) {
    if (err.status === 402 || ([400, 403, 429].includes(err.status) && BILLING_PATTERN.test(err.message))) {
      return new GeminiError(
        "gemini_billing_required",
        `This Gemini API key cannot use "${model}" without a paid (billing-enabled) tier.`,
        402,
      );
    }
    if (err.status === 429) {
      return new GeminiError("gemini_rate_limited", "Gemini rate limit or quota reached. Try again shortly.", 429);
    }
    if (
      err.status === 401 ||
      err.status === 403 ||
      (err.status === 400 && /API_KEY_INVALID|API key not valid/i.test(err.message))
    ) {
      return new GeminiError(
        "gemini_key_invalid",
        "Google rejected GEMINI_API_KEY. Replace it in .env.local and restart the dev server.",
        503,
      );
    }
    if (err.status === 404) {
      return new GeminiError("gemini_error", `Gemini model "${model}" was not found. Check GEMINI_*_MODEL.`);
    }
    return new GeminiError("gemini_error", `Gemini API error ${err.status}.`);
  }
  return new GeminiError("gemini_error", err instanceof Error ? err.message : "Unknown Gemini error.");
}
