import "server-only";
import type { GenerateContentResponse } from "@google/genai";
import { GeminiError, getClient, toGeminiError, type GeminiUsage } from "./client";
import { estimateImageCostUsd } from "./pricing";

/** Preference order when GEMINI_IMAGE_MODEL is unset; retired imagen-4.0-* and gemini-2.5-flash-image are excluded. */
const IMAGE_MODEL_PREFERENCE = [
  "gemini-nano-banana-3",
  "gemini-nano-banana-2.1",
  "gemini-3.1-flash-image",
  "gemini-3.1-flash-lite-image",
];

export const IMAGE_SIZE = process.env.GEMINI_IMAGE_SIZE === "1K" ? "1K" : "2K";

let resolvedModel: Promise<string> | null = null;

/** GEMINI_IMAGE_MODEL, else the most preferred image model this key can call with generateContent. */
export function resolveImageModel(): Promise<string> {
  const override = process.env.GEMINI_IMAGE_MODEL;
  if (override) return Promise.resolve(override);

  resolvedModel ??= (async () => {
    const available = new Set<string>();
    const pager = await getClient().models.list({ config: { pageSize: 200 } });
    for await (const model of pager) {
      if (model.name && model.supportedActions?.includes("generateContent")) {
        available.add(model.name.replace(/^models\//, ""));
      }
    }
    const match = IMAGE_MODEL_PREFERENCE.find((name) => available.has(name));
    if (!match) throw new GeminiError("gemini_billing_required", "No supported Gemini image model is enabled for this API key.", 402);
    return match;
  })().catch((err) => {
    resolvedModel = null;
    throw err;
  });
  return resolvedModel;
}

export type GeneratedImage = { bytes: Buffer; mimeType: string; usage: GeminiUsage };

function imageUsage(model: string, response: GenerateContentResponse, startedAt: number): GeminiUsage {
  const meta = response.usageMetadata;
  const prompt = meta?.promptTokenCount ?? 0;
  const candidates = meta?.candidatesTokenCount ?? 0;
  const thoughts = meta?.thoughtsTokenCount ?? 0;
  const imageTokens = (meta?.candidatesTokensDetails ?? [])
    .filter((detail) => detail.modality === "IMAGE")
    .reduce((sum, detail) => sum + (detail.tokenCount ?? 0), 0);
  return {
    model,
    prompt_tokens: prompt,
    completion_tokens: candidates + thoughts,
    total_tokens: meta?.totalTokenCount ?? prompt + candidates + thoughts,
    estimated_cost_usd: estimateImageCostUsd(model, {
      promptTokens: prompt,
      imageTokens,
      textTokens: candidates - imageTokens + thoughts,
    }),
    duration_ms: Math.round(performance.now() - startedAt),
  };
}

/** One image per call (generateContent with responseModalities IMAGE). */
export async function generateImage({ prompt, aspectRatio }: { prompt: string; aspectRatio: string }): Promise<GeneratedImage> {
  const model = await resolveImageModel();
  const startedAt = performance.now();
  let response: GenerateContentResponse;
  try {
    response = await getClient().models.generateContent({
      model,
      contents: prompt,
      config: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio, imageSize: IMAGE_SIZE } },
    });
  } catch (err) {
    throw toGeminiError(err, model);
  }

  const usage = imageUsage(model, response, startedAt);
  const part = response.candidates?.[0]?.content?.parts?.find((candidate) => candidate.inlineData?.data);
  if (!part?.inlineData?.data) {
    const reason = response.candidates?.[0]?.finishReason ?? response.promptFeedback?.blockReason ?? "no image returned";
    throw Object.assign(new GeminiError("gemini_bad_output", `Gemini returned no image (${reason}).`), { usage });
  }
  return {
    bytes: Buffer.from(part.inlineData.data, "base64"),
    mimeType: part.inlineData.mimeType ?? "image/png",
    usage,
  };
}
