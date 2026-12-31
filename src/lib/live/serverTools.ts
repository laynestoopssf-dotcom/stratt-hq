import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { StrattError } from "@/lib/api/errors";
import { AGENT_NAME_PATTERN, agentLabel } from "@/lib/agents";
import { cancelScheduledFollowups, prepareOutreachStep, sendOutreachStep } from "@/lib/centravity/sender";
import { STEP_LABELS, TRANSPORT_LABELS, betaDefaults, isOutreachClosed } from "@/lib/centravity/sequence";
import { prepareLorrettaHandoff, reelTitle, sendLorrettaHandoff } from "@/lib/heygen/lorrettaServer";
import { REEL_SKILL_ID, REEL_WORKSPACE, parseReelDraft } from "@/lib/heygen/reel";
import { KDP_SKILL, createKdpProject } from "@/lib/kdp/promote";
import { hasHardPii, stoopsAirGapFindings, touchedGuardrailLines, weakensGuardrails } from "@/lib/memory/guards";
import { searchMemory, upsertMemory } from "@/lib/memory/server";
import { runDocSync } from "@/lib/stratt/doc-sync";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { asObject, trackStages } from "@/lib/webhooks/effects";
import { WORKSPACES, humanize, type WorkspaceSlug } from "@/lib/workspaces";
import type { Database, Json, Tables } from "@/types/database";
import { issueConfirmation, verifyConfirmation } from "./confirm";
import { liveToolArgs, type ConfirmationPreview, type ServerToolName, type VoiceToolResponse } from "./shared";

