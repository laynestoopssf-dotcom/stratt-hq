"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Wrench,
  X,
} from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { Badge } from "@/components/ui/Badge";
import { CopyButton } from "@/components/ui/CopyButton";
import { useToast } from "@/components/ui/Toast";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { timeAgo } from "@/lib/format";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import type { DocSyncResult, DocSyncState, DocSyncStatus } from "@/lib/stratt/doc-sync-shared";
import {
  MEMORY_CATEGORIES,
  type MemoryCategory,
  type MemorySearchHit,
  type MemorySearchResponse,
  type MemoryWrite,
} from "@/lib/memory/shared";
import { WORKSPACES, WORKSPACE_ORDER, type WorkspaceSlug } from "@/lib/workspaces";
import type { Tables } from "@/types/database";

const ACCENT = "#6366f1";
const CALL_COLUMNS =
  "id, session_key, voice_name, started_at, ended_at, duration_seconds, workspaces_touched, tool_actions, summary_bullets, decisions, follow_ups, summary_text, transcript_excerpt, created_at, updated_at";
const MEMORY_COLUMNS = "id, workspace_id, category, memory_key, content, is_pinned, is_active, source, created_at, updated_at";

const CATEGORY_COLORS: Record<MemoryCategory, string> = {
  directive: "#10b981",
  preference: "#06b6d4",
  decision: "#f59e0b",
  roster: "#a78bfa",
  context: "#8b98b0",
};

const INPUT =
  "min-h-11 rounded-md border border-line bg-obsidian/60 px-2.5 text-base text-ink outline-none placeholder:text-ink-faint focus:border-signal-indigo/60 md:min-h-0 md:py-1.5 md:text-xs";
const SMALL_BUTTON =
  "flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md text-[11px] text-ink-dim transition hover:bg-panel-raised hover:text-ink disabled:opacity-50 md:min-h-0 md:min-w-0 md:px-1.5 md:py-1";

const stamp = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
const scopeLabel = (workspaceId: WorkspaceSlug | null) => (workspaceId ? WORKSPACES[workspaceId].label : "All ventures");
const scopeColor = (workspaceId: WorkspaceSlug | null) => (workspaceId ? WORKSPACES[workspaceId].accent : "#8b98b0");

