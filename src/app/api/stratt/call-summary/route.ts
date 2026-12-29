import { NextResponse, after } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/requireOwner";
import { StrattError, apiError, errorResponse } from "@/lib/api/errors";
import { ORCHESTRATOR_MODEL, generateJson, isGeminiConfigured, usageOf, type GeminiUsage } from "@/lib/gemini/client";
import { embedForPg } from "@/lib/gemini/embeddings";
import { scrubPii } from "@/lib/memory/guards";
import { upsertMemory } from "@/lib/memory/server";
import {
  MEMORY_CATEGORIES,
  TRANSCRIPT_EXCERPT_CAP,
  callSummaryRequestSchema,
  type CallSummaryRequest,
  type CallSummaryResponse,
} from "@/lib/memory/shared";
import { docSyncConfigured, runDocSync } from "@/lib/stratt/doc-sync";
import { recordAgentRun } from "@/lib/stratt/ledger";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { WORKSPACES, WORKSPACE_ORDER } from "@/lib/workspaces";
import { Constants } from "@/types/database";

export const maxDuration = 60;

const WORKSPACE_IDS = Constants.public.Enums.workspace_slug;
/** Model input budget; the stored excerpt is capped separately at 24,000 chars. */
const MODEL_TRANSCRIPT_CHARS = 60_000;
const MAX_EXTRACTED_MEMORIES = 6;

const digestSchema = z.object({
  summary_bullets: z.array(z.string().trim().min(1).max(300)).min(1).max(5),
  decisions: z.array(z.string().trim().min(1).max(300)).max(8).default([]),
  follow_ups: z.array(z.string().trim().min(1).max(300)).max(8).default([]),
  workspaces_touched: z.array(z.enum(WORKSPACE_IDS)).max(5).default([]),
  extracted_standing_memories: z
    .array(
      z.object({
        content: z.string().trim().min(3).max(600),
        category: z.enum(MEMORY_CATEGORIES),
        workspace_id: z.enum([...WORKSPACE_IDS, "global"]).transform((value) => (value === "global" ? null : value)),
        memory_key: z.string().trim().max(80).transform((value) => value || null),
      }),
    )
    .max(MAX_EXTRACTED_MEMORIES)
    .default([]),
});

const DIGEST_JSON_SCHEMA = {
  type: "object",
  properties: {
    summary_bullets: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 5 },
    decisions: { type: "array", items: { type: "string" } },
    follow_ups: { type: "array", items: { type: "string" } },
    workspaces_touched: { type: "array", items: { type: "string", enum: [...WORKSPACE_IDS] } },
    extracted_standing_memories: {
      type: "array",
      maxItems: MAX_EXTRACTED_MEMORIES,
      items: {
        type: "object",
        properties: {
          content: { type: "string" },
          category: { type: "string", enum: [...MEMORY_CATEGORIES] },
          workspace_id: { type: "string", enum: [...WORKSPACE_IDS, "global"] },
          memory_key: { type: "string" },
        },
        required: ["content", "category", "workspace_id", "memory_key"],
      },
    },
  },
  required: ["summary_bullets", "decisions", "follow_ups", "workspaces_touched", "extracted_standing_memories"],
};

const SYSTEM = `You are the STRATT HQ call archivist. You turn one Boardroom Call transcript between Layne (CEO) and Stratt (his AI chief of staff) into a durable digest.
Vault ids: ${WORKSPACE_ORDER.map((slug) => `${slug} = ${WORKSPACES[slug].label}`).join("; ")}.
Rules:
- summary_bullets: 3-5 short factual bullets (at most 2 for a very short call). What was discussed and done, including tool actions that succeeded.
- decisions: only explicit decisions Layne made. follow_ups: concrete next actions with owner if stated.
- workspaces_touched: vault ids that were actually discussed or acted on.
- extracted_standing_memories: ONLY durable standing instructions Layne wants honored in future calls (preferences, rules, pricing truths, naming of agents, recurring directives). Never one-off tasks, never transient status. Reuse an existing memory_key from the list when the new memory updates it; skip anything already stored verbatim. memory_key is a short snake_case slug ("" if none fits). workspace_id "global" = applies to every venture.
- Stoops Insurance (stoops_spokane) is air-gapped: never extract or repeat policyholder PII, carrier names tied to quotes, premiums, or policy numbers.
- Never invent facts that are not in the transcript.`;

const isMeaningful = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean).length >= 2;

/** Keeps the opening and the close of long calls; the middle is elided. */
function excerpt(text: string, cap: number) {
  if (text.length <= cap) return text;
  const marker = "\n[... middle of call elided ...]\n";
  const head = Math.floor((cap - marker.length) / 2);
  return `${text.slice(0, head)}${marker}${text.slice(text.length - (cap - marker.length - head))}`;
}

function transcriptOf(turns: CallSummaryRequest["transcript_turns"]) {
  return turns
    .map((turn) => ({ ...turn, text: scrubPii(turn.text.trim()) }))
    .filter((turn) => turn.text)
    .map((turn) => `${turn.speaker === "layne" ? "Layne" : "Stratt"}: ${turn.text}`)
    .join("\n");
}

