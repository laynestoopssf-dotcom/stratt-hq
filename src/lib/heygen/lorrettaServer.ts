import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StrattError } from "@/lib/api/errors";
import type { Database, Json, Tables } from "@/types/database";
import {
  driveLink,
  lorrettaMetadata,
  trelloLink,
  type LorrettaConfig,
  type LorrettaHandoffResult,
  type LorrettaLinks,
  type LorrettaPacket,
} from "./lorretta";
import { REEL_SKILL_ID, REEL_WORKSPACE, SERIES_FORMATS, handoffVideo, parseReelDraft, renderMetadata, type ReelDraft } from "./reel";

type Admin = SupabaseClient<Database>;
type Task = Tables<"task_queue">;

const SENDABLE_STATUSES = new Set(["awaiting_layne", "approved"]);
const MAKE_TIMEOUT_MS = 60_000;
/** A "sending" mark older than this is treated as abandoned (the request died mid-flight). */
const IN_FLIGHT_MS = 2 * 60_000;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function makeEnv() {
  const raw = process.env.MAKE_LORRETTA_WEBHOOK_URL?.trim();
  const secret = process.env.STRATT_WEBHOOK_SECRET?.trim() || null;
  if (!raw) return { url: null, invalid: false, secret };
  try {
    const url = new URL(raw);
    // Plain http is allowed only for a local mock scenario.
    const ok = url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname));
    return ok ? { url, invalid: false, secret } : { url: null, invalid: true, secret };
  } catch {
    return { url: null, invalid: true, secret };
  }
}

export function lorrettaConfig(): LorrettaConfig {
  const env = makeEnv();
  return {
    make_configured: Boolean(env.url),
    webhook_host: env.url?.host ?? null,
    webhook_invalid: env.invalid,
    secret_configured: Boolean(env.secret),
  };
}

const slugify = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");

const pacificDate = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(date);

/** HeyGen file links are CloudFront-signed with an epoch `Expires` query param. */
function expiresAt(url: string) {
  try {
    const seconds = Number(new URL(url).searchParams.get("Expires"));
    return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;
  } catch {
    return null;
  }
}

export function reelTitle(draft: ReelDraft) {
  return `${SERIES_FORMATS[draft.series_format].label}: ${draft.on_screen_caption_hook.trim()}`;
}

function buildPacket(task: Task, draft: ReelDraft, preferClean: boolean, now: Date): LorrettaPacket {
  const render = renderMetadata(task.draft_payload);
  const video = handoffVideo(render, preferClean);
  if (!video) throw new StrattError("video_not_ready", "This reel has no rendered HeyGen video yet. Render it first.", 409);
  const title = reelTitle(draft);
  return {
    packet_version: 1,
    task_id: task.id,
    brand: "Stoops Insurance",
    title,
    filename_slug: `${pacificDate(now)}-${slugify(title)}${video.cut === "clean" ? "-clean" : ""}.mp4`,
    series_format: draft.series_format,
    target_duration_seconds: draft.target_duration_seconds,
    video_url_to_archive: video.url,
    captioned_only: video.cut === "captioned",
    captioned_video_url: render.captionedVideoUrl,
    clean_video_url: render.videoUrl,
    subtitle_url: render.subtitleUrl,
    video_url_expires_at: expiresAt(video.url),
    on_screen_caption_hook: draft.on_screen_caption_hook.trim(),
    lorretta_social_caption: draft.lorretta_social_caption.trim(),
    spoken_script: draft.spoken_script.trim(),
    dispatched_at: now.toISOString(),
  };
}