function formatDuration(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

type ToolAction = { name: string; status: string; summary?: string };
const toolActions = (value: unknown): ToolAction[] =>
  Array.isArray(value) ? value.filter((item): item is ToolAction => !!item && typeof item === "object" && "name" in item) : [];

// -----------------------------------------------------------------------------
// Call digests
// -----------------------------------------------------------------------------

function CallDigestCard({ log }: { log: Tables<"voice_call_logs"> }) {
  const bullets = strings(log.summary_bullets);
  const decisions = strings(log.decisions);
  const followUps = strings(log.follow_ups);
  const tools = toolActions(log.tool_actions);

  return (
    <article className="rounded-lg border border-line bg-panel-raised/50 px-3.5 py-3">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-medium text-ink">{stamp.format(new Date(log.started_at))}</span>
        <span className="font-mono text-[10px] text-ink-faint">
          {formatDuration(log.duration_seconds)}
          {log.voice_name ? ` · ${log.voice_name}` : ""}
        </span>
        <span className="ml-auto flex flex-wrap gap-1">
          {log.workspaces_touched.map((slug) => (
            <Badge key={slug} color={WORKSPACES[slug].accent}>
              {WORKSPACES[slug].shortLabel}
            </Badge>
          ))}
        </span>
      </header>

      {bullets.length ? (
        <ul className="mt-2 space-y-1 text-xs leading-relaxed text-ink-dim">
          {bullets.map((bullet, index) => (
            <li key={index} className="flex gap-2">
              <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-signal-indigo" />
              {bullet}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-ink-faint">Transcript saved without a summary.</p>
      )}

      {decisions.length > 0 && (
        <div className="mt-2">
          <p className="font-mono text-[9px] uppercase tracking-wider text-signal-gold">Decisions</p>
          <ul className="mt-0.5 space-y-0.5 text-xs text-ink">
            {decisions.map((decision, index) => (
              <li key={index}>{decision}</li>
            ))}
          </ul>
        </div>
      )}
      {followUps.length > 0 && (
        <div className="mt-2">
          <p className="font-mono text-[9px] uppercase tracking-wider text-signal-cyan">Follow-ups</p>
          <ul className="mt-0.5 space-y-0.5 text-xs text-ink-dim">
            {followUps.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {tools.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {tools.map((tool, index) => (
            <span
              key={index}
              title={tool.summary}
              className="inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px]"
              style={{
                color: tool.status === "error" ? "#ef4444" : "#10b981",
                borderColor: tool.status === "error" ? "#ef444455" : "#10b98155",
              }}
            >
              <Wrench className="h-2.5 w-2.5" />
              {tool.name}
            </span>
          ))}
        </div>
      )}

      {log.transcript_excerpt && (
        <details className="group mt-2">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-[11px] text-ink-faint hover:text-ink-dim md:min-h-0">
            <ChevronDown className="h-3 w-3 transition group-open:rotate-180" />
            Transcript
          </summary>
          <pre className="mt-1 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-md border border-line bg-obsidian/60 p-2.5 font-sans text-[11px] leading-relaxed text-ink-dim">
            {log.transcript_excerpt}
          </pre>
        </details>
      )}
    </article>
  );
}

function CallDigests() {
  const { rows, loading, error } = useRealtimeTable("voice_call_logs", {
    orderBy: "started_at",
    columns: CALL_COLUMNS,
    limit: 60,
  });
  const sorted = useMemo(() => [...rows].sort((a, b) => b.started_at.localeCompare(a.started_at)), [rows]);

  if (loading) return <p className="text-xs text-ink-faint">Loading call digests...</p>;
  if (error) return <p className="text-xs text-signal-crimson">{error}</p>;
  if (!sorted.length) {
    return (
      <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-xs text-ink-faint">
        No calls yet. Every Boardroom Call is digested here automatically when it ends.
      </p>
    );
  }
  return (
    <div className="space-y-2.5">
      {sorted.map((log) => (
        <CallDigestCard key={log.id} log={log} />
      ))}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Standing memory
// -----------------------------------------------------------------------------

function ScopeSelect({ value, onChange, disabled }: { value: WorkspaceSlug | null; onChange: (next: WorkspaceSlug | null) => void; disabled?: boolean }) {
  return (
    <select
      value={value ?? ""}
      disabled={disabled}
      onChange={(event) => onChange((event.target.value || null) as WorkspaceSlug | null)}
      aria-label="Scope"
      className={`${INPUT} min-w-0`}
    >
      <option value="">All ventures</option>
      {WORKSPACE_ORDER.map((slug) => (
        <option key={slug} value={slug}>
          {WORKSPACES[slug].label}
        </option>
      ))}
    </select>
  );
}

function CategorySelect({ value, onChange, disabled }: { value: MemoryCategory; onChange: (next: MemoryCategory) => void; disabled?: boolean }) {
  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value as MemoryCategory)}
      aria-label="Category"
      className={`${INPUT} min-w-0 capitalize`}
    >
      {MEMORY_CATEGORIES.map((category) => (
        <option key={category} value={category}>
          {category}
        </option>
      ))}
    </select>
  );
}

function RecallSearch() {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; data: MemorySearchResponse } | null>(null);
  const [searching, setSearching] = useState(false);
  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      const response = await callStratt<MemorySearchResponse>(`/api/stratt/memory?q=${encodeURIComponent(trimmed)}`);
      if (cancelled) return;
      setSearching(false);
      if (response.ok) setResult({ query: trimmed, data: response.data });
      else toast({ kind: "error", title: strattErrorTitle(response.code, "Recall search failed"), body: response.message });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, toast]);

  const visible = trimmed.length >= 2 ? result : null;

  return (
    <section className="rounded-lg border border-signal-indigo/30 bg-signal-indigo/5 p-3">
      <label className="flex items-center gap-2">
        {searching ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-signal-indigo" /> : <Search className="h-4 w-4 shrink-0 text-signal-indigo" />}
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Hybrid Recall Search: meaning or exact terms..."
          aria-label="Hybrid Recall Search"
          maxLength={500}
          className={`${INPUT} w-full`}
        />
        {query && (
          <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className={SMALL_BUTTON}>
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </label>
      {visible && (
        <div className="mt-2.5 space-y-1.5">
          <p className="font-mono text-[9px] uppercase tracking-wider text-ink-faint">
            {visible.data.hits.length} hits ·{" "}
            {visible.data.semantic ? "semantic + full-text, reciprocal rank fusion" : "full-text only (embedding unavailable)"}
          </p>
          {visible.data.hits.map((hit) => (
            <RecallHit key={`${hit.source_type}:${hit.record_id}`} hit={hit} />
          ))}
        </div>
      )}
    </section>
  );
}

function RecallHit({ hit }: { hit: MemorySearchHit }) {
  const isMemory = hit.source_type === "memory";
  return (
    <div className="rounded-md border border-line bg-obsidian/50 px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-1">
        <Badge color={isMemory ? "#10b981" : ACCENT}>{isMemory ? "memory" : "call"}</Badge>
        <Badge color={scopeColor(hit.workspace_id)}>{scopeLabel(hit.workspace_id)}</Badge>
        <span className="text-[11px] text-ink-dim">{hit.title_or_category}</span>
        <span className="ml-auto flex gap-1 font-mono text-[9px] text-ink-faint">
          {hit.semantic_rank !== null && <span title="Semantic (cosine) rank">sem #{hit.semantic_rank}</span>}
          {hit.keyword_rank !== null && <span title="Full-text rank">kw #{hit.keyword_rank}</span>}
          <span title="RRF score">{hit.rrf_score.toFixed(4)}</span>
        </span>
      </div>
      <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-ink">{hit.snippet}</p>
    </div>
  );
}

function AddMemory({ onSaved }: { onSaved: () => void }) {
  const toast = useToast();
  const [content, setContent] = useState("");
  const [category, setCategory] = useState<MemoryCategory>("directive");
  const [scope, setScope] = useState<WorkspaceSlug | null>(null);
  const [pinned, setPinned] = useState(true);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (content.trim().length < 3) return;
    setSaving(true);
    const body: MemoryWrite = { content: content.trim(), category, workspace_id: scope, is_pinned: pinned };
    const result = await callStratt<{ created: boolean; embedded: boolean }>("/api/stratt/memory", body);
    setSaving(false);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Memory not saved"), body: result.message });
      return;
    }
    toast({
      kind: "success",
      title: result.data.created ? "Memory saved" : "Memory refreshed",
      body: result.data.embedded ? "Indexed for semantic recall." : "Saved; semantic index unavailable, full-text still works.",
    });
    setContent("");
    onSaved();
  }

  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg border border-line bg-panel-raised/40 p-3">
      <textarea
        value={content}
        onChange={(event) => setContent(event.target.value)}
        rows={2}
        maxLength={2000}
        disabled={saving}
        placeholder='e.g. "Centravity Beta 2.0 Round 2: first 60 days free, then $75/mo locked in for life."'
        aria-label="New standing memory"
        className={`${INPUT} w-full resize-none py-2`}
      />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_auto_auto]">
        <CategorySelect value={category} onChange={setCategory} disabled={saving} />
        <ScopeSelect value={scope} onChange={setScope} disabled={saving} />
        <label className="flex min-h-11 items-center gap-1.5 text-[11px] text-ink-dim md:min-h-0">
          <input type="checkbox" checked={pinned} onChange={(event) => setPinned(event.target.checked)} className="h-4 w-4 accent-signal-indigo" />
          Pin to every call
        </label>
        <button
          type="submit"
          disabled={saving || content.trim().length < 3}
          className="flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-signal-indigo px-3 text-xs font-semibold text-white transition disabled:opacity-50 md:min-h-0 md:py-1.5"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          Remember
        </button>
      </div>
    </form>
  );
}

function MemoryRow({ memory }: { memory: Tables<"stratt_memories"> }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(memory.content);
  const [scope, setScope] = useState<WorkspaceSlug | null>(memory.workspace_id);
  const [category, setCategory] = useState<MemoryCategory>(memory.category as MemoryCategory);
  const [busy, setBusy] = useState(false);

  async function patch(fields: Record<string, unknown>, success?: string) {
    setBusy(true);
    const result = await callStratt("/api/stratt/memory", { id: memory.id, ...fields }, "PATCH");
    setBusy(false);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Memory update failed"), body: result.message });
      return false;
    }
    if (success) toast({ kind: "success", title: success });
    return true;
  }

  async function saveEdit() {
    if (await patch({ content: draft.trim(), workspace_id: scope, category }, "Memory updated")) setEditing(false);
  }

  const color = CATEGORY_COLORS[memory.category as MemoryCategory] ?? "#8b98b0";
  return (
    <li className={`rounded-lg border bg-panel-raised/40 px-3 py-2.5 ${memory.is_active ? "border-line" : "border-dashed border-line opacity-60"}`}>
      <div className="flex flex-wrap items-center gap-1">
        <Badge color={color}>{memory.category}</Badge>
        <Badge color={scopeColor(memory.workspace_id)}>{scopeLabel(memory.workspace_id)}</Badge>
        {memory.memory_key && <code className="font-mono text-[10px] text-ink-faint">{memory.memory_key}</code>}
        <span className="ml-auto flex items-center">
          {memory.is_active && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void patch({ is_pinned: !memory.is_pinned })}
                aria-label={memory.is_pinned ? "Unpin" : "Pin"}
                title={memory.is_pinned ? "Pinned: preloads into every call" : "Not preloaded; still searchable"}
                className={`${SMALL_BUTTON} ${memory.is_pinned ? "text-signal-gold" : ""}`}
              >
                {memory.is_pinned ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
              </button>
              <button type="button" disabled={busy} onClick={() => setEditing((value) => !value)} aria-label="Edit" className={SMALL_BUTTON}>
                <Pencil className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void patch({ is_active: !memory.is_active }, memory.is_active ? "Memory archived" : "Memory restored")}
            aria-label={memory.is_active ? "Archive" : "Restore"}
            className={SMALL_BUTTON}
          >
            {memory.is_active ? <Archive className="h-3.5 w-3.5" /> : <ArchiveRestore className="h-3.5 w-3.5" />}
          </button>
        </span>
      </div>
      {editing ? (
        <div className="mt-2 space-y-2">
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={3}
            maxLength={2000}
            aria-label="Memory content"
            className={`${INPUT} w-full resize-none py-2`}
          />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_auto_auto]">
            <CategorySelect value={category} onChange={setCategory} disabled={busy} />
            <ScopeSelect value={scope} onChange={setScope} disabled={busy} />
            <button type="button" onClick={() => setEditing(false)} className={`${SMALL_BUTTON} border border-line`}>
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || draft.trim().length < 3}
              onClick={() => void saveEdit()}
              className="flex min-h-11 items-center justify-center gap-1 rounded-md bg-signal-indigo px-3 text-xs font-semibold text-white disabled:opacity-50 md:min-h-0 md:py-1"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Save
            </button>
          </div>
        </div>
      ) : (
        <p className="mt-1.5 text-xs leading-relaxed text-ink">{memory.content}</p>
      )}
      <p className="mt-1 font-mono text-[9px] text-ink-faint">
        {memory.source.replace("_", " ")} · {day.format(new Date(memory.updated_at))}
      </p>
    </li>
  );
}