type Admin = ReturnType<typeof createSupabaseAdminClient>;
type Db = SupabaseClient<Database>;
type Ctx = { admin: Admin; owner: Db };
type Args<T extends ServerToolName> = z.infer<(typeof liveToolArgs)[T]>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESET_NAME = /^(none|reset|clear|remove|no name|default)$/i;
const scopeLabel = (workspaceId: WorkspaceSlug | null) => (workspaceId ? WORKSPACES[workspaceId].label : "All ventures");
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
/** Strips PostgREST filter syntax so a spoken search term cannot change the query. */
const searchTerm = (raw: string) => raw.replace(/[,()*%"'\\:]/g, " ").replace(/\s+/g, " ").trim();

function preview(scope: string, payload: unknown, readBack: string, details: Record<string, unknown>, note?: string): VoiceToolResponse {
  const output: ConfirmationPreview & { note?: string } = {
    requires_verbal_confirmation: true,
    confirmation_token: issueConfirmation(scope, payload),
    read_back: readBack,
    preview: details,
    ...(note ? { note } : {}),
  };
  return { output, summary: "awaiting verbal confirmation" };
}

// -----------------------------------------------------------------------------
// Memory
// -----------------------------------------------------------------------------

async function rememberExecutiveNote({ admin }: Ctx, args: Args<"remember_executive_note">): Promise<VoiceToolResponse> {
  const { memory, created, embedded } = await upsertMemory(admin, {
    content: args.content,
    category: args.category,
    workspace_id: args.workspace_id ?? null,
    memory_key: args.memory_key,
    is_pinned: args.is_pinned,
    source: "voice_call",
  });
  return {
    summary: `${created ? "saved" : "updated"}: ${clip(memory.content, 40)}`,
    output: {
      memory_id: memory.id,
      created,
      scope: scopeLabel(memory.workspace_id),
      category: memory.category,
      memory_key: memory.memory_key,
      pinned: memory.is_pinned,
      semantic_index: embedded,
      content: memory.content,
    },
  };
}

async function searchStrattMemory({ owner }: Ctx, args: Args<"search_stratt_memory">): Promise<VoiceToolResponse> {
  const { hits, semantic } = await searchMemory(owner, { query: args.query, workspace_id: args.workspace_id, limit: args.limit ?? 6 });
  return {
    summary: `${hits.length} recall hit${hits.length === 1 ? "" : "s"}${semantic ? "" : " (keyword only)"}`,
    output: {
      query: args.query,
      mode: semantic ? "hybrid (semantic + full-text, RRF)" : "full-text only (embedding unavailable)",
      hits: hits.map((hit) => ({
        kind: hit.source_type === "memory" ? "standing_memory" : "call_digest",
        scope: scopeLabel(hit.workspace_id),
        label: hit.title_or_category,
        snippet: hit.snippet,
        date: hit.created_at.slice(0, 10),
        score: Math.round(hit.rrf_score * 10_000) / 10_000,
      })),
    },
  };
}

// -----------------------------------------------------------------------------
// Agent roster
// -----------------------------------------------------------------------------

async function updateAgentProfile({ admin }: Ctx, args: Args<"update_agent_profile">): Promise<VoiceToolResponse> {
  const { data: card, error } = await admin
    .from("agent_cards")
    .select("id, name, role_title, autonomy_mode")
    .eq("workspace_id", args.workspace_id)
    .eq("role", args.role_type)
    .maybeSingle();
  if (error) throw new StrattError("agent_lookup_failed", error.message, 500);
  if (!card) throw new StrattError("agent_not_found", `No ${args.role_type} card for ${args.workspace_id}.`, 404);

  let name: string | undefined;
  if (args.custom_name !== undefined) {
    const spoken = args.custom_name.trim();
    if (!spoken || RESET_NAME.test(spoken)) name = card.role_title;
    else if (!AGENT_NAME_PATTERN.test(spoken)) {
      throw new StrattError("invalid_name", "Agent names are 1-40 letters (spaces, apostrophes, periods, hyphens allowed).", 422);
    } else name = spoken;
  }

  if (name !== undefined && name !== card.name) {
    const { error: nameError } = await admin.from("agent_cards").update({ name }).eq("id", card.id);
    if (nameError) throw new StrattError("agent_update_failed", nameError.message, 500);
  }
  // Autonomy is a department setting on /agents: it applies to the supervisor and the critic together.
  if (args.autonomy_mode && args.autonomy_mode !== card.autonomy_mode) {
    const { error: modeError } = await admin
      .from("agent_cards")
      .update({ autonomy_mode: args.autonomy_mode })
      .eq("workspace_id", args.workspace_id);
    if (modeError) throw new StrattError("agent_update_failed", modeError.message, 500);
  }

  const { data: updated } = await admin
    .from("agent_cards")
    .select("name, role_title, autonomy_mode")
    .eq("id", card.id)
    .single();
  const label = updated ? agentLabel(updated) : card.role_title;
  return {
    summary: clip(label, 60),
    output: {
      workspace_id: args.workspace_id,
      role: args.role_type,
      display_name: label,
      previous_display_name: agentLabel(card),
      role_title: card.role_title,
      autonomy_mode: updated?.autonomy_mode ?? card.autonomy_mode,
      autonomy_scope: args.autonomy_mode ? "department (supervisor and critic)" : undefined,
    },
  };
}

// -----------------------------------------------------------------------------
// Brand wikis
// -----------------------------------------------------------------------------

/** Inserts `body` at the end of an existing `## heading` section, or appends a new section. */
function appendSection(content: string, heading: string, body: string) {
  const lines = content.replace(/\s+$/, "").split("\n");
  const target = heading.toLowerCase();
  const index = lines.findIndex((line) => /^#{1,6}\s/.test(line) && line.replace(/^#{1,6}\s+/, "").trim().toLowerCase() === target);
  if (index === -1) return { next: `${lines.join("\n")}\n\n## ${heading}\n\n${body}\n`, existingSection: false };
  const level = /^(#{1,6})\s/.exec(lines[index])![1].length;
  let end = lines.length;
  for (let i = index + 1; i < lines.length; i++) {
    const match = /^(#{1,6})\s/.exec(lines[i]);
    if (match && match[1].length <= level) {
      end = i;
      break;
    }
  }
  while (end > index + 1 && !lines[end - 1].trim()) end--;
  lines.splice(end, 0, "", body);
  return { next: `${lines.join("\n")}\n`, existingSection: true };
}

function assertWikiEdit(workspaceId: WorkspaceSlug, text: string) {
  if (hasHardPii(text)) throw new StrattError("pii_blocked", "Wiki edits cannot contain SSN or card-number patterns.", 422);
  if (weakensGuardrails(text)) {
    throw new StrattError(
      "guardrail_protected",
      "That edit would loosen an air-gap or compliance rule. Guardrails can only be changed by hand in the Wikis drawer.",
      422,
    );
  }
  if (workspaceId === "stoops_spokane") {
    const findings = stoopsAirGapFindings(text);
    if (findings.length) {
      throw new StrattError("air_gap_violation", `Stoops Insurance air-gap: no policyholder PII or quoting data (${findings.join(", ")}).`, 422);
    }
  }
}

async function updateBrandWiki({ admin }: Ctx, args: Args<"update_brand_wiki">): Promise<VoiceToolResponse> {
  assertWikiEdit(args.workspace_id, args.content_md);
  const { data: docs, error } = await admin
    .from("brand_wikis")
    .select("id, slug, title, content_md, updated_at")
    .eq("workspace_id", args.workspace_id)
    .eq("is_active", true)
    .order("slug");
  if (error) throw new StrattError("wiki_lookup_failed", error.message, 500);
  if (!docs.length) throw new StrattError("wiki_not_found", `No active brand wiki for ${args.workspace_id}.`, 404);

  let doc: (typeof docs)[number];
  let next: string;
  let detail: Record<string, unknown>;
  if (args.mode === "append_section") {
    doc = docs[0];
    const heading = args.target_or_heading.replace(/^#+\s*/, "").trim();
    const appended = appendSection(doc.content_md, heading, args.content_md);
    next = appended.next;
    detail = { heading, into_existing_section: appended.existingSection };
  } else {
    const matches = docs.flatMap((candidate) => {
      const first = candidate.content_md.indexOf(args.target_or_heading);
      if (first === -1) return [];
      const again = candidate.content_md.indexOf(args.target_or_heading, first + 1);
      return [{ candidate, first, unique: again === -1 }];
    });
    if (!matches.length) {
      throw new StrattError("snippet_not_found", "That exact text is not in the wiki. Ask Layne for the verbatim phrase, or append a section instead.", 404);
    }
    if (matches.length > 1 || !matches[0].unique) {
      throw new StrattError("snippet_ambiguous", "That text appears more than once; quote a longer, unique snippet.", 409);
    }
    const { candidate, first } = matches[0];
    const guarded = touchedGuardrailLines(candidate.content_md, first, first + args.target_or_heading.length);
    if (guarded.length) {
      throw new StrattError(
        "guardrail_protected",
        `That snippet is part of a guardrail line (line ${guarded.join(", ")}). Voice edits can add to a wiki but never rewrite guardrails; edit by hand in the Wikis drawer.`,
        422,
      );
    }
    doc = candidate;
    next = `${doc.content_md.slice(0, first)}${args.content_md}${doc.content_md.slice(first + args.target_or_heading.length)}`;
    detail = { replaces: clip(args.target_or_heading, 300) };
  }

  const scope = "update_brand_wiki";
  // Bound to the wiki version, so a confirmed token is spent by its own write and a retry cannot double-append.
  const payload = {
    workspace_id: args.workspace_id,
    slug: doc.slug,
    version: doc.updated_at,
    mode: args.mode,
    target: args.target_or_heading,
    content: args.content_md,
  };
  const label = WORKSPACES[args.workspace_id].label;
  const readBack =
    args.mode === "append_section"
      ? `I'll add to the "${detail.heading}" section of the ${label} wiki: "${clip(args.content_md, 240)}". Should I save it?`
      : `I'll replace "${clip(args.target_or_heading, 120)}" in the ${label} wiki with "${clip(args.content_md, 240)}". Should I save it?`;
  const details = { workspace_id: args.workspace_id, wiki: doc.title, slug: doc.slug, mode: args.mode, ...detail, new_text: clip(args.content_md, 600) };

  if (!args.confirmed) return preview(scope, payload, readBack, details);
  if (!verifyConfirmation(scope, payload, args.confirmation_token)) {
    return preview(scope, payload, readBack, details, "Missing or stale confirmation_token. Read this back and ask Layne again; nothing was written.");
  }

  const { data: saved, error: saveError } = await admin
    .from("brand_wikis")
    .update({ content_md: next })
    .eq("id", doc.id)
    .eq("updated_at", doc.updated_at)
    .select("slug, updated_at")
    .maybeSingle();
  if (saveError) throw new StrattError("wiki_update_failed", saveError.message, 500);
  if (!saved) throw new StrattError("wiki_changed", "The wiki changed since the preview. Preview again before saving.", 409);
  return {
    summary: `${label} wiki ${args.mode === "append_section" ? "section added" : "snippet replaced"}`,
    output: { saved: true, workspace_id: args.workspace_id, slug: saved.slug, updated_at: saved.updated_at, characters: next.length },
  };
}

// -----------------------------------------------------------------------------
// Pipeline
// -----------------------------------------------------------------------------

type Deal = Tables<"pipeline_deals">;

async function findDeal(admin: Admin, workspaceId: WorkspaceSlug, query: string): Promise<Deal> {
  if (UUID.test(query)) {
    const { data } = await admin.from("pipeline_deals").select("*").eq("id", query).eq("workspace_id", workspaceId).maybeSingle();
    if (!data) throw new StrattError("deal_not_found", `No ${WORKSPACES[workspaceId].label} deal with that id.`, 404);
    return data;
  }
  const term = searchTerm(query);
  if (term.length < 2) throw new StrattError("invalid_request", "Say the agency, partner, or deal name to search for.", 400);
  const { data, error } = await admin
    .from("pipeline_deals")
    .select("*")
    .eq("workspace_id", workspaceId)
    .or(`entity_name.ilike.*${term}*,external_ref.ilike.*${term}*,metadata->>email.ilike.*${term}*,metadata->>contact.ilike.*${term}*`)
    .order("last_activity_at", { ascending: false })
    .limit(6);
  if (error) throw new StrattError("deal_lookup_failed", error.message, 500);
  if (!data.length) throw new StrattError("deal_not_found", `No ${WORKSPACES[workspaceId].label} deal matches "${term}".`, 404);
  const exact = data.filter((deal) => deal.entity_name.toLowerCase() === term.toLowerCase());
  if (exact.length === 1 || data.length === 1) return exact[0] ?? data[0];
  throw new StrattError(
    "deal_ambiguous",
    `"${term}" matches ${data.length} deals: ${data.map((deal) => `${deal.entity_name} (${humanize(deal.stage)})`).join("; ")}. Ask which one.`,
    409,
  );
}

function resolveStage(workspaceId: WorkspaceSlug, track: string, spoken: string) {
  const stages = trackStages(workspaceId, track);
  const key = spoken.toLowerCase().trim().replace(/[\s-]+/g, "_");
  const label = spoken.toLowerCase().trim();
  const match = stages.find((stage) => stage === key || humanize(stage).toLowerCase() === label);
  if (!match) {
    throw new StrattError(
      "invalid_stage",
      `"${spoken}" is not a stage on this ${WORKSPACES[workspaceId].label} track. Valid: ${stages.map((stage) => `${stage} (${humanize(stage)})`).join(", ")}.`,
      422,
    );
  }
  return match;
}

async function managePipelineDeal({ admin }: Ctx, args: Args<"manage_pipeline_deal">): Promise<VoiceToolResponse> {
  if (args.append_note) {
    if (hasHardPii(args.append_note)) throw new StrattError("pii_blocked", "Deal notes cannot contain SSN or card-number patterns.", 422);
    if (args.workspace_id === "stoops_spokane") {
      const findings = stoopsAirGapFindings(args.append_note);
      if (findings.length) {
        throw new StrattError(
          "air_gap_violation",
          `Stoops Insurance air-gap: partner handoff notes only, never policyholder PII or quote data (${findings.join(", ")}).`,
          422,
        );
      }
    }
  }

  const deal = await findDeal(admin, args.workspace_id, args.deal_id_or_search);
  const stage = args.new_stage ? resolveStage(args.workspace_id, deal.track, args.new_stage) : deal.stage;
  const now = new Date().toISOString();
  const meta = asObject(deal.metadata);
  const notes = Array.isArray(meta.notes) ? meta.notes : [];
  const metadata = args.append_note
    ? { ...meta, notes: [...notes, { at: now, text: args.append_note, source: "boardroom_call" }].slice(-50) as Json }
    : meta;
  const beta = args.value_usd === undefined ? betaDefaults(args.workspace_id, stage, { value_cents: deal.value_cents, metadata }) : {};

  const { data: updated, error } = await admin
    .from("pipeline_deals")
    .update({
      stage,
      ...(args.value_usd !== undefined ? { value_cents: Math.round(args.value_usd * 100) } : beta.value_cents ? { value_cents: beta.value_cents } : {}),
      metadata: beta.metadata ?? metadata,
      last_activity_at: now,
    })
    .eq("id", deal.id)
    .select("id, entity_name, stage, value_cents")
    .single();
  if (error) throw new StrattError("deal_update_failed", error.message, 500);

  const suppressed =
    args.workspace_id === "centravity" && stage !== deal.stage && isOutreachClosed(stage)
      ? await cancelScheduledFollowups(admin, deal.id, `Moved to ${humanize(stage)} by Layne on a Boardroom Call.`)
      : [];

  const changes = [
    stage !== deal.stage ? `${humanize(deal.stage)} → ${humanize(stage)}` : null,
    args.value_usd !== undefined ? `$${(updated.value_cents / 100).toLocaleString("en-US")}` : null,
    args.append_note ? "note added" : null,
  ].filter(Boolean);
  return {
    summary: `${clip(updated.entity_name, 28)}: ${changes.join(", ")}`,
    output: {
      deal_id: updated.id,
      entity_name: updated.entity_name,
      workspace_id: args.workspace_id,
      stage: { from: deal.stage, to: updated.stage },
      value_usd: updated.value_cents / 100,
      note_added: Boolean(args.append_note),
      outreach_steps_suppressed: suppressed,
    },
  };
}

// -----------------------------------------------------------------------------
// Centravity outreach (two-step)
// -----------------------------------------------------------------------------

async function sendApprovedOutreach({ admin }: Ctx, args: Args<"send_approved_outreach">): Promise<VoiceToolResponse> {
  const deal = await findDeal(admin, "centravity", args.deal_or_agency_search);
  const { data: rows, error } = await admin
    .from("outreach_emails")
    .select("task_id")
    .eq("deal_id", deal.id)
    .not("task_id", "is", null)
    .order("updated_at", { ascending: false })
    .limit(1);
  if (error) throw new StrattError("outreach_lookup_failed", error.message, 500);
  const taskId = rows[0]?.task_id;
  if (!taskId) throw new StrattError("outreach_missing", `${deal.entity_name} has no drafted outreach sequence yet.`, 404);

  const prepared = await prepareOutreachStep(admin, { taskId, stepNumber: args.step_number });
  const { row, step, subject, text, transport, dryRun, usage, env, capReached } = prepared;
  const autoSchedule = step === 1 && args.auto_schedule_followups === true;
  const scope = "send_approved_outreach";
  const payload = { deal_id: deal.id, task_id: taskId, row_id: row.id, step, subject, to: row.to_email, auto_schedule: autoSchedule };
  const delivery = dryRun
    ? "a dry run (nothing leaves the building)"
    : capReached
      ? `queued for the next weekday window, because today's ${env.dailyCap}-send warmup cap is used up`
      : `a real email through ${TRANSPORT_LABELS[transport]}`;
  const followups = autoSchedule ? " Steps 2 and 3 will auto-send 3 and 7 business days after Step 1 goes out, unless the deal moves on." : "";
  const readBack = `Sending ${STEP_LABELS[step]} to ${row.agency_name ?? deal.entity_name}, ${row.to_name ? `${row.to_name} at ` : ""}${row.to_email}. Subject: "${subject}". This is ${delivery}.${followups} Confirm?`;
  const details = {
    agency: row.agency_name ?? deal.entity_name,
    to_email: row.to_email,
    to_name: row.to_name,
    step_number: step,
    step_label: STEP_LABELS[step],
    subject,
    body_preview: clip(text, 400),
    transport,
    dry_run: dryRun,
    will_queue: capReached,
    auto_schedule_followups: autoSchedule,
    sent_today: usage.sent,
    daily_cap: env.dailyCap,
  };

  if (!args.confirmed) return preview(scope, payload, readBack, details);
  if (!verifyConfirmation(scope, payload, args.confirmation_token)) {
    return preview(scope, payload, readBack, details, "Missing or stale confirmation_token. Read this back and ask Layne again; nothing was sent.");
  }

  const result = await sendOutreachStep(admin, { taskId, stepNumber: step, autoScheduleFollowups: autoSchedule });
  return {
    summary: `${result.queued ? "queued" : result.dry_run ? "dry run" : "sent"} step ${result.step_number} → ${clip(row.to_email, 30)}`,
    output: { ...result, agency: row.agency_name ?? deal.entity_name },
  };
}

// -----------------------------------------------------------------------------
// Little Blueberry KDP
// -----------------------------------------------------------------------------

async function promoteToKdpStudio({ admin }: Ctx, args: Args<"promote_to_kdp_studio">): Promise<VoiceToolResponse> {
  let taskId: string;
  let title: string;
  if (UUID.test(args.task_id_or_title)) {
    taskId = args.task_id_or_title;
    const { data } = await admin.from("task_queue").select("title").eq("id", taskId).maybeSingle();
    title = data?.title ?? "KDP pack";
  } else {
    const term = searchTerm(args.task_id_or_title);
    const { data, error } = await admin
      .from("task_queue")
      .select("id, title, status, updated_at")
      .eq("workspace_id", "little_blueberry")
      .eq("skill_name", KDP_SKILL)
      .ilike("title", `%${term}%`)
      .order("updated_at", { ascending: false })
      .limit(6);
    if (error) throw new StrattError("task_lookup_failed", error.message, 500);
    if (!data.length) throw new StrattError("task_not_found", `No Little Blueberry KDP pack mission matches "${term}".`, 404);
    const ready = data.filter((task) => task.status === "approved" || task.status === "awaiting_layne");
    const pick = data.length === 1 ? data[0] : ready.length === 1 ? ready[0] : null;
    if (!pick) {
      throw new StrattError(
        "task_ambiguous",
        `"${term}" matches ${data.length} KDP packs: ${data.map((task) => `${clip(task.title, 50)} (${task.status})`).join("; ")}. Ask which one.`,
        409,
      );
    }
    taskId = pick.id;
    title = pick.title;
  }

  const { project_id, created } = await createKdpProject(admin, { task_id: taskId });
  const { count } = await admin.from("kdp_book_plates").select("id", { count: "exact", head: true }).eq("project_id", project_id);
  return {
    summary: `${created ? "Book Studio project created" : "already in Book Studio"} - ${count ?? 0} plates`,
    output: { project_id, created, source_title: title, plates: count ?? 0, studio_path: `/kdp?project=${project_id}` },
  };
}

// -----------------------------------------------------------------------------
// Stoops Insurance reels -> Lorretta (two-step)
// -----------------------------------------------------------------------------

async function findRenderedReel(admin: Admin, query: string) {
  if (UUID.test(query)) return query;
  const term = searchTerm(query);
  if (term.length < 2) throw new StrattError("invalid_request", "Say a few words from the reel's title or on-screen hook.", 400);
  const { data, error } = await admin
    .from("task_queue")
    .select("id, title, status, draft_payload, updated_at")
    .eq("workspace_id", REEL_WORKSPACE)
    .eq("skill_name", REEL_SKILL_ID)
    .not("draft_payload->>heygen_video_url", "is", null)
    .or(`title.ilike.*${term}*,draft_payload->>on_screen_caption_hook.ilike.*${term}*,draft_payload->>hook_first_3s.ilike.*${term}*`)
    .order("updated_at", { ascending: false })
    .limit(6);
  if (error) throw new StrattError("task_lookup_failed", error.message, 500);
  if (!data.length) throw new StrattError("task_not_found", `No rendered Stoops Insurance reel matches "${term}".`, 404);
  const ready = data.filter((task) => task.status === "approved" || task.status === "awaiting_layne");
  const pick = data.length === 1 ? data[0] : ready.length === 1 ? ready[0] : null;
  if (!pick) {
    const label = (task: (typeof data)[number]) => {
      const draft = parseReelDraft(task.draft_payload);
      return draft ? reelTitle(draft) : clip(task.title, 50);
    };
    throw new StrattError(
      "task_ambiguous",
      `"${term}" matches ${data.length} rendered reels: ${data.map((task) => `${label(task)} (${task.status})`).join("; ")}. Ask which one.`,
      409,
    );
  }
  return pick.id;
}

async function sendReelToLorretta({ admin }: Ctx, args: Args<"send_reel_to_lorretta">): Promise<VoiceToolResponse> {
  const taskId = await findRenderedReel(admin, args.task_id_or_search);
  const preferClean = args.prefer_clean_video ?? false;
  const { packet, handoff, config } = await prepareLorrettaHandoff(admin, { taskId, preferClean });
  const cut = packet.captioned_only ? "captioned" : "clean";
  const live = config.make_configured;
  const resend = live && handoff.status === "sent";

  const scope = "send_reel_to_lorretta";
  const payload = { task_id: taskId, cut, video_url: packet.video_url_to_archive, live, resend };
  const cutPhrase =
    cut === "captioned"
      ? "the captioned cut with burned-in subtitles"
      : preferClean
        ? "the clean cut without subtitles"
        : "the clean cut, because no captioned version was rendered";
  const readBack = [
    `Sending "${packet.title}" to Lorretta for Google Drive and Trello: ${cutPhrase}.`,
    resend ? `It already went to her${handoff.sentAt ? ` on ${handoff.sentAt.slice(0, 10)}` : ""}, so this makes a second Drive file and card.` : "",
    live ? "" : "Make.com is not connected yet, so this is a dry run and nothing leaves STRATT.",
    "Confirm?",
  ]
    .filter(Boolean)
    .join(" ");
  const details = {
    title: packet.title,
    filename: packet.filename_slug,
    cut,
    captioned_available: Boolean(packet.captioned_video_url),
    mode: live ? "live" : "dry_run",
    previously_sent_at: handoff.sentAt,
    video_link_expires_at: packet.video_url_expires_at,
  };

  if (!args.confirmed) return preview(scope, payload, readBack, details);
  if (!verifyConfirmation(scope, payload, args.confirmation_token)) {
    return preview(scope, payload, readBack, details, "Missing or stale confirmation_token. Read this back and ask Layne again; nothing was sent.");
  }

  const result = await sendLorrettaHandoff(admin, { taskId, preferClean, resend });
  const linked = [result.links.google_drive_video_url ? "Drive" : null, result.links.trello_card_url ? "Trello" : null].filter(Boolean);
  return {
    summary:
      result.mode === "dry_run"
        ? `dry run: ${clip(packet.title, 40)}`
        : `sent to Lorretta${linked.length ? ` (${linked.join(" + ")})` : ", links pending"}`,
    output: {
      mode: result.mode,
      title: packet.title,
      cut,
      filename: packet.filename_slug,
      task_status: result.task_status,
      links: result.links,
      awaiting_links: result.awaiting_links,
    },
  };
}

// -----------------------------------------------------------------------------
// Executive Google Doc sync
// -----------------------------------------------------------------------------

async function syncExecutiveDoc({ admin }: Ctx, args: Args<"sync_executive_doc">): Promise<VoiceToolResponse> {
  const result = await runDocSync(admin, { trigger: "voice_call", force: args.force ?? false });
  const summary =
    result.status === "sent"
      ? "Google Doc synced"
      : result.status === "skipped_unchanged"
        ? "doc unchanged, skipped"
        : "doc sync dry run";
  return {
    summary,
    output: {
      status: result.status,
      skipped: result.skipped,
      reason: result.reason,
      doc_url: result.doc_url,
      counts: result.summary_counts,
      note:
        result.status === "skipped_unchanged"
          ? "Nothing changed since the last sync. Call again with force true only if Layne wants a fresh entry anyway."
          : result.status === "dry_run"
            ? "Make.com is not connected yet, so nothing left STRATT. The entry was built and logged."
            : "A new entry is at the top of the Google Doc.",
    },
  };
}

// -----------------------------------------------------------------------------

const HANDLERS: { [T in ServerToolName]: (ctx: Ctx, args: Args<T>) => Promise<VoiceToolResponse> } = {
  remember_executive_note: rememberExecutiveNote,
  search_stratt_memory: searchStrattMemory,
  update_agent_profile: updateAgentProfile,
  update_brand_wiki: updateBrandWiki,
  manage_pipeline_deal: managePipelineDeal,
  send_approved_outreach: sendApprovedOutreach,
  promote_to_kdp_studio: promoteToKdpStudio,
  send_reel_to_lorretta: sendReelToLorretta,
  sync_executive_doc: syncExecutiveDoc,
};

/** Validates model-supplied args server-side and runs the tool. Throws StrattError for API-shaped failures. */
export async function executeServerTool(name: ServerToolName, rawArgs: unknown, ctx: Ctx): Promise<VoiceToolResponse> {
  const parsed = liveToolArgs[name].safeParse(rawArgs ?? {});
  if (!parsed.success) throw new StrattError("invalid_request", z.prettifyError(parsed.error), 400);
  const handler = HANDLERS[name] as (ctx: Ctx, args: unknown) => Promise<VoiceToolResponse>;
  return handler(ctx, parsed.data);
}
