"use client";

import { useState } from "react";
import { Loader2, Sparkles, Wrench } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import type { QSpecCreate } from "@/lib/qRelay";
import { WORKSPACES, WORKSPACE_ORDER, type WorkspaceSlug } from "@/lib/workspaces";
import type { Tables } from "@/types/database";

type Mode = "prompt" | "direct";

const lines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

const inputClass =
  "w-full rounded-md border border-line bg-obsidian px-2.5 py-1.5 text-xs text-ink outline-none focus:border-signal-cyan/50";

export function QSpecForm({ onCreated }: { onCreated: (row: Tables<"dev_handoffs">) => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<Mode>("prompt");
  const [workspaceId, setWorkspaceId] = useState<WorkspaceSlug>("centravity");
  const [prompt, setPrompt] = useState("");
  const [files, setFiles] = useState("");
  const [criteria, setCriteria] = useState("");
  const [brief, setBrief] = useState("");
  const [busy, setBusy] = useState(false);

  const ready = mode === "prompt" ? prompt.trim().length >= 10 : lines(files).length > 0 && lines(criteria).length > 0;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    const body: QSpecCreate =
      mode === "prompt"
        ? { workspace_id: workspaceId, prompt: prompt.trim() }
        : {
            workspace_id: workspaceId,
            target_files: lines(files),
            acceptance_criteria: lines(criteria),
            ...(brief.trim() ? { brief: brief.trim() } : {}),
          };

    setBusy(true);
    const result = await callStratt<{ handoff: Tables<"dev_handoffs"> }>("/api/q-relay", body);
    setBusy(false);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Q-SPEC not created"), body: result.message });
      return;
    }
    onCreated(result.data.handoff);
    toast({
      kind: "success",
      title: `${result.data.handoff.spec_code} queued for Q`,
      body: `${result.data.handoff.target_files.length} file(s) scoped. Copy the Cursor MCP command to hand it off.`,
    });
    setPrompt("");
    setFiles("");
    setCriteria("");
    setBrief("");
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-signal-cyan/30 bg-signal-cyan/5 p-4 animate-fade-in">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={workspaceId}
          onChange={(e) => setWorkspaceId(e.target.value as WorkspaceSlug)}
          className="rounded-md border border-line bg-obsidian px-2 py-1.5 text-xs text-ink outline-none"
          aria-label="Vault"
        >
          {WORKSPACE_ORDER.map((slug) => (
            <option key={slug} value={slug}>
              {WORKSPACES[slug].label}
            </option>
          ))}
        </select>
        <div className="ml-auto flex rounded-md border border-line p-0.5 text-[11px]">
          {(
            [
              { key: "prompt", label: "Describe (Gemini scopes)", icon: Sparkles },
              { key: "direct", label: "Manual scope", icon: Wrench },
            ] as const
          ).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => setMode(key)}
              className={`flex items-center gap-1 rounded px-2 py-1 transition ${
                mode === key ? "bg-panel-raised text-signal-cyan" : "text-ink-dim hover:text-ink"
              }`}
            >
              <Icon className="h-3 w-3" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {mode === "prompt" ? (
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={4}
          placeholder="e.g. Add a CSV export button to the Centravity pipeline board that downloads the current track's deals."
          className={inputClass}
        />
      ) : (
        <div className="grid gap-2 md:grid-cols-2">
          <textarea
            value={files}
            onChange={(e) => setFiles(e.target.value)}
            rows={4}
            placeholder={"Target files, one per line\nsrc/components/pipelines/PipelinesView.tsx"}
            className={`${inputClass} font-mono`}
          />
          <textarea
            value={criteria}
            onChange={(e) => setCriteria(e.target.value)}
            rows={4}
            placeholder={"Acceptance criteria, one per line\nnpm run build passes"}
            className={inputClass}
          />
          <textarea
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            rows={2}
            placeholder="Brief (optional): context Q needs"
            className={`${inputClass} md:col-span-2`}
          />
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={!ready || busy}
          className="flex items-center gap-1.5 rounded-md bg-signal-cyan px-3 py-1.5 text-xs font-semibold text-obsidian transition hover:bg-signal-cyan/90 disabled:opacity-40"
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {busy && mode === "prompt" ? "Stratt is scoping..." : "Queue Q-SPEC"}
        </button>
        <span className="text-[11px] text-ink-faint">
          {mode === "prompt" ? "Gemini picks target files + acceptance criteria from the repo index." : "Paths are repo-relative."}
        </span>
      </div>
    </form>
  );
}
