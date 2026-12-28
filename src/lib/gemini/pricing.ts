/**
 * Estimated USD per 1M tokens (Google AI Studio Standard tier), used for the agent_runs ledger.
 * Not billing-grade: verify against https://ai.google.dev/gemini-api/docs/pricing and edit when rates change.
 * Thinking tokens are billed as output, so they count toward `output`.
 */
export const GEMINI_RATES_PER_M: Record<string, { input: number; output: number }> = {
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "gemini-3.5-flash": { input: 0.3, output: 2.5 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  // Live audio tokens are priced well above text.
  "gemini-3.8-live": { input: 3, output: 12 },
};

/**
 * Image-output models. A 1K image is ~1,120 image tokens (~$0.0336 at $30/1M); 2K is ~1,680 (~$0.05).
 * Text prompt tokens bill at `input`, thinking tokens at `text_output`.
 */
export const GEMINI_IMAGE_RATES_PER_M: Record<string, { input: number; text_output: number; image_output: number }> = {
  "gemini-nano-banana-3": { input: 0.3, text_output: 2.5, image_output: 30 },
  "gemini-nano-banana-2.1": { input: 0.3, text_output: 2.5, image_output: 30 },
  "gemini-3.1-flash-image": { input: 0.3, text_output: 2.5, image_output: 30 },
  "gemini-3.1-flash-lite-image": { input: 0.1, text_output: 0.4, image_output: 30 },
};

/** Embedding models bill input tokens only. */
export const GEMINI_EMBEDDING_RATES_PER_M: Record<string, { input: number }> = {
  "gemini-embedding-001": { input: 0.15 },
  "gemini-embedding-2": { input: 0.2 },
};

/** Unknown models are costed at the mid-tier rate rather than zero so spend is never understated. */
const FALLBACK_RATE = GEMINI_RATES_PER_M["gemini-3.5-flash"];
const FALLBACK_IMAGE_RATE = GEMINI_IMAGE_RATES_PER_M["gemini-nano-banana-3"];

const bare = (model: string) => model.replace(/^models\//, "");
const round6 = (usd: number) => Math.round(usd * 1e6) / 1e6;

export function rateFor(model: string) {
  return GEMINI_RATES_PER_M[bare(model)] ?? FALLBACK_RATE;
}

export function estimateCostUsd(model: string, promptTokens: number, completionTokens: number): number {
  const rate = rateFor(model);
  return round6((promptTokens * rate.input + completionTokens * rate.output) / 1_000_000);
}

export function estimateEmbeddingCostUsd(model: string, inputTokens: number): number {
  const rate = GEMINI_EMBEDDING_RATES_PER_M[bare(model)] ?? GEMINI_EMBEDDING_RATES_PER_M["gemini-embedding-2"];
  return round6((inputTokens * rate.input) / 1_000_000);
}

export function estimateImageCostUsd(
  model: string,
  { promptTokens, imageTokens, textTokens }: { promptTokens: number; imageTokens: number; textTokens: number },
): number {
  const rate = GEMINI_IMAGE_RATES_PER_M[bare(model)] ?? FALLBACK_IMAGE_RATE;
  return round6((promptTokens * rate.input + textTokens * rate.text_output + imageTokens * rate.image_output) / 1_000_000);
}
