import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StrattError } from "@/lib/api/errors";
import { runCritic } from "@/lib/stratt/critic";
import { WORKSPACES } from "@/lib/workspaces";
import type { Database, Enums, Json, Tables, TablesInsert } from "@/types/database";

type Admin = SupabaseClient<Database>;
type Workspace = Enums<"workspace_slug">;
type Deal = Tables<"pipeline_deals">;
type DealFields = Pick<TablesInsert<"pipeline_deals">, "stage" | "entity_name" | "value_cents" | "metadata">;

const UNIQUE_VIOLATION = "23505";

export async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => undefined);
}

export function asObject(value: Json | undefined): Record<string, Json | undefined> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/**
 * Marks an SLA check as passing now. The watchdog sweep re-breaches it once the threshold elapses again.
 * A missing check is a configuration error unless `optional` (then it returns null).
 */
export async function healHeartbeat(
  admin: Admin,
  workspaceId: Workspace,
  checkKey: string,
  { optional = false }: { optional?: boolean } = {},
) {
  const now = new Date().toISOString();
  const { data, error } = await admin
    .from("sla_heartbeats")
    .update({ status: "ok", last_pass_at: now, last_checked_at: now })
    .eq("workspace_id", workspaceId)
    .eq("check_key", checkKey)
    .select("check_key, status, last_pass_at")
    .maybeSingle();
  if (error) throw new StrattError("heartbeat_update_failed", error.message, 500);
  if (!data) {
    if (optional) return null;
    throw new StrattError("heartbeat_missing", `No SLA heartbeat "${checkKey}" for ${workspaceId}.`, 500);
  }
  return data;
}

/**
 * Idempotent upsert keyed by (workspace_id, track, external_ref). `build` receives the existing card (or
 * null) so callers can advance stages or merge metadata instead of overwriting.
 */
export async function upsertDeal(
  admin: Admin,
  key: { workspace_id: Workspace; track: string; external_ref: string },
  build: (existing: Deal | null) => DealFields,
): Promise<{ deal: Deal; created: boolean }> {
  const find = () =>
    admin
      .from("pipeline_deals")
      .select("*")
      .eq("workspace_id", key.workspace_id)
      .eq("track", key.track)
      .eq("external_ref", key.external_ref)
      .maybeSingle();

  for (let attempt = 0; attempt < 2; attempt++) {
    const { data: existing, error: findError } = await find();
    if (findError) throw new StrattError("deal_lookup_failed", findError.message, 500);
    const fields = { ...build(existing), last_activity_at: new Date().toISOString() };

    if (existing) {
      const { data, error } = await admin.from("pipeline_deals").update(fields).eq("id", existing.id).select().single();
      if (error) throw new StrattError("deal_update_failed", error.message, 500);
      return { deal: data, created: false };
    }

    const { data, error } = await admin.from("pipeline_deals").insert({ ...key, ...fields }).select().single();
    if (!error) return { deal: data, created: true };
    // A concurrent delivery of the same event won the insert; loop once to update its card instead.
    if (error.code !== UNIQUE_VIOLATION) throw new StrattError("deal_insert_failed", error.message, 500);
  }
  throw new StrattError("deal_upsert_conflict", "Concurrent webhook deliveries collided; retry.", 409);
}

export async function activeSupervisorId(admin: Admin, workspaceId: Workspace) {
  const { data } = await admin
    .from("agent_cards")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("role", "supervisor")
    .eq("is_active", true)
    .maybeSingle();
  return data?.id ?? null;
}

/**
 * Queues a Mission Board task once per `event_key` (stored in draft_payload), so webhook retries do not
 * duplicate work. Returns the existing task on replay.
 */
export async function queueTaskOnce(
  admin: Admin,
  task: {
    workspace_id: Workspace;
    skill_name: string;
    title: string;
    event_key: string;
    draft_payload: Record<string, Json>;
    status: "researching" | "qc_review";
    critic_notes: string;
    deal_id?: string;
  },
): Promise<{ id: string; created: boolean; status: Enums<"task_status"> }> {
  const { data: existing } = await admin
    .from("task_queue")
    .select("id, status")
    .eq("workspace_id", task.workspace_id)
    .eq("draft_payload->>event_key", task.event_key)
    .limit(1)
    .maybeSingle();
  if (existing) return { id: existing.id, created: false, status: existing.status };

  const { data, error } = await admin
    .from("task_queue")
    .insert({
      workspace_id: task.workspace_id,
      supervisor_id: await activeSupervisorId(admin, task.workspace_id),
      skill_name: task.skill_name,
      title: task.title.length > 140 ? `${task.title.slice(0, 137)}...` : task.title,
      draft_payload: { event_key: task.event_key, ...task.draft_payload },
      status: task.status,
      critic_notes: task.critic_notes,
      deal_id: task.deal_id ?? null,
    })
    .select("id, status")
    .single();
  if (error) throw new StrattError("task_insert_failed", error.message, 500);
  return { id: data.id, created: true, status: data.status };
}

export function trackStages(workspaceId: Workspace, track: string): readonly string[] {
  return WORKSPACES[workspaceId].tracks.find((candidate) => candidate.key === track)?.stages ?? [];
}

/**
 * Runs the QC Critic after the webhook response is sent. Best-effort: if Gemini is down the task simply
 * stays in qc_review, where "Re-run QC Critic" on the Mission Board picks it up.
 */
export function criticAfterResponse(admin: Admin, taskId: string) {
  after(async () => {
    try {
      await runCritic(admin, taskId, { onFail: "failed" });
    } catch (err) {
      console.warn(`[webhooks] critic deferred for task ${taskId}: ${err instanceof Error ? err.message : err}`);
    }
  });
}

/** Advances to `target` only if it is further along the track than the current stage. */
export function furthestStage(stages: readonly string[], current: string | undefined, target: string) {
  if (!current) return target;
  const from = stages.indexOf(current);
  const to = stages.indexOf(target);
  return from > to ? current : target;
}