/** Every pre-send gate, with no writes. The voice tool reads the result back before Layne confirms. */
export async function prepareLorrettaHandoff(admin: Admin, { taskId, preferClean = false }: { taskId: string; preferClean?: boolean }) {
  const { data: task, error } = await admin.from("task_queue").select("*").eq("id", taskId).maybeSingle();
  if (error) throw new StrattError("task_lookup_failed", error.message, 500);
  if (!task) throw new StrattError("task_not_found", "Mission not found.", 404);
  if (task.workspace_id !== REEL_WORKSPACE || task.skill_name !== REEL_SKILL_ID) {
    throw new StrattError("not_a_reel", "Only Stoops Insurance Bearded Agent reel missions go to Lorretta.", 422);
  }
  if (!task.critic_passed) throw new StrattError("critic_required", "The QC Critic must pass this reel before it goes to Lorretta.", 409);
  if (!SENDABLE_STATUSES.has(task.status)) {
    throw new StrattError("task_not_ready", `A ${task.status} mission cannot go to Lorretta.`, 409);
  }
  const draft = parseReelDraft(task.draft_payload);
  if (!draft) throw new StrattError("invalid_reel_draft", "The draft is missing reel fields.", 422);

  const packet = buildPacket(task, draft, preferClean, new Date());
  return { task, draft, packet, handoff: lorrettaMetadata(task.draft_payload), config: lorrettaConfig() };
}

async function mergeMetadata(admin: Admin, taskId: string, patch: Record<string, Json | null>, approve = false) {
  const { data, error } = await admin.rpc("merge_reel_metadata", { p_task_id: taskId, p_patch: patch, p_approve: approve });
  if (error) throw new StrattError("task_update_failed", error.message, 500);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new StrattError("task_not_found", "Mission not found.", 404);
  return row as Task;
}

/** Keeps only https Drive / Trello links; anything else is reported back instead of stored. */
function acceptLinks(raw: Record<string, unknown>) {
  const ignored: string[] = [];
  const pick = (key: string, validate: (value: unknown) => string | null) => {
    if (raw[key] === undefined || raw[key] === null || raw[key] === "") return null;
    const link = validate(raw[key]);
    if (!link) ignored.push(key);
    return link;
  };
  const links: LorrettaLinks = {
    google_drive_video_url: pick("drive_file_url", driveLink),
    google_drive_folder_url: pick("drive_folder_url", driveLink),
    trello_card_url: pick("trello_card_url", trelloLink),
  };
  return { links, ignored };
}

const linkPatch = (links: LorrettaLinks) =>
  Object.fromEntries(Object.entries(links).filter(([, value]) => value !== null)) as Record<string, string>;