/**
 * POST /api/stratt/call-summary -> digests a Boardroom Call into voice_call_logs (upserted on session_key, so
 * pagehide checkpoints and the final End Call post converge) and auto-saves extracted standing memories.
 */
export async function POST(request: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  const parsed = callSummaryRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", z.prettifyError(parsed.error));
  const body = parsed.data;

  if (body.transcript_turns.filter((turn) => isMeaningful(turn.text)).length < 2) {
    return NextResponse.json({ saved: false, skipped: "too_short" } satisfies CallSummaryResponse);
  }

  const admin = createSupabaseAdminClient();
  try {
    const transcript = transcriptOf(body.transcript_turns);
    const toolActions = (body.tool_actions ?? []).map((action) => ({
      ...action,
      summary: action.summary ? scrubPii(action.summary) : undefined,
    }));

    let digest: z.infer<typeof digestSchema> | null = null;
    let usage: GeminiUsage | undefined;
    if (isGeminiConfigured()) {
      const { data: existing } = await admin
        .from("stratt_memories")
        .select("workspace_id, memory_key, content")
        .eq("is_active", true)
        .order("updated_at", { ascending: false })
        .limit(40);
      const prompt = [
        `Call started ${body.started_at}, ${Math.round(body.duration_seconds / 60)} min.`,
        toolActions.length
          ? `Tool actions:\n${toolActions.map((action) => `- ${action.name} (${action.status})${action.summary ? `: ${action.summary}` : ""}`).join("\n")}`
          : "Tool actions: none.",
        `Existing standing memories (key | scope | content):\n${
          (existing ?? []).map((row) => `- ${row.memory_key ?? "-"} | ${row.workspace_id ?? "global"} | ${row.content.slice(0, 160)}`).join("\n") ||
          "- none"
        }`,
        `TRANSCRIPT:\n${excerpt(transcript, MODEL_TRANSCRIPT_CHARS)}`,
      ].join("\n\n");
      try {
        const result = await generateJson({
          model: ORCHESTRATOR_MODEL,
          system: SYSTEM,
          prompt,
          jsonSchema: DIGEST_JSON_SCHEMA,
          schema: digestSchema,
          temperature: 0.2,
        });
        digest = result.data;
        usage = result.usage;
      } catch (err) {
        usage = usageOf(err);
        console.error("[call-summary] digest failed", err instanceof Error ? err.message : err);
      }
    }

    const bullets = digest?.summary_bullets.map(scrubPii) ?? [];
    const decisions = digest?.decisions.map(scrubPii) ?? [];
    const followUps = digest?.follow_ups.map(scrubPii) ?? [];
    const summaryText = [
      ...bullets,
      ...(decisions.length ? [`Decisions: ${decisions.join("; ")}`] : []),
      ...(followUps.length ? [`Follow-ups: ${followUps.join("; ")}`] : []),
    ].join("\n");
    const embedding = summaryText ? await embedForPg(summaryText, "document") : null;
    const startedAt = new Date(body.started_at);

    const { data: log, error } = await admin
      .from("voice_call_logs")
      .upsert(
        {
          session_key: body.session_key,
          voice_name: body.voice_name ?? null,
          started_at: startedAt.toISOString(),
          ended_at: new Date(startedAt.getTime() + body.duration_seconds * 1000).toISOString(),
          duration_seconds: body.duration_seconds,
          workspaces_touched: digest?.workspaces_touched ?? [],
          tool_actions: toolActions,
          summary_bullets: bullets,
          decisions,
          follow_ups: followUps,
          summary_text: summaryText,
          transcript_excerpt: excerpt(transcript, TRANSCRIPT_EXCERPT_CAP),
          ...(embedding ? { embedding } : {}),
        },
        { onConflict: "session_key" },
      )
      .select("id")
      .single();
    if (error) throw new StrattError("call_log_failed", error.message, 500);

    let memoriesSaved = 0;
    for (const memory of digest?.extracted_standing_memories ?? []) {
      try {
        await upsertMemory(admin, { ...memory, is_pinned: true, source: "call_digest" });
        memoriesSaved++;
      } catch (err) {
        console.warn("[call-summary] memory skipped", err instanceof StrattError ? err.code : err);
      }
    }

    // Best-effort: the Google Doc picks up this call after the response is sent; a Make.com outage never fails the digest.
    if (docSyncConfigured()) {
      after(async () => {
        try {
          await runDocSync(createSupabaseAdminClient(), { trigger: "post_call", force: true });
        } catch (err) {
          console.warn("[call-summary] post-call doc sync failed", err instanceof StrattError ? err.code : err instanceof Error ? err.message : err);
        }
      });
    }

    const ledgerVault = digest?.workspaces_touched[0];
    if (usage && ledgerVault) {
      await recordAgentRun(admin, {
        workspace_id: ledgerVault,
        run_type: "call_digest",
        usage,
        passed: digest ? true : false,
        summary: bullets[0] ?? "Call digest failed; transcript saved.",
      });
    }

    return NextResponse.json({
      saved: true,
      call_log_id: log.id,
      digest: Boolean(digest),
      summary_bullets: bullets,
      memories_saved: memoriesSaved,
    } satisfies CallSummaryResponse);
  } catch (err) {
    return errorResponse(err);
  }
}
