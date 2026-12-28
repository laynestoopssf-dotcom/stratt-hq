"use client";

import { useState } from "react";
import { Check, CheckSquare, ClipboardCopy, ExternalLink, FileCode2, Loader2, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useToast } from "@/components/ui/Toast";
import { HANDOFF_STATUSES, buildCursorCommand, type QSpecPatch } from "@/lib/qRelay";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import { WORKSPACES, humanize } from "@/lib/workspaces";
import { shortId, timeAgo } from "@/lib/format";
import type { Enums, Tables } from "@/types/database";

type Handoff = Tables<"dev_handoffs">;
type HandoffStatus = Enums<"handoff_status">;

export const HANDOFF_COLORS: Record<HandoffStatus, string> = {
  queued: "#8b98b0",
  in_progress: "#06b6d4",
  pr_open: "#f59e0b",
  merged: "#10b981",
};

const needsPr = (status: HandoffStatus) => status === "pr_open" || status === "merged";

export function HandoffCard({ handoff, onPatched }: { handoff: Handoff; onPatched: (row: Handoff) => void }) {
  const toast = useToast();
  const workspace = WORKSPACES[handoff.workspace_id];
  const [editing, setEditing] = useState<{ status: HandoffStatus; prUrl: string; summary: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const isRender = handoff.handoff_kind === "heygen_render";

  async function patch(body: Omit<QSpecPatch, "id">) {
    setSaving(true);
    const result = await callStratt<{ handoff: Handoff }>("/api/q-relay", { id: handoff.id, ...body }, "PATCH");
    setSaving(false);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Ticket update failed"), body: result.message });
      return false;
    }
    onPatched(result.data.handoff);
    toast({ kind: "success", title: `${handoff.spec_code} -> ${humanize(result.data.handoff.status)}` });
    return true;
  }

  function openEditor(status: HandoffStatus = handoff.status) {
    setEditing({ status, prUrl: handoff.pr_url ?? "", summary: handoff.diff_summary ?? "" });
  }

  function selectStatus(status: HandoffStatus) {
    if (status === handoff.status || saving) return;
    if (needsPr(status) && !handoff.pr_url) openEditor(status);
    else void patch({ status });
  }

  async function saveEditor() {
    if (!editing) return;
    const ok = await patch({
      status: editing.status,
      pr_url: editing.prUrl.trim() || null,
      diff_summary: editing.summary.trim() || null,
    });
    if (ok) setEditing(null);
  }

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(buildCursorCommand(handoff));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast({ kind: "info", title: "Cursor MCP command copied", body: `Paste into Cursor so Q picks up ${handoff.spec_code}.` });
    } catch {
      toast({ kind: "error", title: "Clipboard blocked", body: "Allow clipboard access for this site and retry." });
    }
  }

  return (
    <article className="rounded-lg border border-line bg-panel-raised/60 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <code className="font-mono text-sm font-semibold text-ink">{handoff.spec_code}</code>
        <Badge color={HANDOFF_COLORS[handoff.status]}>{humanize(handoff.status)}</Badge>
        <Badge color={workspace.accent}>{workspace.label}</Badge>
        {isRender && <Badge color="#a78bfa">HeyGen render</Badge>}
        {handoff.source_task_id && (
          <span className="font-mono text-[10px] text-ink-faint">from mission {shortId(handoff.source_task_id)}</span>
        )}
        <span className="ml-auto font-mono text-[10px] text-ink-faint">updated {timeAgo(handoff.updated_at)}</span>
      </div>

      {handoff.brief && <p className="mt-2 whitespace-pre-line text-xs text-ink-dim">{handoff.brief}</p>}

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div>
          <SectionLabel>Target files</SectionLabel>
          <ul className="space-y-1">
            {handoff.target_files.map((file) => (
              <li key={file} className="flex items-center gap-1.5 font-mono text-[11px] text-signal-cyan">
                <FileCode2 className="h-3 w-3 shrink-0" />
                <span className="truncate" title={file}>
                  {file}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <SectionLabel>Acceptance criteria</SectionLabel>
          <ul className="space-y-1">
            {handoff.acceptance_criteria.map((criterion) => (
              <li key={criterion} className="flex items-start gap-1.5 text-[11px] text-ink-dim">
                <CheckSquare
                  className={`mt-0.5 h-3 w-3 shrink-0 ${handoff.status === "merged" ? "text-signal-emerald" : "text-ink-faint"}`}
                />
                {criterion}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {(handoff.diff_summary || handoff.pr_url) && (
        <div className="mt-3 rounded-md border border-line bg-obsidian/60 p-2.5">
          {handoff.diff_summary && <p className="text-xs text-ink-dim">{handoff.diff_summary}</p>}
          {handoff.pr_url && (
            <a
              href={handoff.pr_url}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 text-xs text-signal-cyan hover:underline"
            >
              <ExternalLink className="h-3 w-3" />
              {isRender ? "Open rendered video" : "Open pull request"}
            </a>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={copyCommand}
          className="flex items-center gap-1.5 rounded-md border border-signal-cyan/40 px-2.5 py-1.5 text-[11px] font-medium text-signal-cyan transition hover:bg-signal-cyan/10"
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
          {isRender ? "Copy Render Command" : "Copy Cursor MCP Command"}
        </button>

        <div className="flex rounded-md border border-line p-0.5" role="group" aria-label="Ticket status">
          {HANDOFF_STATUSES.map((status) => {
            const active = status === handoff.status;
            return (
              <button
                key={status}
                type="button"
                disabled={saving}
                onClick={() => selectStatus(status)}
                className="rounded px-2 py-1 font-mono text-[10px] transition disabled:opacity-50"
                style={
                  active
                    ? { backgroundColor: `${HANDOFF_COLORS[status]}26`, color: HANDOFF_COLORS[status] }
                    : { color: "#8b98b0" }
                }
              >
                {humanize(status)}
              </button>
            );
          })}
        </div>

        {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-faint" />}
        <button
          type="button"
          onClick={() => (editing ? setEditing(null) : openEditor())}
          className="ml-auto flex items-center gap-1 rounded-md px-2 py-1.5 text-[11px] text-ink-faint transition hover:text-ink"
        >
          <Pencil className="h-3 w-3" />
          {editing ? "Cancel" : "PR + summary"}
        </button>
      </div>

      {editing && (
        <div className="mt-3 space-y-2 rounded-md border border-line bg-obsidian/60 p-3 animate-fade-in">
          <p className="font-mono text-[10px] uppercase tracking-wider text-ink-faint">
            Update to <span style={{ color: HANDOFF_COLORS[editing.status] }}>{humanize(editing.status)}</span>
            {needsPr(editing.status) && " (PR URL required)"}
          </p>
          <input
            value={editing.prUrl}
            onChange={(e) => setEditing({ ...editing, prUrl: e.target.value })}
            placeholder="https://github.com/owner/stratt-hq/pull/12"
            className="w-full rounded-md border border-line bg-panel px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-signal-cyan/50"
          />
          <textarea
            value={editing.summary}
            onChange={(e) => setEditing({ ...editing, summary: e.target.value })}
            placeholder="Diff summary: what changed and how it was verified"
            rows={3}
            className="w-full resize-y rounded-md border border-line bg-panel px-2.5 py-1.5 text-xs text-ink outline-none focus:border-signal-cyan/50"
          />
          <button
            type="button"
            disabled={saving || (needsPr(editing.status) && !editing.prUrl.trim())}
            onClick={saveEditor}
            className="rounded-md bg-signal-cyan px-3 py-1.5 text-xs font-semibold text-obsidian transition hover:bg-signal-cyan/90 disabled:opacity-40"
          >
            Save ticket
          </button>
        </div>
      )}
    </article>
  );
}
