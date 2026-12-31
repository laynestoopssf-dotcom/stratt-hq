import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StrattError } from "@/lib/api/errors";
import { hasCustomName } from "@/lib/agents";
import { formatCents, formatTokens, formatUsd } from "@/lib/format";
import { lorrettaMetadata } from "@/lib/heygen/lorretta";
import { reelTitle } from "@/lib/heygen/lorrettaServer";
import { REEL_SKILL_ID, REEL_WORKSPACE, parseReelDraft, renderMetadata } from "@/lib/heygen/reel";
import { scrubPii, stoopsAirGapFindings } from "@/lib/memory/guards";
import { outboundWebhook, readJsonObject } from "@/lib/webhooks/outbound";
import { WORKSPACES, WORKSPACE_ORDER, humanize, type WorkspaceSlug } from "@/lib/workspaces";
import type { Database, Tables } from "@/types/database";
import {
  googleDocLink,
  type DocSyncCounts,
  type DocSyncLogEntry,
  type DocSyncResult,
  type DocSyncState,
  type DocSyncStatus,
  type DocSyncTrigger,
} from "./doc-sync-shared";

type Admin = SupabaseClient<Database>;

const TZ = "America/Los_Angeles";
const MAKE_TIMEOUT_MS = 25_000;
const MAX_MEMORIES = 25;
const MAX_CALLS = 5;
const MAX_TITLES = 8;
const RECENT_TITLES = 3;
const SEPARATOR = "=".repeat(72);

const webhookEnv = () => outboundWebhook("MAKE_DOC_SYNC_WEBHOOK_URL");

export function docSyncConfigured() {
  return Boolean(webhookEnv().url);
}

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
const vaultLabel = (slug: WorkspaceSlug) => WORKSPACES[slug].label;

function pacificParts(date: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZoneName: "shortOffset",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return parts as Record<"year" | "month" | "day" | "hour" | "minute" | "timeZoneName", string>;
}

const pacificStamp = (date: Date) => {
  const p = pacificParts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
};

