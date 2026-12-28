import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StrattError } from "@/lib/api/errors";
import { agentLabel } from "@/lib/agents";
import { embedForPg, embedText, toPgVector } from "@/lib/gemini/embeddings";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { WORKSPACES, WORKSPACE_ORDER, type WorkspaceSlug } from "@/lib/workspaces";
import type { Database, Tables } from "@/types/database";
import { hasHardPii, stoopsAirGapFindings } from "./guards";
import { normalizeMemoryKey, type MemoryCategory, type MemorySearchResponse, type MemorySource } from "./shared";

type Admin = ReturnType<typeof createSupabaseAdminClient>;
type Db = SupabaseClient<Database>;
type Memory = Tables<"stratt_memories">;

const UNIQUE_VIOLATION = "23505";
const MEMORY_COLUMNS = "id, workspace_id, category, memory_key, content, is_pinned, is_active, source, created_at, updated_at";

export type MemoryRecord = Omit<Memory, "embedding" | "fts">;

/** Rejects text that may never be stored: hard PII anywhere, and the Stoops air-gap categories for that vault. */
export function assertStorable(text: string, workspaceId: WorkspaceSlug | null) {
  if (hasHardPii(text)) {
    throw new StrattError("pii_blocked", "That note contains an SSN or card-number pattern; STRATT HQ never stores those.", 422);
  }
  if (workspaceId === "stoops_spokane") {
    const findings = stoopsAirGapFindings(text);
    if (findings.length) {
      throw new StrattError(
        "air_gap_violation",
        `Stoops Insurance air-gap: policyholder PII and carrier quoting data cannot be stored (${findings.join(", ")}).`,
        422,
      );
    }
  }
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

export type UpsertMemoryInput = {
  content: string;
  category?: MemoryCategory;
  workspace_id?: WorkspaceSlug | null;
  memory_key?: string | null;
  is_pinned?: boolean;
  source: MemorySource;
};

/**
 * One active row per (scope, memory_key); without a key, identical content in the same scope is refreshed
 * instead of duplicated. The embedding is best-effort: a null vector still lands and is found by full-text.
 */
export async function upsertMemory(
  admin: Admin,
  input: UpsertMemoryInput,
): Promise<{ memory: MemoryRecord; created: boolean; embedded: boolean }> {
  const content = input.content.trim().replace(/\s+\n/g, "\n");
  const workspaceId = input.workspace_id ?? null;
  const memoryKey = normalizeMemoryKey(input.memory_key);
  assertStorable(content, workspaceId);

  const embedding = await embedForPg(`${memoryKey ?? ""} ${content}`, "document");
  const fields = {
    content,
    category: input.category ?? "directive",
    workspace_id: workspaceId,
    memory_key: memoryKey,
    is_pinned: input.is_pinned ?? true,
    source: input.source,
    ...(embedding ? { embedding } : {}),
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    let lookup = admin.from("stratt_memories").select("id").eq("is_active", true);
    lookup = workspaceId ? lookup.eq("workspace_id", workspaceId) : lookup.is("workspace_id", null);
    lookup = memoryKey ? lookup.eq("memory_key", memoryKey) : lookup.ilike("content", escapeLike(content));
    const { data: existing, error: lookupError } = await lookup.limit(1).maybeSingle();
    if (lookupError) throw new StrattError("memory_lookup_failed", lookupError.message, 500);

    if (existing) {
      const { data, error } = await admin.from("stratt_memories").update(fields).eq("id", existing.id).select(MEMORY_COLUMNS).single();
      if (error) throw new StrattError("memory_update_failed", error.message, 500);
      return { memory: data, created: false, embedded: Boolean(embedding) };
    }

    const { data, error } = await admin.from("stratt_memories").insert(fields).select(MEMORY_COLUMNS).single();
    if (!error) return { memory: data, created: true, embedded: Boolean(embedding) };
    if (error.code !== UNIQUE_VIOLATION) throw new StrattError("memory_insert_failed", error.message, 500);
  }
  throw new StrattError("memory_conflict", "Concurrent memory writes collided; retry.", 409);
}

/** Edits a memory from the drawer; content or scope changes re-embed. */
export async function patchMemory(
  admin: Admin,
  id: string,
  patch: { content?: string; category?: MemoryCategory; workspace_id?: WorkspaceSlug | null; is_pinned?: boolean; is_active?: boolean },
): Promise<MemoryRecord> {
  const { data: current, error: readError } = await admin.from("stratt_memories").select(MEMORY_COLUMNS).eq("id", id).maybeSingle();
  if (readError) throw new StrattError("memory_lookup_failed", readError.message, 500);
  if (!current) throw new StrattError("memory_not_found", "Memory not found.", 404);

  const content = patch.content?.trim() ?? current.content;
  const workspaceId = patch.workspace_id === undefined ? current.workspace_id : patch.workspace_id;
  const reembed = content !== current.content;
  if (reembed || workspaceId !== current.workspace_id) assertStorable(content, workspaceId);
  const embedding = reembed ? await embedForPg(`${current.memory_key ?? ""} ${content}`, "document") : undefined;

  const { data, error } = await admin
    .from("stratt_memories")
    .update({
      content,
      workspace_id: workspaceId,
      ...(patch.category ? { category: patch.category } : {}),
      ...(patch.is_pinned === undefined ? {} : { is_pinned: patch.is_pinned }),
      ...(patch.is_active === undefined ? {} : { is_active: patch.is_active }),
      ...(reembed ? { embedding: embedding ?? null } : {}),
    })
    .eq("id", id)
    .select(MEMORY_COLUMNS)
    .single();
  if (error) {
    if (error.code === UNIQUE_VIOLATION) {
      throw new StrattError("memory_key_taken", "Another active memory in that scope already uses this key.", 409);
    }
    throw new StrattError("memory_update_failed", error.message, 500);
  }
  return data;
}

/**
 * Hybrid recall through search_stratt_memory (RRF of cosine + full-text). Runs on the owner's session client:
 * the RPC is security invoker and gated by is_stratt_owner().
 */
export async function searchMemory(
  owner: Db,
  { query, workspace_id, limit = 8 }: { query: string; workspace_id?: WorkspaceSlug | null; limit?: number },
): Promise<MemorySearchResponse> {
  const { embedding } = await embedText(query, "query");
  const { data, error } = await owner.rpc("search_stratt_memory", {
    query_text: query,
    match_count: limit,
    ...(embedding ? { query_embedding: toPgVector(embedding) } : {}),
    ...(workspace_id ? { filter_workspace: workspace_id } : {}),
  });
  if (error) throw new StrattError("memory_search_failed", error.message, 500);
  return { hits: data ?? [], semantic: Boolean(embedding) };
}

export type ContinuityCounts = { agents: number; memories: number; recent_calls: number };

const callStamp = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Los_Angeles",
});

