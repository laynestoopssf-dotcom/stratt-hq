import { z } from "zod";
import { Constants, type Database } from "@/types/database";

export const MEMORY_CATEGORIES = ["directive", "preference", "decision", "roster", "context"] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export const MEMORY_SOURCES = ["voice_call", "manual_ui", "call_digest"] as const;
export type MemorySource = (typeof MEMORY_SOURCES)[number];

/** voice_call_logs.transcript_excerpt check constraint. */
export const TRANSCRIPT_EXCERPT_CAP = 24_000;

export type MemorySearchHit = Database["public"]["Functions"]["search_stratt_memory"]["Returns"][number];
export type MemorySearchResponse = { hits: MemorySearchHit[]; semantic: boolean };

const workspaceId = z.enum(Constants.public.Enums.workspace_slug);

/** "Beta Price!" -> "beta_price". Null when nothing usable is left. */
export function normalizeMemoryKey(raw: string | null | undefined): string | null {
  const key = (raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/^[^a-z0-9]+|_+$/g, "")
    .slice(0, 80);
  return key || null;
}

export const memoryWriteSchema = z.object({
  content: z.string().trim().min(3).max(2000),
  category: z.enum(MEMORY_CATEGORIES).default("directive"),
  workspace_id: workspaceId.nullable().default(null),
  memory_key: z.string().trim().max(80).nullable().optional(),
  is_pinned: z.boolean().default(true),
});
export type MemoryWrite = z.input<typeof memoryWriteSchema>;

export const memoryPatchSchema = z.object({
  id: z.uuid(),
  content: z.string().trim().min(3).max(2000).optional(),
  category: z.enum(MEMORY_CATEGORIES).optional(),
  workspace_id: workspaceId.nullable().optional(),
  is_pinned: z.boolean().optional(),
  is_active: z.boolean().optional(),
});
export type MemoryPatch = z.input<typeof memoryPatchSchema>;

export const toolActionSchema = z.object({
  name: z.string().max(60),
  status: z.enum(["running", "done", "error", "cancelled"]),
  summary: z.string().max(300).optional(),
});
export type ToolAction = z.infer<typeof toolActionSchema>;

export const callSummaryRequestSchema = z.object({
  session_key: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/),
  voice_name: z.string().max(40).optional(),
  started_at: z.iso.datetime({ offset: true }),
  duration_seconds: z.number().int().min(0).max(86_400),
  transcript_turns: z
    .array(z.object({ speaker: z.enum(["layne", "stratt"]), text: z.string().max(6000) }))
    .max(800),
  tool_actions: z.array(toolActionSchema).max(150).optional(),
});
export type CallSummaryRequest = z.infer<typeof callSummaryRequestSchema>;

export type CallSummaryResponse =
  | { saved: false; skipped: "too_short" }
  | {
      saved: true;
      call_log_id: string;
      digest: boolean;
      summary_bullets: string[];
      memories_saved: number;
    };
