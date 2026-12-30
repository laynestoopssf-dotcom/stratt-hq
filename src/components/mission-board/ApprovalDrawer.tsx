"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpenCheck,
  CheckCircle2,
  ClipboardCopy,
  GitPullRequest,
  Loader2,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  XCircle,
} from "lucide-react";
import { ReelStudioPanel } from "@/components/heygen/ReelStudioPanel";
import { OutreachComposer } from "@/components/outreach/OutreachComposer";
import { Drawer } from "@/components/ui/Drawer";
import { Badge } from "@/components/ui/Badge";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useToast } from "@/components/ui/Toast";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import type { CriticResult } from "@/lib/stratt/types";
import { WORKSPACES, humanize } from "@/lib/workspaces";
import { shortId, timeAgo } from "@/lib/format";
import { buildCursorCommand } from "@/lib/qRelay";
import { REEL_SKILL_ID, REEL_WORKSPACE } from "@/lib/heygen/reel";
import { validateCentravityDraft } from "@/lib/centravity/compliance";
import type { Json, Tables, TablesUpdate } from "@/types/database";
import { TASK_STATUS_COLORS } from "./taskStatus";

type ApprovalDrawerProps = {
  task: Tables<"task_queue"> | null;
  supervisorName: string | null;
  onClose: () => void;
  onPatched: (id: string, patch: Partial<Tables<"task_queue">>) => void;
};

type Action = "save" | "approve" | "reject" | "critic" | "qspec" | "kdp" | null;

