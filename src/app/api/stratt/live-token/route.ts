import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { StrattError, apiError, errorResponse } from "@/lib/api/errors";
import { GeminiError, isGeminiConfigured } from "@/lib/gemini/client";
import { mintLiveToken } from "@/lib/gemini/live";
import { loadContinuityBlock } from "@/lib/memory/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { DEFAULT_LIVE_VOICE, liveTokenRequestSchema, type LiveTokenResponse } from "@/lib/live/shared";

const NO_STORE = { "Cache-Control": "no-store" };

function noStore(response: NextResponse) {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/**
 * POST /api/stratt/live-token { voice?, resume_handle? } -> a single-use Gemini Live ephemeral token for the
 * signed-in owner, with the Executive Continuity & Roster block (named agents, pinned memories, recent call
 * digests) locked into the system instruction. GEMINI_API_KEY never leaves the server; upstream error bodies
 * are never forwarded.
 */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return noStore(auth.response);

  const raw = await request.text();
  let body: unknown = {};
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return noStore(apiError(400, "invalid_request", "Body must be JSON."));
  }
  const parsed = liveTokenRequestSchema.safeParse(body);
  if (!parsed.success) return noStore(apiError(400, "invalid_request", z.prettifyError(parsed.error)));

  if (!isGeminiConfigured()) {
    return noStore(apiError(503, "gemini_not_configured", "GEMINI_API_KEY is not set in .env.local."));
  }

  try {
    const continuity = await loadContinuityBlock(createSupabaseAdminClient()).catch((err: unknown) => {
      console.error("[live-token] continuity block failed", err instanceof Error ? err.message : err);
      return { text: "", counts: { agents: 0, memories: 0, recent_calls: 0 } };
    });
    const minted = await mintLiveToken({
      voice: parsed.data.voice ?? process.env.GEMINI_LIVE_VOICE ?? DEFAULT_LIVE_VOICE,
      resumeHandle: parsed.data.resume_handle,
      continuity: continuity.text,
    });
    return NextResponse.json({ ...minted, continuity: continuity.counts } satisfies LiveTokenResponse, { headers: NO_STORE });
  } catch (err) {
    console.error("[live-token]", err instanceof Error ? `${err.name}: ${err.message}` : err);
    if (err instanceof GeminiError && err.code !== "gemini_error") {
      return noStore(apiError(err.status, err.code, err.message));
    }
    if (err instanceof StrattError) return noStore(errorResponse(err));
    return noStore(apiError(502, "gemini_error", "Could not mint a Gemini Live session token."));
  }
}
