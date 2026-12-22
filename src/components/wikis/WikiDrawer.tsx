"use client";

import { useState } from "react";
import { BookMarked, Eye, Loader2, PencilLine, RotateCcw, Save } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { Markdown } from "@/components/ui/Markdown";
import { useToast } from "@/components/ui/Toast";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { timeAgo } from "@/lib/format";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { WORKSPACES, WORKSPACE_ORDER, type WorkspaceSlug } from "@/lib/workspaces";
import type { Tables } from "@/types/database";

type Wiki = Tables<"brand_wikis">;

export function WikiDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <WikiPanel onClose={onClose} /> : null;
}

function WikiPanel({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { rows, loading, error, patchLocal, upsertLocal } = useRealtimeTable("brand_wikis", {
    orderBy: "slug",
    ascending: true,
  });
  const [vault, setVault] = useState<WorkspaceSlug>("centravity");
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<"edit" | "preview">("preview");
  const [busy, setBusy] = useState<"save" | "reset" | "toggle" | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const workspace = WORKSPACES[vault];
  const docs = rows.filter((row) => row.workspace_id === vault);
  const doc = docs.find((row) => row.slug === selectedSlug) ?? docs[0];
  const text = doc ? (drafts[doc.id] ?? doc.content_md) : "";
  const dirty = Boolean(doc && drafts[doc.id] !== undefined && drafts[doc.id] !== doc.content_md);

  function clearDraft(id: string) {
    setDrafts((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  async function save() {
    if (!doc || !dirty) return;
    setBusy("save");
    const { data, error: saveError } = await getSupabaseBrowserClient()
      .from("brand_wikis")
      .update({ content_md: text })
      .eq("id", doc.id)
      .select()
      .single();
    setBusy(null);
    if (saveError) {
      toast({ kind: "error", title: "Wiki save failed", body: saveError.message });
      return;
    }
    patchLocal(doc.id, data);
    clearDraft(doc.id);
    toast({ kind: "success", title: `${workspace.label} wiki saved`, body: "Supervisors and Critics use it on the next mission." });
  }

  async function toggleActive(wiki: Wiki) {
    setBusy("toggle");
    const { data, error: toggleError } = await getSupabaseBrowserClient()
      .from("brand_wikis")
      .update({ is_active: !wiki.is_active })
      .eq("id", wiki.id)
      .select()
      .single();
    setBusy(null);
    if (toggleError) toast({ kind: "error", title: "Update failed", body: toggleError.message });
    else patchLocal(wiki.id, data);
  }

  async function reset() {
    if (!doc) return;
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    setBusy("reset");
    const result = await callStratt<{ wikis: Wiki[] }>("/api/stratt/wikis/reset", { workspace_id: vault, slug: doc.slug });
    setBusy(null);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Reset failed"), body: result.message });
      return;
    }
    result.data.wikis.forEach(upsertLocal);
    clearDraft(doc.id);
    toast({ kind: "info", title: "Restored repo default", body: `wiki/${vault}/${doc.slug}.md` });
  }

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      accent={workspace.accent}
      title="Venture Brand Wikis"
      subtitle="Injected into every Supervisor draft and Critic review for the vault"
      footer={
        doc && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={reset}
              onBlur={() => setConfirmReset(false)}
              disabled={busy !== null}
              className={`flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-xs transition disabled:opacity-40 sm:min-h-0 sm:py-2 ${
                confirmReset
                  ? "border-signal-crimson/60 text-signal-crimson hover:bg-signal-crimson/10"
                  : "border-line text-ink-dim hover:text-ink"
              }`}
            >
              {busy === "reset" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
              {confirmReset ? "Tap again to overwrite" : "Reset to Repo Default"}
            </button>
            {dirty && <span className="font-mono text-[10px] text-signal-gold">unsaved edits</span>}
            <button
              type="button"
              onClick={save}
              disabled={!dirty || busy !== null}
              className="ml-auto flex min-h-11 items-center gap-1.5 rounded-md bg-signal-emerald px-3 text-xs font-semibold text-obsidian transition hover:bg-signal-emerald/90 disabled:opacity-40 sm:min-h-0 sm:py-2"
            >
              {busy === "save" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save
            </button>
          </div>
        )
      }
    >
      <div className="no-scrollbar -mx-1 mb-3 flex gap-1 overflow-x-auto px-1">
        {WORKSPACE_ORDER.map((slug) => {
          const config = WORKSPACES[slug];
          const selected = slug === vault;
          return (
            <button
              key={slug}
              type="button"
              onClick={() => {
                setVault(slug);
                setSelectedSlug(null);
                setConfirmReset(false);
              }}
              className={`flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 text-xs transition sm:min-h-0 sm:py-1.5 ${
                selected ? "bg-panel-raised text-ink" : "text-ink-dim hover:text-ink"
              }`}
              style={selected ? { boxShadow: `inset 0 -2px 0 ${config.accent}` } : undefined}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: config.accent }} />
              {config.label}
            </button>
          );
        })}
      </div>

      {loading && <p className="text-xs text-ink-faint">Loading wikis...</p>}
      {error && <p className="text-xs text-signal-crimson">{error}</p>}
      {!loading && !doc && (
        <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-xs text-ink-faint">
          No wiki pages for {workspace.label}. Supervisors fall back to <code>{`wiki/${vault}/*.md`}</code> in the repo.
        </p>
      )}

      {doc && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {docs.length > 1 ? (
              <select
                value={doc.slug}
                onChange={(event) => setSelectedSlug(event.target.value)}
                className="min-h-11 rounded-md border border-line bg-panel px-2 text-xs text-ink outline-none sm:min-h-0 sm:py-1.5"
                aria-label="Wiki page"
              >
                {docs.map((row) => (
                  <option key={row.id} value={row.slug}>
                    {row.title}
                  </option>
                ))}
              </select>
            ) : (
              <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
                <BookMarked className="h-4 w-4" style={{ color: workspace.accent }} />
                {doc.title}
              </span>
            )}
            <span className="font-mono text-[10px] text-ink-faint">
              {doc.slug}.md · edited {timeAgo(doc.updated_at)}
            </span>
            <div className="ml-auto flex items-center gap-1">
              <button
                type="button"
                onClick={() => toggleActive(doc)}
                disabled={busy !== null}
                title="Inactive pages are not injected into prompts"
                className={`min-h-11 rounded-md border px-2.5 font-mono text-[10px] uppercase tracking-wider transition sm:min-h-0 sm:py-1 ${
                  doc.is_active ? "border-signal-emerald/40 text-signal-emerald" : "border-line text-ink-faint"
                }`}
              >
                {doc.is_active ? "Injected" : "Paused"}
              </button>
              <div className="flex rounded-md border border-line p-0.5">
                {(["preview", "edit"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setMode(option)}
                    aria-label={option === "edit" ? "Edit Markdown" : "Preview"}
                    className={`flex h-10 w-10 items-center justify-center rounded sm:h-7 sm:w-7 ${
                      mode === option ? "bg-panel-raised text-ink" : "text-ink-faint hover:text-ink"
                    }`}
                  >
                    {option === "edit" ? <PencilLine className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {mode === "edit" ? (
            <textarea
              value={text}
              onChange={(event) => setDrafts((current) => ({ ...current, [doc.id]: event.target.value }))}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "s") {
                  event.preventDefault();
                  void save();
                }
              }}
              spellCheck
              rows={24}
              className="min-h-[50dvh] w-full resize-y rounded-md border border-line bg-obsidian p-3 font-mono text-xs leading-relaxed text-ink outline-none focus:border-signal-cyan/50 focus:ring-2 focus:ring-signal-cyan/15"
            />
          ) : (
            <div className="rounded-lg border border-line bg-obsidian/40 p-4">
              <Markdown source={text} />
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