const asStrings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/**
 * "Executive Continuity & Roster" block for the Live system instruction: the named org chart, up to 25 pinned
 * standing memories, and the last 5 call digests. Failures degrade to an empty block rather than blocking a call.
 */
export async function loadContinuityBlock(admin: Admin): Promise<{ text: string; counts: ContinuityCounts }> {
  const [cards, memories, calls] = await Promise.all([
    admin.from("agent_cards").select("workspace_id, role, name, role_title, autonomy_mode, is_active").order("agent_key"),
    admin
      .from("stratt_memories")
      .select("workspace_id, category, memory_key, content")
      .eq("is_active", true)
      .eq("is_pinned", true)
      .order("updated_at", { ascending: false })
      .limit(25),
    admin
      .from("voice_call_logs")
      .select("started_at, duration_seconds, workspaces_touched, summary_bullets, decisions, follow_ups")
      .neq("summary_text", "")
      .order("started_at", { ascending: false })
      .limit(5),
  ]);

  const lines: string[] = ["EXECUTIVE CONTINUITY & ROSTER (loaded from STRATT HQ when this call started; treat as current truth)."];

  if (cards.data?.length) {
    lines.push("", "Agent roster. Address an agent by its human name when it has one, and say the role the first time:");
    for (const slug of WORKSPACE_ORDER) {
      for (const card of cards.data.filter((row) => row.workspace_id === slug)) {
        lines.push(
          `- ${WORKSPACES[slug].label} ${card.role}: ${agentLabel(card)} (autonomy ${card.autonomy_mode}${card.is_active ? "" : ", inactive"})`,
        );
      }
    }
  }

  if (memories.data?.length) {
    lines.push("", "Standing memory. These are Layne's pinned directives and decisions; honor them without being reminded:");
    for (const memory of memories.data) {
      const scope = memory.workspace_id ? WORKSPACES[memory.workspace_id].label : "All ventures";
      lines.push(`- [${scope} / ${memory.category}${memory.memory_key ? ` / ${memory.memory_key}` : ""}] ${memory.content}`);
    }
  } else {
    lines.push("", "Standing memory: none pinned yet.");
  }

  if (calls.data?.length) {
    lines.push("", "Recent Boardroom Calls, newest first (search_stratt_memory recalls older ones):");
    for (const call of calls.data) {
      const minutes = Math.max(1, Math.round(call.duration_seconds / 60));
      const vaults = call.workspaces_touched.length ? `; ${call.workspaces_touched.join(", ")}` : "";
      const bullets = asStrings(call.summary_bullets).slice(0, 4).join(" / ");
      const decisions = asStrings(call.decisions).slice(0, 3);
      const followUps = asStrings(call.follow_ups).slice(0, 3);
      lines.push(
        `- ${callStamp.format(new Date(call.started_at))} PT (${minutes} min${vaults}): ${bullets}${
          decisions.length ? ` | Decided: ${decisions.join("; ")}` : ""
        }${followUps.length ? ` | Follow-ups: ${followUps.join("; ")}` : ""}`,
      );
    }
  }

  return {
    text: lines.join("\n"),
    counts: { agents: cards.data?.length ?? 0, memories: memories.data?.length ?? 0, recent_calls: calls.data?.length ?? 0 },
  };
}
