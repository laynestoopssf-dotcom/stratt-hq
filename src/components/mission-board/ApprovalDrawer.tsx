"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, Save, ShieldCheck, ShieldQuestion, XCircle } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { Badge } from "@/components/ui/Badge";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useToast } from "@/components/ui/Toast";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { WORKSPACES, humanize } from "@/lib/workspaces";
import { shortId, timeAgo } from "@/lib/format";
import type { Json, Tables, TablesUpdate } from "@/types/database";
import { TASK_STATUS_COLORS } from "./taskStatus";

type ApprovalDrawerProps = {
  task: Tables<"task_queue"> | null;
  supervisorName: string | null;
  onClose: () => void;
  onPatched: (id: string, patch: Partial<Tables<"task_queue">>) => void;
};

type Action = "save" | "approve" | "reject" | null;

export function ApprovalDrawer({ task, supervisorName, onClose, onPatched }: ApprovalDrawerProps) {
  const toast = useToast();
  const [draftText, setDraftText] = useState<string | null>(null);
  const [pending, setPending] = useState<Action>(null);

  if (!task) return null;

  const workspace = WORKSPACES[task.workspace_id];
  const remoteText = JSON.stringify(task.draft_payload, null, 2);
  const editorText = draftText ?? remoteText;
  const dirty = draftText !== null && draftText !== remoteText;

  let parsedDraft: Json | null = null;
  let parseError: string | null = null;
  try {
    parsedDraft = JSON.parse(editorText) as Json;
  } catch (err) {
    parseError = err instanceof Error ? err.message : "Invalid JSON";
  }

  const closed = task.status === "approved" || task.status === "failed";
  const canApprove = task.critic_passed && !closed && !parseError;

  async function update(action: Exclude<Action, null>, patch: TablesUpdate<"task_queue">) {
    if (!task) return;
    setPending(action);
    const { data, error } = await getSupabaseBrowserClient()
      .from("task_queue")
      .update(patch)
      .eq("id", task.id)
      .select()
      .single();
    setPending(null);

    if (error) {
      toast({ kind: "error", title: "Update failed", body: error.message });
      return;
    }
    onPatched(task.id, data);
    setDraftText(null);
    toast({
      kind: action === "reject" ? "error" : "success",
      title:
        action === "approve" ? "Mission approved" : action === "reject" ? "Mission rejected" : "Draft saved",
      body: task.title,
    });
  }

  function handleClose() {
    setDraftText(null);
    onClose();
  }

  const draftPatch = dirty && parsedDraft !== null ? { draft_payload: parsedDraft } : {};

  return (
    <Drawer
      open
      onClose={handleClose}
      width="lg"
      accent={workspace.accent}
      title={task.title}
      subtitle={
        <div className="flex flex-wrap items-center gap-2">
          <Badge color={workspace.accent}>{workspace.label}</Badge>
          <Badge color={TASK_STATUS_COLORS[task.status]}>{humanize(task.status)}</Badge>
          <span className="font-mono text-[10px] text-ink-faint">{task.skill_name}</span>
        </div>
      }
      footer={
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!dirty || Boolean(parseError) || pending !== null}
            onClick={() => update("save", draftPatch)}
            className="flex items-center gap-1.5 rounded-md border border-line px-3 py-2 text-xs text-ink-dim transition hover:text-ink disabled:opacity-40"
          >
            {pending === "save" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save draft
          </button>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              disabled={closed || pending !== null}
              onClick={() => update("reject", { ...draftPatch, status: "failed" })}
              className="flex items-center gap-1.5 rounded-md border border-signal-crimson/50 px-3 py-2 text-xs font-medium text-signal-crimson transition hover:bg-signal-crimson/10 disabled:opacity-40"
            >
              {pending === "reject" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
              Reject
            </button>
            <button
              type="button"
              disabled={!canApprove || pending !== null}
              title={task.critic_passed ? undefined : "Critic gate: the QC Critic must pass this mission first"}
              onClick={() => update("approve", { ...draftPatch, status: "approved" })}
              className="flex items-center gap-1.5 rounded-md bg-signal-emerald px-3 py-2 text-xs font-semibold text-obsidian transition hover:bg-signal-emerald/90 disabled:opacity-40"
            >
              {pending === "approve" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              Approve
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        <section
          className={`rounded-lg border p-3 ${
            task.critic_passed ? "border-signal-emerald/40 bg-signal-emerald/5" : "border-line bg-panel-raised/50"
          }`}
        >
          <div className="flex items-center gap-2">
            {task.critic_passed ? (
              <ShieldCheck className="h-4 w-4 text-signal-emerald" />
            ) : (
              <ShieldQuestion className="h-4 w-4 text-ink-faint" />
            )}
            <span className="text-sm font-medium text-ink">Adversarial QC Critic</span>
            <Badge color={task.critic_passed ? "#10b981" : "#8b98b0"} solid={task.critic_passed}>
              {task.critic_passed ? "critic passed" : "not passed"}
            </Badge>
          </div>
          <p className="mt-2 text-xs text-ink-dim">
            {task.critic_notes ?? "No critic notes yet."}
          </p>
          {!task.critic_passed && !closed && (
            <p className="mt-2 text-[11px] text-ink-faint">
              Approval is locked until the Critic passes this mission (enforced in the database).
            </p>
          )}
        </section>

        <section>
          <div className="mb-2 flex items-center justify-between">
            <SectionLabel>Draft payload</SectionLabel>
            {dirty && <span className="font-mono text-[10px] text-signal-gold">unsaved edits</span>}
          </div>
          <textarea
            value={editorText}
            onChange={(e) => setDraftText(e.target.value)}
            spellCheck={false}
            disabled={closed}
            rows={14}
            className={`w-full resize-y rounded-md border bg-obsidian p-3 font-mono text-xs leading-relaxed text-ink outline-none focus:ring-2 disabled:opacity-60 ${
              parseError
                ? "border-signal-crimson/60 focus:ring-signal-crimson/20"
                : "border-line focus:border-signal-cyan/50 focus:ring-signal-cyan/15"
            }`}
          />
          {parseError && <p className="mt-1 text-[11px] text-signal-crimson">{parseError}</p>}
        </section>

        <section>
          <SectionLabel>Mission record</SectionLabel>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <dt className="text-ink-faint">Mission ID</dt>
            <dd className="font-mono text-ink-dim">{shortId(task.id)}</dd>
            <dt className="text-ink-faint">Supervisor</dt>
            <dd className="text-ink-dim">{supervisorName ?? shortId(task.supervisor_id)}</dd>
            <dt className="text-ink-faint">Created</dt>
            <dd className="text-ink-dim">{timeAgo(task.created_at)}</dd>
            <dt className="text-ink-faint">Updated</dt>
            <dd className="text-ink-dim">{timeAgo(task.updated_at)}</dd>
          </dl>
        </section>
      </div>
    </Drawer>
  );
}