/** Midnight Pacific on the 1st of the current Pacific month (DST-aware via the offset on the 1st). */
function pacificMonthStart(now: Date) {
  const p = pacificParts(now);
  const offset = pacificParts(new Date(`${p.year}-${p.month}-01T12:00:00Z`)).timeZoneName.replace("GMT", "") || "+0";
  const [, sign, hours, minutes] = /^([+-])(\d{1,2})(?::(\d{2}))?$/.exec(offset) ?? [, "-", "8", "00"];
  const iso = `${p.year}-${p.month}-01T00:00:00${sign}${hours.padStart(2, "0")}:${minutes ?? "00"}`;
  return { start: new Date(iso), label: new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", year: "numeric" }).format(now) };
}

function formatDuration(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * Stoops Insurance air-gap for free text leaving STRATT: PII is scrubbed, then any line that still looks like
 * policyholder or quoting data is withheld entirely (counted, never echoed).
 */
class AirGap {
  withheld = 0;
  line(text: string): string | null {
    const scrubbed = scrubPii(text);
    if (stoopsAirGapFindings(scrubbed).length) {
      this.withheld++;
      return null;
    }
    return scrubbed;
  }
  lines(texts: string[]) {
    return texts.map((text) => this.line(text)).filter((text): text is string => text !== null);
  }
}

type TaskRow = Pick<Tables<"task_queue">, "id" | "workspace_id" | "skill_name" | "title" | "status" | "updated_at">;

/** Each title passes `guard` on its own, so one withheld Stoops title never hides its neighbors. */
function missionLines(tasks: TaskRow[], titleOf: (task: TaskRow) => string, includeRecent: boolean, guard: (text: string) => string | null = scrubPii) {
  const titles = (rows: TaskRow[], max: number, suffix: (task: TaskRow) => string) =>
    rows.flatMap((task) => {
      const title = guard(clip(titleOf(task), max));
      return title ? [`"${title}"${suffix(task)}`] : [];
    });
  const awaiting = tasks.filter((task) => task.status === "awaiting_layne");
  const shown = titles(awaiting.slice(0, MAX_TITLES), 110, () => "");
  const lines = [
    awaiting.length
      ? `- Awaiting Layne (${awaiting.length}): ${[...shown, ...(awaiting.length > shown.length ? ["…"] : [])].join("; ")}`
      : "- Awaiting Layne: none",
  ];
  if (includeRecent) {
    const recent = titles(tasks.filter((task) => task.status !== "awaiting_layne").slice(0, RECENT_TITLES), 90, (task) => ` (${humanize(task.status)})`);
    lines.push(recent.length ? `- Recent: ${recent.join("; ")}` : "- Recent: none");
  }
  return lines;
}

export type ExecutiveSnapshot = {
  generated_at: string;
  content_hash: string;
  sync_entry_text: string;
  summary_counts: DocSyncCounts;
};

/**
 * Compiles the plain-text executive briefing for Google Docs "Insert a Paragraph" at index 1 (newest on top).
 * content_hash covers the body only, so the header timestamp and trigger never defeat quiet-day dedupe.
 */
export async function buildExecutiveSnapshot(admin: Admin, trigger: DocSyncTrigger, now = new Date()): Promise<ExecutiveSnapshot> {
  const month = pacificMonthStart(now);
  const [cards, runs, deals, outreach, tasks, reels, books, handoffs, memories, calls] = await Promise.all([
    admin.from("agent_cards").select("workspace_id, agent_key, role, name, role_title, autonomy_mode").eq("is_active", true),
    admin.from("agent_runs").select("workspace_id, estimated_cost_usd, total_tokens").gte("created_at", month.start.toISOString()).limit(20_000),
    admin.from("pipeline_deals").select("workspace_id, track, stage, value_cents"),
    admin.from("outreach_emails").select("status, resend_id").eq("workspace_id", "centravity"),
    admin
      .from("task_queue")
      .select("id, workspace_id, skill_name, title, status, updated_at")
      .order("updated_at", { ascending: false })
      .order("id")
      .limit(2000),
    admin
      .from("task_queue")
      .select("id, status, draft_payload, updated_at")
      .eq("workspace_id", REEL_WORKSPACE)
      .eq("skill_name", REEL_SKILL_ID)
      .order("updated_at", { ascending: false })
      .order("id")
      .limit(100),
    admin.from("kdp_book_projects").select("id, title, status, created_at").neq("status", "uploaded_to_kdp").order("created_at").order("id"),
    admin
      .from("dev_handoffs")
      .select("spec_code, workspace_id, handoff_kind, status, brief, created_at")
      .in("status", ["queued", "in_progress"])
      .order("created_at")
      .order("spec_code"),
    admin
      .from("stratt_memories")
      .select("id, workspace_id, category, content, updated_at")
      .eq("is_active", true)
      .eq("is_pinned", true)
      .order("updated_at", { ascending: false })
      .order("id")
      .limit(MAX_MEMORIES),
    admin
      .from("voice_call_logs")
      .select("id, started_at, duration_seconds, workspaces_touched, summary_bullets, decisions, follow_ups")
      .order("started_at", { ascending: false })
      .order("id")
      .limit(MAX_CALLS),
  ]);
  const failed = [cards, runs, deals, outreach, tasks, reels, books, handoffs, memories, calls].find((result) => result.error);
  if (failed?.error) throw new StrattError("snapshot_failed", failed.error.message, 500);

  const cardRows = cards.data ?? [];
  const runRows = runs.data ?? [];
  const dealRows = deals.data ?? [];
  const outreachRows = outreach.data ?? [];
  const taskRows = tasks.data ?? [];
  const reelRows = reels.data ?? [];
  const bookRows = books.data ?? [];
  const handoffRows = handoffs.data ?? [];
  const memoryRows = memories.data ?? [];
  const callRows = calls.data ?? [];

  const tasksIn = (slug: WorkspaceSlug) => taskRows.filter((task) => task.workspace_id === slug);
  const awaitingIn = (slug: WorkspaceSlug) => tasksIn(slug).filter((task) => task.status === "awaiting_layne").length;
  const gap = new AirGap();

  // 1. Roster + compute ledger -------------------------------------------------
  const roleRank = (role: string) => (role === "supervisor" ? 0 : 1);
  const roster = [...cardRows].sort(
    (a, b) =>
      WORKSPACE_ORDER.indexOf(a.workspace_id) - WORKSPACE_ORDER.indexOf(b.workspace_id) ||
      roleRank(a.role) - roleRank(b.role) ||
      a.agent_key.localeCompare(b.agent_key),
  );
  const spend = runRows.reduce((sum, run) => sum + Number(run.estimated_cost_usd ?? 0), 0);
  const tokens = runRows.reduce((sum, run) => sum + (run.total_tokens ?? 0), 0);
  const spendByVault = WORKSPACE_ORDER.map((slug) => ({
    slug,
    usd: runRows.filter((run) => run.workspace_id === slug).reduce((sum, run) => sum + Number(run.estimated_cost_usd ?? 0), 0),
  })).filter((row) => row.usd > 0);
  const section1 = [
    "1. EXECUTIVE ROSTER & COMPUTE LEDGER",
    ...roster.map((card) => `- ${hasCustomName(card) ? card.name.trim() : "Default"} · ${card.role_title} [${card.autonomy_mode}]`),
    `- AI compute MTD (${month.label}): ${formatUsd(spend)} across ${runRows.length} run${runRows.length === 1 ? "" : "s"} · ${formatTokens(tokens)} tokens`,
    ...(spendByVault.length ? [`  By vault: ${spendByVault.map((row) => `${vaultLabel(row.slug)} ${formatUsd(row.usd)}`).join(" · ")}`] : []),
  ];

  // 2. Vault pulse ---------------------------------------------------------------
  const stageCounts = (slug: WorkspaceSlug, track: string) => {
    const stages = WORKSPACES[slug].tracks.find((candidate) => candidate.key === track)?.stages ?? [];
    return stages.map((stage) => ({
      stage,
      count: dealRows.filter((deal) => deal.workspace_id === slug && deal.track === track && deal.stage === stage).length,
    }));
  };
  const stageLine = (rows: { stage: string; count: number }[]) => rows.map((row) => `${humanize(row.stage)} ${row.count}`).join(" · ");

  // Centravity
  const saas = stageCounts("centravity", "saas_pipeline");
  const beta = dealRows.filter((deal) => deal.workspace_id === "centravity" && deal.track === "saas_pipeline" && deal.stage === "beta_50");
  const betaCents = beta.reduce((sum, deal) => sum + deal.value_cents, 0);
  const sent = outreachRows.filter((row) => row.status === "sent");
  const sentDry = sent.filter((row) => row.resend_id?.startsWith("dry_run_")).length;
  const queued = outreachRows.filter((row) => ["draft", "ready_to_send", "queued"].includes(row.status)).length;
  const outreachFailed = outreachRows.filter((row) => row.status === "failed").length;
  const centravity = [
    "Centravity",
    `- Pipeline (${saas.reduce((sum, row) => sum + row.count, 0)} deals): ${stageLine(saas)}`,
    `- Active $75/mo Beta 2.0 pipeline: ${beta.length} seat${beta.length === 1 ? "" : "s"} · ${formatCents(betaCents)}/mo`,
    `- Outreach: ${sent.length - sentDry} sent${sentDry ? ` (+${sentDry} dry runs)` : ""} · ${queued} queued${outreachFailed ? ` · ${outreachFailed} failed` : ""}`,
    ...missionLines(tasksIn("centravity"), (task) => task.title, false),
  ];

  // Stoops Insurance (air-gapped: aggregates + public titles only)
  const stoopsTasks = tasksIn("stoops_spokane");
  const reelMeta = reelRows.map((row) => {
    const draft = parseReelDraft(row.draft_payload);
    const render = renderMetadata(row.draft_payload);
    return {
      id: row.id,
      status: row.status,
      title: draft ? reelTitle(draft) : null,
      rendered: Boolean(render.videoUrl || render.captionedVideoUrl),
      captioned: Boolean(render.captionedVideoUrl),
      sentToLorretta: lorrettaMetadata(row.draft_payload).status === "sent",
    };
  });
  const reelTitles = new Map(reelMeta.map((reel) => [reel.id, reel.title]));
  const publicTitle = (task: TaskRow) => reelTitles.get(task.id) ?? task.title;
  const statusCounts = (["awaiting_layne", "approved", "qc_review", "drafting", "researching", "failed"] as const)
    .map((status) => ({ status, count: stoopsTasks.filter((task) => task.status === status).length }))
    .filter((row) => row.count > 0);
  const partner = [...stageCounts("stoops_spokane", "partner_referral"), ...stageCounts("stoops_spokane", "community_inbound")];
  const reelLines = reelMeta.slice(0, 5).flatMap((reel) => {
    const flags = [humanize(reel.status), reel.rendered ? (reel.captioned ? "rendered, captioned" : "rendered") : "script only", reel.sentToLorretta ? "sent to Lorretta" : null];
    const line = gap.line(`  · "${clip(reel.title ?? "Untitled reel", 100)}" [${flags.filter(Boolean).join(" · ")}]`);
    return line ? [line] : [];
  });
  const stoopsAwaiting = missionLines(stoopsTasks, publicTitle, false, (text) => gap.line(text));
  let stoops = [
    "Stoops Insurance [AIR-GAP ENFORCED]",
    `- Missions (${stoopsTasks.length}): ${statusCounts.map((row) => `${humanize(row.status)} ${row.count}`).join(" · ") || "none"}`,
    `- Bearded Agent reels: ${reelMeta.length} drafted · ${reelMeta.filter((reel) => reel.rendered).length} rendered · ${reelMeta.filter((reel) => reel.captioned).length} captioned · ${reelMeta.filter((reel) => reel.sentToLorretta).length} sent to Lorretta`,
    ...(reelLines.length ? ["- Latest reels:", ...reelLines] : []),
    `- Partner + community pipeline (counts only): ${stageLine(partner)}`,
    ...stoopsAwaiting,
  ];
  // Final gate over the whole section: anything that still trips the validator collapses it to counts only.
  if (stoopsAirGapFindings(stoops.join("\n")).length) {
    gap.withheld += stoops.length - 3;
    stoops = stoops.slice(0, 3);
  }

  // Little Blueberry
  const littleBlueberry = [
    "Little Blueberry",
    bookRows.length
      ? `- Active KDP books (${bookRows.length}): ${bookRows.slice(0, MAX_TITLES).map((book) => `"${clip(book.title, 80)}" (${humanize(book.status)})`).join("; ")}`
      : "- Active KDP books: none",
    ...missionLines(tasksIn("little_blueberry"), (task) => task.title, false),
  ];
  const neon = ["NEON SAFARI", ...missionLines(tasksIn("neon_safari"), (task) => task.title, true)];
  const apparel = ["Bearded Apparel (pre-launch)", ...missionLines(tasksIn("bearded_apparel"), (task) => task.title, true)];

  // Engineering queue
  const engineering = [
    "Open Engineering Queue",
    ...(handoffRows.length
      ? handoffRows.flatMap((handoff) => {
          const brief = handoff.brief?.split("\n").find((line) => line.trim()) ?? "";
          const text = `- ${handoff.spec_code} · ${vaultLabel(handoff.workspace_id)} · ${handoff.handoff_kind === "heygen_render" ? "HeyGen render" : "code"} · ${humanize(handoff.status)}${brief ? ` · ${clip(brief, 100)}` : ""}`;
          const line = handoff.workspace_id === "stoops_spokane" ? gap.line(text) : scrubPii(text);
          return line ? [line] : [];
        })
      : ["- No queued or in-progress Q-SPEC tickets"]),
  ];

  const section2 = ["2. 5-VAULT OPERATIONAL PULSE", ...centravity, "", ...stoops, "", ...littleBlueberry, "", ...neon, "", ...apparel, "", ...engineering];

  // 3. Standing memories -------------------------------------------------------
  const memoryLines = memoryRows.flatMap((memory) => {
    const text = `- [${memory.workspace_id ?? "global"}] (${memory.category}): ${clip(memory.content, 300)}`;
    const line = memory.workspace_id === "stoops_spokane" ? gap.line(text) : scrubPii(text);
    return line ? [line] : [];
  });
  const section3 = [`3. ACTIVE STANDING MEMORIES (${memoryLines.length})`, ...(memoryLines.length ? memoryLines : ["- None pinned"])];

  // 4. Call digests (no transcript excerpts) -----------------------------------
  const callLines = callRows.flatMap((call) => {
    const started = new Date(call.started_at);
    const vaults = call.workspaces_touched.map(vaultLabel).join(", ") || "no vault";
    const bullets = gap.lines(strings(call.summary_bullets).map((bullet) => `    • ${clip(bullet, 300)}`));
    const decisions = gap.lines(strings(call.decisions).map((item) => clip(item, 200)));
    const followUps = gap.lines(strings(call.follow_ups).map((item) => clip(item, 200)));
    return [
      `- ${pacificStamp(started)} PT · ${formatDuration(call.duration_seconds)} · ${vaults}`,
      ...(bullets.length ? bullets : ["    • Transcript saved without a summary"]),
      ...(decisions.length ? [`    Decisions: ${decisions.join("; ")}`] : []),
      ...(followUps.length ? [`    Follow-ups: ${followUps.join("; ")}`] : []),
    ];
  });
  const section4 = [`4. RECENT BOARDROOM CALL DIGESTS (${callRows.length})`, ...(callLines.length ? callLines : ["- No calls yet"])];

  const body = [
    ...section1,
    "",
    ...section2,
    "",
    ...section3,
    "",
    ...section4,
    ...(gap.withheld ? ["", `[Stoops air-gap validator withheld ${gap.withheld} line${gap.withheld === 1 ? "" : "s"}.]`] : []),
  ].join("\n");
  const content_hash = createHash("sha256").update(body).digest("hex");
  const header = `=== STRATT HQ EXECUTIVE SYNC · ${pacificStamp(now)} ${TZ} (Trigger: ${trigger}) ===`;

  return {
    generated_at: now.toISOString(),
    content_hash,
    sync_entry_text: `${header}\n\n${body}\n\n${SEPARATOR}\n\n`,
    summary_counts: {
      agents: cardRows.length,
      mtd_compute_usd: Math.round(spend * 10_000) / 10_000,
      mtd_runs: runRows.length,
      centravity: {
        deals: saas.reduce((sum, row) => sum + row.count, 0),
        beta_seats: beta.length,
        beta_mrr_cents: betaCents,
        outreach_sent: sent.length - sentDry,
        outreach_queued: queued,
        awaiting: awaitingIn("centravity"),
      },
      stoops_spokane: {
        missions: stoopsTasks.length,
        awaiting: awaitingIn("stoops_spokane"),
        reels: reelMeta.length,
        reels_rendered: reelMeta.filter((reel) => reel.rendered).length,
        reels_sent_to_lorretta: reelMeta.filter((reel) => reel.sentToLorretta).length,
      },
      little_blueberry: { active_books: bookRows.length, awaiting: awaitingIn("little_blueberry") },
      neon_safari: { awaiting: awaitingIn("neon_safari") },
      bearded_apparel: { awaiting: awaitingIn("bearded_apparel") },
      open_q_specs: handoffRows.length,
      memories: memoryLines.length,
      calls: callRows.length,
      air_gap_withheld: gap.withheld,
    },
  };
}

// -----------------------------------------------------------------------------
// Sync ledger + Make.com push
// -----------------------------------------------------------------------------

async function logSync(
  admin: Admin,
  row: { id: string; trigger_source: DocSyncTrigger; status: DocSyncStatus; content_hash: string; doc_url?: string | null; summary_counts: DocSyncCounts; error_message?: string | null },
) {
  const { error } = await admin.from("doc_sync_logs").insert({ ...row, doc_url: row.doc_url ?? null, error_message: row.error_message ?? null });
  if (error) throw new StrattError("sync_log_failed", error.message, 500);
}

const envDocUrl = () => googleDocLink(process.env.STRATT_SYNC_DOC_URL);

async function latestDocUrl(admin: Admin) {
  const { data } = await admin
    .from("doc_sync_logs")
    .select("doc_url")
    .not("doc_url", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return googleDocLink(data?.doc_url) ?? envDocUrl();
}

export type RunDocSyncInput = { trigger: DocSyncTrigger; force?: boolean; dryRun?: boolean };

/**
 * Shared by the Memory drawer, the daily cron, the post-call hook, and the voice tool. Without force, a body
 * hash equal to the latest sent sync is logged as skipped_unchanged and Make.com is never called.
 */
export async function runDocSync(admin: Admin, { trigger, force = false, dryRun = false }: RunDocSyncInput): Promise<DocSyncResult> {
  const snapshot = await buildExecutiveSnapshot(admin, trigger);
  const env = webhookEnv();
  const syncId = randomUUID();
  const base = {
    sync_id: syncId,
    trigger_source: trigger,
    content_hash: snapshot.content_hash,
    generated_at: snapshot.generated_at,
    summary_counts: snapshot.summary_counts,
    ignored_doc_url: false,
  };
  const log = (status: DocSyncStatus, extra: { doc_url?: string | null; error_message?: string | null } = {}) =>
    logSync(admin, { id: syncId, trigger_source: trigger, status, content_hash: snapshot.content_hash, summary_counts: snapshot.summary_counts, ...extra });

  if (!force) {
    const { data: lastSent, error } = await admin
      .from("doc_sync_logs")
      .select("content_hash")
      .eq("status", "sent")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new StrattError("sync_log_failed", error.message, 500);
    if (lastSent?.content_hash === snapshot.content_hash) {
      await log("skipped_unchanged");
      return { ...base, status: "skipped_unchanged", skipped: true, reason: "unchanged", doc_url: await latestDocUrl(admin), sync_entry_text: null };
    }
  }

  if (dryRun || !env.url) {
    await log("dry_run");
    return {
      ...base,
      status: "dry_run",
      skipped: false,
      reason: dryRun ? "requested" : "webhook_not_configured",
      doc_url: await latestDocUrl(admin),
      sync_entry_text: snapshot.sync_entry_text,
    };
  }

  const fail = async (code: string, message: string, status: number) => {
    await log("failed", { error_message: message }).catch(() => null);
    return new StrattError(code, message, status);
  };
  if (!env.secret) throw await fail("secret_not_configured", "STRATT_WEBHOOK_SECRET is not set, so Make.com cannot verify the sync.", 503);

  let response: Response;
  try {
    response = await fetch(env.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-stratt-webhook-secret": env.secret },
      body: JSON.stringify({
        packet_version: 1,
        sync_id: syncId,
        generated_at: snapshot.generated_at,
        trigger_source: trigger,
        content_hash: snapshot.content_hash,
        sync_entry_text: snapshot.sync_entry_text,
        summary_counts: snapshot.summary_counts,
      }),
      signal: AbortSignal.timeout(MAKE_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw await fail(
      timedOut ? "make_timeout" : "make_unreachable",
      timedOut ? "Make.com did not answer the doc sync within 25 seconds." : "Make.com could not be reached for the doc sync.",
      timedOut ? 504 : 502,
    );
  }
  if (!response.ok) throw await fail("make_failed", `Make.com rejected the doc sync (HTTP ${response.status}).`, 502);

  const reply = await readJsonObject(response);
  const returned = reply.doc_url;
  const docUrl = googleDocLink(returned);
  const ignored = returned !== undefined && returned !== null && returned !== "" && !docUrl;
  await log("sent", { doc_url: docUrl });
  return {
    ...base,
    status: "sent",
    skipped: false,
    reason: null,
    doc_url: docUrl ?? (await latestDocUrl(admin)),
    sync_entry_text: snapshot.sync_entry_text,
    ignored_doc_url: ignored,
  };
}

/** Memory drawer header state. Never returns the webhook URL or secret. */
export async function docSyncState(admin: Admin): Promise<DocSyncState> {
  const env = webhookEnv();
  const [last, lastSent, docUrl] = await Promise.all([
    admin.from("doc_sync_logs").select("id, trigger_source, status, created_at, error_message").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("doc_sync_logs").select("created_at").eq("status", "sent").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    latestDocUrl(admin),
  ]);
  if (last.error) throw new StrattError("sync_log_failed", last.error.message, 500);
  return {
    make_configured: Boolean(env.url),
    webhook_host: env.url?.host ?? null,
    webhook_invalid: env.invalid,
    secret_configured: Boolean(env.secret),
    doc_url: docUrl,
    last_sent_at: lastSent.data?.created_at ?? null,
    last: (last.data as DocSyncLogEntry | null) ?? null,
  };
}