async function readMakeResponse(response: Response): Promise<Record<string, unknown>> {
  const text = (await response.text().catch(() => "")).slice(0, 20_000).trim();
  if (!text.startsWith("{")) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export type SendLorrettaInput = { taskId: string; preferClean?: boolean; dryRun?: boolean; resend?: boolean };

/** Option A: hands a rendered, Critic-passed reel to Lorretta through Make.com, or records a dry run. */
export async function sendLorrettaHandoff(admin: Admin, input: SendLorrettaInput): Promise<LorrettaHandoffResult> {
  const { task, packet, handoff } = await prepareLorrettaHandoff(admin, { taskId: input.taskId, preferClean: input.preferClean });
  const env = makeEnv();
  const cut = packet.captioned_only ? "captioned" : "clean";
  const noLinks: LorrettaLinks = { google_drive_video_url: null, google_drive_folder_url: null, trello_card_url: null };

  if (input.dryRun || !env.url) {
    // A dry run never downgrades a mission that already reached Lorretta.
    const row =
      handoff.status === "sent"
        ? task
        : await mergeMetadata(admin, task.id, { lorretta_handoff_status: "dry_run", lorretta_handoff_at: packet.dispatched_at, lorretta_video_cut: cut });
    return {
      mode: "dry_run",
      reason: input.dryRun ? "requested" : "webhook_not_configured",
      packet,
      links: noLinks,
      awaiting_links: false,
      ignored_links: [],
      task_status: row.status,
    };
  }

  if (!env.secret) throw new StrattError("secret_not_configured", "STRATT_WEBHOOK_SECRET is not set, so Make.com cannot verify the handoff.", 503);
  if (handoff.status === "sent" && !input.resend) {
    throw new StrattError("lorretta_already_sent", `Already sent to Lorretta${handoff.sentAt ? ` on ${handoff.sentAt.slice(0, 10)}` : ""}. Resend to create a new Drive file and Trello card.`, 409);
  }
  if (handoff.status === "sending" && handoff.handoffAt && Date.now() - Date.parse(handoff.handoffAt) < IN_FLIGHT_MS) {
    throw new StrattError("handoff_in_flight", "A handoff to Lorretta is already in flight. Give Make.com a minute.", 409);
  }

  await mergeMetadata(admin, task.id, { lorretta_handoff_status: "sending", lorretta_handoff_at: packet.dispatched_at, lorretta_video_cut: cut });

  const fail = async (code: string, message: string, status: number) => {
    await mergeMetadata(admin, task.id, { lorretta_handoff_status: "failed", lorretta_handoff_at: new Date().toISOString() }).catch(() => null);
    return new StrattError(code, message, status);
  };

  let response: Response;
  try {
    response = await fetch(env.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-stratt-webhook-secret": env.secret },
      body: JSON.stringify(packet),
      signal: AbortSignal.timeout(MAKE_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw await fail(
      timedOut ? "make_timeout" : "make_unreachable",
      timedOut
        ? "Make.com did not answer within 60 seconds. If the scenario finishes, its lorretta-ack callback still attaches the links."
        : "Make.com could not be reached.",
      timedOut ? 504 : 502,
    );
  }
  if (!response.ok) throw await fail("make_failed", `Make.com rejected the handoff (HTTP ${response.status}).`, 502);

  const { links, ignored } = acceptLinks(await readMakeResponse(response));
  const sentAt = new Date().toISOString();
  // Links Make.com did not return are cleared, so a resend never shows the previous send's Drive file or card.
  const row = await mergeMetadata(
    admin,
    task.id,
    { lorretta_handoff_status: "sent", lorretta_handoff_at: sentAt, lorretta_sent_at: sentAt, ...links },
    true,
  );
  return {
    mode: "sent",
    reason: null,
    packet,
    links,
    awaiting_links: !links.google_drive_video_url && !links.trello_card_url,
    ignored_links: ignored,
    task_status: row.status,
  };
}

/** Async Make.com callback: attaches the Drive / Trello links once a large upload finishes. */
export async function ackLorrettaHandoff(admin: Admin, { taskId, raw }: { taskId: string; raw: Record<string, unknown> }) {
  const { data: task, error } = await admin.from("task_queue").select("id, workspace_id, skill_name, draft_payload, status").eq("id", taskId).maybeSingle();
  if (error) throw new StrattError("task_lookup_failed", error.message, 500);
  if (!task) throw new StrattError("task_not_found", "Mission not found.", 404);
  if (task.workspace_id !== REEL_WORKSPACE || task.skill_name !== REEL_SKILL_ID) {
    throw new StrattError("not_a_reel", "Only Stoops Insurance Bearded Agent reel missions take Lorretta acks.", 422);
  }
  const handoff = lorrettaMetadata(task.draft_payload);
  if (!handoff.status || handoff.status === "dry_run") {
    throw new StrattError("handoff_not_sent", "This reel was never sent to Make.com, so there is nothing to acknowledge.", 409);
  }

  const { links, ignored } = acceptLinks(raw);
  const patch = linkPatch(links);
  if (!Object.keys(patch).length) {
    throw new StrattError("invalid_links", "Send at least one https drive.google.com / docs.google.com or trello.com link.", 422);
  }
  const now = new Date().toISOString();
  const row = await mergeMetadata(
    admin,
    task.id,
    { ...patch, lorretta_handoff_status: "sent", lorretta_handoff_at: now, ...(handoff.sentAt ? {} : { lorretta_sent_at: now }) },
    true,
  );
  return { task_id: row.id, task_status: row.status, links: lorrettaMetadata(row.draft_payload), ignored_links: ignored };
}
