import "server-only";
import { getClient, isGeminiConfigured } from "./client";
import { estimateEmbeddingCostUsd } from "./pricing";
import { EMBEDDING_DIMENSIONS, l2Normalize, toPgVector } from "./vector";

export { EMBEDDING_DIMENSIONS, toPgVector };

/** Preference order; `text-embedding-004` is retired on this API surface but kept as a last resort. */
const EMBEDDING_PREFERENCE = ["gemini-embedding-001", "gemini-embedding-2", "text-embedding-004"];
const DEFAULT_TIMEOUT_MS = 8000;
/** gemini-embedding-001 accepts 2,048 input tokens; ~4 chars per token keeps long digests inside it. */
const MAX_INPUT_CHARS = 7500;

export type EmbeddingKind = "document" | "query";

export type EmbeddingResult = {
  /** Unit-length 768-dim vector, or null when Gemini is unavailable, slow, or errors. */
  embedding: number[] | null;
  model: string | null;
  input_tokens: number;
  estimated_cost_usd: number;
};

let resolved: Promise<string> | null = null;

/** GEMINI_EMBEDDING_MODEL wins; otherwise the first preferred model this key can call embedContent on. */
export function resolveEmbeddingModel(): Promise<string> {
  const override = process.env.GEMINI_EMBEDDING_MODEL?.trim();
  if (override) return Promise.resolve(override.replace(/^models\//, ""));
  resolved ??= (async () => {
    try {
      const available = new Set<string>();
      const pager = await getClient().models.list({ config: { pageSize: 200 } });
      for await (const model of pager) {
        if (model.name && model.supportedActions?.includes("embedContent")) available.add(model.name.replace(/^models\//, ""));
      }
      return EMBEDDING_PREFERENCE.find((name) => available.has(name)) ?? EMBEDDING_PREFERENCE[0];
    } catch {
      resolved = null;
      return EMBEDDING_PREFERENCE[0];
    }
  })();
  return resolved;
}

const EMPTY: EmbeddingResult = { embedding: null, model: null, input_tokens: 0, estimated_cost_usd: 0 };

/**
 * Embeds text for storage ("document") or search ("query"). Never throws: recall falls back to full-text
 * search when this returns a null embedding.
 */
export async function embedText(
  text: string,
  kind: EmbeddingKind,
  { timeoutMs = DEFAULT_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<EmbeddingResult> {
  const input = text.trim().slice(0, MAX_INPUT_CHARS);
  if (!input || !isGeminiConfigured()) return EMPTY;

  let model: string | null = null;
  try {
    model = await resolveEmbeddingModel();
    // gemini-embedding-2 rejects taskType; gemini-embedding-001 uses it to specialise the vector space.
    const taskType = model === "gemini-embedding-2" ? undefined : kind === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT";
    const response = await getClient().models.embedContent({
      model,
      contents: input,
      config: {
        outputDimensionality: EMBEDDING_DIMENSIONS,
        ...(taskType ? { taskType } : {}),
        abortSignal: AbortSignal.timeout(timeoutMs),
      },
    });
    const values = response.embeddings?.[0]?.values;
    if (!values || values.length !== EMBEDDING_DIMENSIONS) return { ...EMPTY, model };
    const tokens =
      (response as { usageMetadata?: { promptTokenCount?: number } }).usageMetadata?.promptTokenCount ??
      Math.ceil(input.length / 4);
    return {
      embedding: l2Normalize(values),
      model,
      input_tokens: tokens,
      estimated_cost_usd: estimateEmbeddingCostUsd(model, tokens),
    };
  } catch (err) {
    console.warn(`[embeddings] ${model ?? "unresolved"} failed: ${err instanceof Error ? err.name : "error"}`);
    return { ...EMPTY, model };
  }
}

/** Embedding as the pgvector literal PostgREST expects, or null. */
export async function embedForPg(text: string, kind: EmbeddingKind): Promise<string | null> {
  const { embedding } = await embedText(text, kind);
  return embedding ? toPgVector(embedding) : null;
}