function StandingMemory() {
  const { rows, loading, error } = useRealtimeTable("stratt_memories", { orderBy: "updated_at", columns: MEMORY_COLUMNS });
  const [showArchived, setShowArchived] = useState(false);
  const [adding, setAdding] = useState(false);

  const active = rows
    .filter((row) => row.is_active)
    .sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned) || b.updated_at.localeCompare(a.updated_at));
  const archived = rows.filter((row) => !row.is_active);
  const pinned = active.filter((row) => row.is_pinned).length;

  return (
    <div className="space-y-3">
      <RecallSearch />
      <div className="flex items-center gap-2">
        <p className="font-mono text-[10px] uppercase tracking-wider text-ink-faint">
          {active.length} active · {pinned} pinned{pinned > 25 ? " (25 newest preload)" : ""}
        </p>
        <button
          type="button"
          onClick={() => setAdding((value) => !value)}
          className="ml-auto flex min-h-11 items-center gap-1 rounded-md border border-signal-indigo/40 px-2.5 text-xs text-signal-indigo transition hover:bg-signal-indigo/10 md:min-h-0 md:py-1"
        >
          {adding ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {adding ? "Close" : "Add memory"}
        </button>
      </div>
      {adding && <AddMemory onSaved={() => setAdding(false)} />}
      {loading && <p className="text-xs text-ink-faint">Loading memory...</p>}
      {error && <p className="text-xs text-signal-crimson">{error}</p>}
      {!loading && !active.length && (
        <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-xs text-ink-faint">
          Nothing remembered yet. Tell Stratt &quot;remember...&quot; on a call, or add one here.
        </p>
      )}
      <ul className="space-y-2">
        {active.map((memory) => (
          <MemoryRow key={memory.id} memory={memory} />
        ))}
      </ul>
      {archived.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowArchived((value) => !value)}
            className="flex min-h-11 items-center gap-1 text-[11px] text-ink-faint hover:text-ink-dim md:min-h-0"
          >
            <ChevronDown className={`h-3 w-3 transition ${showArchived ? "rotate-180" : ""}`} />
            {archived.length} archived
          </button>
          {showArchived && (
            <ul className="mt-2 space-y-2">
              {archived.map((memory) => (
                <MemoryRow key={memory.id} memory={memory} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Chat Stratt Google Doc sync
// -----------------------------------------------------------------------------

const SYNC_STATUS_LABELS: Record<DocSyncStatus, string> = {
  sent: "sent",
  dry_run: "dry run",
  skipped_unchanged: "unchanged, skipped",
  failed: "failed",
};

function DocSyncBar() {
  const toast = useToast();
  const [state, setState] = useState<DocSyncState | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [, setTick] = useState(0);

  const load = useCallback(async () => {
    const result = await callStratt<DocSyncState>("/api/stratt/doc-sync");
    if (result.ok) setState(result.data);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void callStratt<DocSyncState>("/api/stratt/doc-sync").then((result) => {
      if (!cancelled && result.ok) setState(result.data);
    });
    const timer = window.setInterval(() => setTick((value) => value + 1), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  async function sync(force: boolean) {
    setBusy(true);
    const result = await callStratt<DocSyncResult>("/api/stratt/doc-sync", { force });
    setBusy(false);
    void load();
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Doc sync failed"), body: result.message });
      return;
    }
    const data = result.data;
    setSkipped(data.skipped);
    if (data.sync_entry_text) setPreview(data.sync_entry_text);
    if (data.status === "sent") {
      toast({
        kind: "success",
        title: "Google Doc synced",
        body: data.ignored_doc_url ? "New entry is at the top. Make.com returned a non-Google-Docs link, so it was ignored." : "New entry is at the top of the doc.",
      });
    } else if (data.status === "skipped_unchanged") {
      toast({ kind: "info", title: "Nothing changed", body: "Same as the last sync, so Make.com was not called. Force a new entry if you want one anyway." });
    } else {
      toast({ kind: "info", title: "Dry run logged", body: data.reason === "requested" ? "Preview below; nothing left STRATT." : "Make.com is not connected yet. Preview below." });
    }
  }

  const live = Boolean(state?.make_configured);
  const last = state?.last ?? null;
  return (
    <section className="mb-4 rounded-lg border border-signal-indigo/30 bg-signal-indigo/5 p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <FileText className="h-4 w-4 text-signal-indigo" />
        <span className="text-xs font-medium text-ink">Chat Stratt Google Doc</span>
        <Badge color={state?.last_sent_at ? "#10b981" : "#8b98b0"}>
          {state?.last_sent_at ? `Last synced ${timeAgo(state.last_sent_at)}` : "Never synced"}
        </Badge>
        {state && <Badge color={live ? "#10b981" : "#f59e0b"}>{live ? "make.com live" : state.webhook_invalid ? "webhook url invalid" : "dry run mode"}</Badge>}
      </div>
      {last && (
        <p className="mt-1 font-mono text-[10px] text-ink-faint">
          Last attempt: {SYNC_STATUS_LABELS[last.status]} · {last.trigger_source.replace("_", " ")} · {timeAgo(last.created_at)}
          {last.status === "failed" && last.error_message ? ` · ${last.error_message}` : ""}
        </p>
      )}
      <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <button
          type="button"
          disabled={busy || !state}
          onClick={() => void sync(false)}
          className="flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-signal-indigo px-3 text-xs font-semibold text-white transition disabled:opacity-50 md:min-h-0 md:py-1.5"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {live ? "Sync Google Doc" : "Sync Google Doc (Dry Run)"}
        </button>
        {skipped && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void sync(true)}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-signal-indigo/40 px-3 text-xs text-signal-indigo transition hover:bg-signal-indigo/10 disabled:opacity-50 md:min-h-0 md:py-1.5"
          >
            Force new entry
          </button>
        )}
        {state?.doc_url && (
          <a
            href={state.doc_url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-line px-3 text-xs text-ink-dim transition hover:border-signal-indigo/40 hover:text-ink md:min-h-0 md:py-1.5"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open Sync Doc
          </a>
        )}
      </div>
      {preview && (
        <details className="group mt-2.5 rounded-md border border-line bg-obsidian/40 p-2">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-[11px] text-ink-dim md:min-h-0">
            <ChevronDown className="h-3 w-3 transition group-open:rotate-180" />
            Entry preview (what Make.com inserts at the top of the doc)
          </summary>
          <div className="mt-2 flex justify-end">
            <CopyButton value={preview} label="Copy entry" />
          </div>
          <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-ink-dim">{preview}</pre>
        </details>
      )}
    </section>
  );
}

// -----------------------------------------------------------------------------

export function MemoryDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<"calls" | "memory">("calls");

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width="lg"
      accent={ACCENT}
      title="Executive Memory"
      subtitle="Boardroom Call digests and standing memory, preloaded into every call"
    >
      {open && <DocSyncBar />}
      <div role="tablist" aria-label="Memory views" className="mb-4 grid grid-cols-2 gap-1 rounded-lg border border-line bg-obsidian/50 p-1">
        {(
          [
            ["calls", "Call Digests"],
            ["memory", "Standing Memory"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`min-h-11 rounded-md text-xs transition md:min-h-0 md:py-1.5 ${
              tab === key ? "bg-panel-raised font-medium text-ink" : "text-ink-dim hover:text-ink"
            }`}
            style={tab === key ? { boxShadow: `inset 0 -2px 0 ${ACCENT}` } : undefined}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "calls" ? <CallDigests /> : <StandingMemory />}
    </Drawer>
  );
}