export function ApprovalDrawer({ task, supervisorName, onClose, onPatched }: ApprovalDrawerProps) {
  const toast = useToast();
  const router = useRouter();
  const [draftText, setDraftText] = useState<string | null>(null);
  const [pending, setPending] = useState<Action>(null);
  const [qRequest, setQRequest] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<Tables<"dev_handoffs"> | null>(null);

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

  const approved = task.status === "approved";
  const closed = approved || task.status === "failed";
  const busy = pending !== null;
  const airGapEditPending = workspace.airGapped && dirty;
  const compliance =
    task.workspace_id === "centravity" ? validateCentravityDraft(task.skill_name, parsedDraft ?? task.draft_payload) : null;
  const complianceBlocked = Boolean(compliance && !compliance.valid);
  const canApprove = task.critic_passed && !closed && !parseError && !airGapEditPending && !complianceBlocked;

  async function update(action: "save" | "approve" | "reject", patch: TablesUpdate<"task_queue">) {
    if (!task) return false;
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
      return false;
    }
    onPatched(task.id, data);
    setDraftText(null);
    return true;
  }

  async function runCritic() {
    if (!task) return;
    setPending("critic");
    const result = await callStratt<CriticResult>("/api/stratt/critic", { task_id: task.id });
    setPending(null);

    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Critic failed to run"), body: result.message });
      return;
    }
    toast({
      kind: result.data.passed ? "success" : "error",
      title: result.data.passed ? "Critic passed - ready for approval" : "Critic blocked this mission",
      body: `Score ${result.data.score.toFixed(2)} (min ${result.data.min_score.toFixed(2)}). ${
        result.data.violations.slice(0, 2).join("; ")
      }`,
    });
  }

  async function saveDraft() {
    if (parsedDraft === null) return;
    if (workspace.airGapped) {
      const saved = await update("save", { draft_payload: parsedDraft, critic_passed: false, status: "qc_review" });
      if (saved) {
        toast({ kind: "info", title: "Air-gap edit saved", body: "Re-running the QC Critic before approval unlocks." });
        await runCritic();
      }
      return;
    }
    if (await update("save", { draft_payload: parsedDraft })) {
      toast({ kind: "success", title: "Draft saved", body: "Critic verdict preserved. Re-run the Critic anytime." });
    }
  }

  async function decide(action: "approve" | "reject") {
    const draftPatch = dirty && parsedDraft !== null ? { draft_payload: parsedDraft } : {};
    const ok = await update(action, { ...draftPatch, status: action === "approve" ? "approved" : "failed" });
    if (ok) {
      toast({
        kind: action === "approve" ? "success" : "error",
        title: action === "approve" ? "Mission approved" : "Mission rejected",
        body: task?.title,
      });
    }
  }

  const qRequestText =
    qRequest ?? `Build the product/engineering work needed to ship this mission in the ${workspace.label} vault: "${task.title}".`;

  async function dispatchQSpec() {
    if (!task) return;
    setPending("qspec");
    const result = await callStratt<{ handoff: Tables<"dev_handoffs"> }>("/api/q-relay", {
      workspace_id: task.workspace_id,
      prompt: qRequestText,
      source_task_id: task.id,
    });
    setPending(null);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Q-SPEC dispatch failed"), body: result.message });
      return;
    }
    setHandoff(result.data.handoff);
    toast({
      kind: "success",
      title: `${result.data.handoff.spec_code} dispatched to Q`,
      body: "Copy the Cursor MCP command below, or from the Stratt <-> Q Relay drawer.",
    });
  }

  async function copyHandoffCommand() {
    if (!handoff) return;
    try {
      await navigator.clipboard.writeText(buildCursorCommand(handoff));
      toast({ kind: "info", title: "Cursor MCP command copied", body: handoff.spec_code });
    } catch {
      toast({ kind: "error", title: "Clipboard blocked", body: "Allow clipboard access for this site and retry." });
    }
  }

  function handleClose() {
    setDraftText(null);
    onClose();
  }

  const isKdpPack = task.workspace_id === "little_blueberry" && task.skill_name === "kdp_book_production_pack";
  const isOutreach = task.workspace_id === "centravity" && task.skill_name === "cold_demo_outreach" && Boolean(task.deal_id);
  const isReel = task.workspace_id === REEL_WORKSPACE && task.skill_name === REEL_SKILL_ID;

  async function openInBookStudio() {
    if (!task) return;
    setPending("kdp");
    const result = await callStratt<{ project_id: string; created: boolean }>("/api/stratt/kdp-project", { task_id: task.id });
    setPending(null);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Book Studio promotion failed"), body: result.message });
      return;
    }
    if (result.data.created) {
      toast({ kind: "success", title: "KDP project created", body: "Plate manifest ready for Gate 1 artwork." });
    }
    router.push(`/kdp?project=${result.data.project_id}`);
  }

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
          {workspace.airGapped && <Badge color="#f59e0b">air-gap</Badge>}
          <span className="font-mono text-[10px] text-ink-faint">{task.skill_name}</span>
        </div>
      }
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!dirty || Boolean(parseError) || busy || approved}
            onClick={saveDraft}
            className="flex items-center gap-1.5 rounded-md border border-line px-3 py-2 text-xs text-ink-dim transition hover:text-ink disabled:opacity-40"
          >
            {pending === "save" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {workspace.airGapped ? "Save + re-check" : "Save draft"}
          </button>
          <button
            type="button"
            disabled={busy || approved || dirty}
            title={dirty ? "Save your edits first" : undefined}
            onClick={runCritic}
            className="flex items-center gap-1.5 rounded-md border border-signal-gold/40 px-3 py-2 text-xs text-signal-gold transition hover:bg-signal-gold/10 disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${pending === "critic" ? "animate-spin" : ""}`} />
            Re-run QC Critic
          </button>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              disabled={closed || busy}
              onClick={() => decide("reject")}
              className="flex items-center gap-1.5 rounded-md border border-signal-crimson/50 px-3 py-2 text-xs font-medium text-signal-crimson transition hover:bg-signal-crimson/10 disabled:opacity-40"
            >
              {pending === "reject" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
              Reject
            </button>
            <button
              type="button"
              disabled={!canApprove || busy}
              title={
                complianceBlocked
                  ? "Centravity compliance wall: remove the carrier / Stoops references first"
                  : airGapEditPending
                    ? "Air-gap: save the edit so the Critic can re-check it"
                    : task.critic_passed
                      ? undefined
                      : "Critic gate: the QC Critic must pass this mission first"
              }
              onClick={() => decide("approve")}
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
            {pending === "critic" ? (
              <Loader2 className="h-4 w-4 animate-spin text-signal-gold" />
            ) : task.critic_passed ? (
              <ShieldCheck className="h-4 w-4 text-signal-emerald" />
            ) : (
              <ShieldQuestion className="h-4 w-4 text-ink-faint" />
            )}
            <span className="text-sm font-medium text-ink">Adversarial QC Critic</span>
            <Badge color={task.critic_passed ? "#10b981" : "#8b98b0"} solid={task.critic_passed}>
              {pending === "critic" ? "evaluating" : task.critic_passed ? "critic passed" : "not passed"}
            </Badge>
          </div>
          <p className="mt-2 whitespace-pre-line text-xs text-ink-dim">{task.critic_notes ?? "No critic notes yet."}</p>
          {!task.critic_passed && !approved && (
            <p className="mt-2 text-[11px] text-ink-faint">
              Approval is locked until the Critic passes this mission (enforced in the database).
            </p>
          )}
        </section>

        {workspace.airGapped && (
          <div className="flex gap-2 rounded-lg border border-signal-gold/40 bg-signal-gold/5 p-3 text-[11px] text-ink-dim">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-signal-gold" />
            <p>
              Air-gapped vault: any edit to the draft resets the Critic verdict (also enforced by a database
              trigger) and must pass a fresh QC check before approval.
            </p>
          </div>
        )}

        {compliance && !compliance.valid && (
          <div role="alert" className="rounded-lg border border-signal-crimson/40 bg-signal-crimson/10 p-3 text-[11px] text-signal-crimson">
            <p className="mb-1 flex items-center gap-1.5 font-semibold">
              <ShieldAlert className="h-4 w-4" />
              Centravity compliance wall: approval and queueing are blocked (also enforced in the database)
            </p>
            <ul className="list-disc space-y-0.5 pl-5">
              {compliance.violations.map((violation) => (
                <li key={violation}>{violation}</li>
              ))}
            </ul>
          </div>
        )}

        {isOutreach && <OutreachComposer key={task.id} task={task} onPatched={onPatched} />}

        {isReel && <ReelStudioPanel key={task.id} task={task} dirty={dirty} />}

        <section>
          <div className="mb-2 flex items-center justify-between">
            <SectionLabel>Draft payload</SectionLabel>
            {dirty && <span className="font-mono text-[10px] text-signal-gold">unsaved edits</span>}
          </div>
          <textarea
            value={editorText}
            onChange={(e) => setDraftText(e.target.value)}
            spellCheck={false}
            disabled={approved || busy}
            rows={16}
            className={`w-full resize-y rounded-md border bg-obsidian p-3 font-mono text-xs leading-relaxed text-ink outline-none focus:ring-2 disabled:opacity-60 ${
              parseError
                ? "border-signal-crimson/60 focus:ring-signal-crimson/20"
                : "border-line focus:border-signal-cyan/50 focus:ring-signal-cyan/15"
            }`}
          />
          {parseError && <p className="mt-1 text-[11px] text-signal-crimson">{parseError}</p>}
        </section>

        {isKdpPack && (
          <section className="rounded-lg border border-signal-indigo/40 bg-signal-indigo/5 p-3">
            <div className="mb-2 flex items-center gap-2">
              <BookOpenCheck className="h-4 w-4 text-signal-indigo" />
              <span className="text-sm font-medium text-ink">KDP Book Studio</span>
            </div>
            <p className="text-[11px] text-ink-dim">
              Promote this pack into a print project: plate manifest, AI line art, your Gate 1 approvals, and the
              KDP-ready interior + wrap cover PDFs.
            </p>
            <button
              type="button"
              disabled={busy || task.status === "failed" || dirty}
              title={dirty ? "Save your edits first" : undefined}
              onClick={openInBookStudio}
              className="mt-2 flex min-h-11 items-center gap-1.5 rounded-md bg-signal-indigo px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-signal-indigo/90 disabled:opacity-40 md:min-h-0"
            >
              {pending === "kdp" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BookOpenCheck className="h-3.5 w-3.5" />}
              {pending === "kdp" ? "Building plate manifest..." : "Open in KDP Book Studio"}
            </button>
          </section>
        )}

        <section className="rounded-lg border border-signal-cyan/30 bg-signal-cyan/5 p-3">
          <div className="mb-2 flex items-center gap-2">
            <GitPullRequest className="h-4 w-4 text-signal-cyan" />
            <span className="text-sm font-medium text-ink">Engineering handoff</span>
            <span className="text-[11px] text-ink-faint">Stratt scopes a Q-SPEC for Cursor from this mission</span>
          </div>
          {handoff ? (
            <div className="flex flex-wrap items-center gap-2">
              <code className="font-mono text-sm font-semibold text-signal-cyan">{handoff.spec_code}</code>
              <span className="text-[11px] text-ink-dim">
                queued with {handoff.target_files.length} target file(s), {handoff.acceptance_criteria.length} criteria
              </span>
              <button
                type="button"
                onClick={copyHandoffCommand}
                className="ml-auto flex items-center gap-1.5 rounded-md border border-signal-cyan/40 px-2.5 py-1.5 text-[11px] font-medium text-signal-cyan transition hover:bg-signal-cyan/10"
              >
                <ClipboardCopy className="h-3.5 w-3.5" />
                Copy Cursor MCP Command
              </button>
            </div>
          ) : (
            <>
              <textarea
                value={qRequestText}
                onChange={(e) => setQRequest(e.target.value)}
                rows={2}
                disabled={busy}
                className="w-full resize-y rounded-md border border-line bg-obsidian p-2 text-xs text-ink outline-none focus:border-signal-cyan/50"
              />
              <button
                type="button"
                disabled={busy || qRequestText.trim().length < 10}
                onClick={dispatchQSpec}
                className="mt-2 flex items-center gap-1.5 rounded-md bg-signal-cyan px-3 py-1.5 text-xs font-semibold text-obsidian transition hover:bg-signal-cyan/90 disabled:opacity-40"
              >
                {pending === "qspec" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitPullRequest className="h-3.5 w-3.5" />}
                {pending === "qspec" ? "Stratt is scoping..." : "Dispatch Q-SPEC to Cursor"}
              </button>
            </>
          )}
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
