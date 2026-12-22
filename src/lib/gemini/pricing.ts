/**
 * Estimated USD per 1M tokens, used for the agent_runs ledger. Not billing-grade: verify against
 * https://ai.google.dev/gemini-api/docs/pricing and edit this map when Google changes rates.
 * Thinking tokens are billed as output, so they count toward `output`.
 */
export const GEMINI_RATES_PER_M: Record<string, { input: number; output: number }> = {
  "gemini-3.5-flash-lite": { input: 0.1, output: 0.4 },
  "gemini-3.5-flash": { input: 0.3, output: 2.5 },
  // Live audio tokens are priced well above text.
  "gemini-3.8-live": { input: 3, output: 12 },
};

/** Unknown models are costed at the mid-tier rate rather than zero so spend is never understated. */
const FALLBACK_RATE = GEMINI_RATES_PER_M["gemini-3.5-flash"];

export function rateFor(model: string) {
  return GEMINI_RATES_PER_M[model.replace(/^models\//, "")] ?? FALLBACK_RATE;
}

export function estimateCostUsd(model: string, promptTokens: number, completionTokens: number): number {
  const rate = rateFor(model);
  const usd = (promptTokens * rate.input + completionTokens * rate.output) / 1_000_000;
  return Math.round(usd * 1e6) / 1e6;
}
