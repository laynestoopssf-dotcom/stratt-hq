"use client";

import { useEffect, useState } from "react";
import { Bot } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { agentLabel, runsInWindow, summarizeRuns, type AutonomyMode, type RunWindow } from "@/lib/agents";
import { directiveSchema } from "@/lib/schemas/directive";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import type { DispatchResult } from "@/lib/stratt/types";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { WORKSPACES, WORKSPACE_ORDER, type WorkspaceSlug } from "@/lib/workspaces";
import { DepartmentPod, type DepartmentBrief, type SkillSummary } from "./DepartmentPod";
import { RollupStrip } from "./RollupStrip";
import { WorkLog } from "./WorkLog";

const IN_FLIGHT = new Set(["drafting", "qc_review"]);

export function AgentsView() {
  const toast = useToast();
  const { rows: cards, patchLocal: patchCard } = useRealtimeTable("agent_cards", { orderBy: "agent_key", ascending: true });
  const { rows: runs, loading, error } = useRealtimeTable("agent_runs", { orderBy: "created_at" });
  const { rows: tasks } = useRealtimeTable("task_queue", { orderBy: "updated_at" });
  const { rows: workspaces } = useRealtimeTable("workspaces", { orderBy: "id", ascending: true, realtime: false });

  const [span, setSpan] = useState<RunWindow>("all");
  const [focus, setFocus] = useState<WorkspaceSlug | "all">("all");
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [autonomyBusy, setAutonomyBusy] = useState<WorkspaceSlug | null>(null);
  const [dispatching, setDispatching] = useState<Set<WorkspaceSlug>>(() => new Set());
  /** Null until mounted: reading the clock during prerender would freeze it into the static shell. */
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    callStratt<{ skills: SkillSummary[] }>("/api/stratt/skills").then((result) => {
      if (result.ok) setSkills(result.data.skills);
    });
  }, []);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const frame = requestAnimationFrame(tick);
    const timer = setInterval(tick, 60_000);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(timer);
    };
  }, []);

  const windowed = now === null ? runs : runsInWindow(runs, span, now);
  const scoped = focus === "all" ? windowed : windowed.filter((run) => run.workspace_id === focus);
  const fleet = summarizeRuns(windowed);
  const taskTitles = new Map(tasks.map((task) => [task.id, task.title]));
  const agentNames = new Map(cards.map((card) => [card.id, agentLabel(card)]));
  const stages = new Map(workspaces.map((workspace) => [workspace.id, workspace.operating_stage]));
  const visibleSlugs = focus === "all" ? WORKSPACE_ORDER : [focus];

  async function changeAutonomy(slug: WorkspaceSlug, mode: AutonomyMode) {
    setAutonomyBusy(slug);
    const { data, error: updateError } = await getSupabaseBrowserClient()
      .from("agent_cards")
      .update({ autonomy_mode: mode })
      .eq("workspace_id", slug)
      .select("id, autonomy_mode");
    setAutonomyBusy(null);
    if (updateError) {
      toast({ kind: "error", title: "Autonomy change failed", body: updateError.message });
      return;
    }
    for (const row of data ?? []) patchCard(row.id, { autonomy_mode: row.autonomy_mode });
    toast({ kind: "success", title: `${WORKSPACES[slug].label} department`, body: `Autonomy set to ${mode}` });
  }

  async function dispatchBrief(brief: DepartmentBrief): Promise<boolean> {
    const parsed = directiveSchema.safeParse(brief);
    if (!parsed.success) {
      toast({ kind: "error", title: "Brief rejected", body: parsed.error.issues[0]?.message ?? "Invalid directive" });
      return false;
    }
    const slug = brief.workspace_id;
    setDispatching((current) => new Set(current).add(slug));
    toast({ kind: "info", title: `${WORKSPACES[slug].label} Supervisor briefed`, body: "Drafting, then Critic review..." });
    const result = await callStratt<DispatchResult>("/api/stratt/dispatch", parsed.data);
    setDispatching((current) => {
      const next = new Set(current);
      next.delete(slug);
      return next;
    });
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Dispatch failed"), body: result.message });
      return false;
    }
    const mission = result.data;
    toast({
      kind: mission.passed ? "success" : "error",
      title: mission.passed ? "Critic passed - awaiting Layne" : "Critic blocked the draft",
      body: `Score ${mission.score.toFixed(2)} after ${mission.attempts} attempt${mission.attempts > 1 ? "s" : ""}`,
    });
    return true;
  }

  return (
    <div className="mx-auto max-w-[1600px]">
      <header className="mb-4 flex flex-wrap items-center gap-2">
        <Bot className="h-4 w-4 text-signal-emerald" />
        <h1 className="font-mono text-xs font-semibold uppercase tracking-[0.25em] text-ink">Agent Workforce</h1>
        <span className="font-mono text-[10px] text-ink-faint">{loading ? "syncing" : "live"}</span>
        <p className="basis-full text-xs text-ink-dim sm:ml-auto sm:basis-auto">
          Stratt Core → 5 Department Supervisors → 5 Adversarial QC Critics
        </p>
      </header>

      {error && (
        <p className="mb-4 rounded-md border border-signal-crimson/40 bg-signal-crimson/10 px-3 py-2 text-xs text-signal-crimson">
          {error}
        </p>
      )}

      <RollupStrip
        stats={fleet}
        span={span}
        onSpanChange={setSpan}
        supervisors={cards.filter((card) => card.role === "supervisor").length}
        critics={cards.filter((card) => card.role === "critic").length}
      />

      <div className="no-scrollbar -mx-3 mb-3 flex gap-1 overflow-x-auto px-3 sm:mx-0 sm:px-0" role="tablist" aria-label="Department filter">
        {(["all", ...WORKSPACE_ORDER] as const).map((slug) => {
          const selected = focus === slug;
          const accent = slug === "all" ? "#06b6d4" : WORKSPACES[slug].accent;
          return (
            <button
              key={slug}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setFocus(slug)}
              className={`flex min-h-11 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs transition md:min-h-0 md:py-1.5 ${
                selected ? "border-line bg-panel-raised text-ink" : "border-transparent text-ink-dim hover:text-ink"
              }`}
              style={selected ? { boxShadow: `inset 0 -2px 0 ${accent}` } : undefined}
            >
              {slug !== "all" && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: accent }} />}
              {slug === "all" ? "All departments" : WORKSPACES[slug].label}
            </button>
          );
        })}
      </div>

      <div
        className={`no-scrollbar -mx-3 mb-6 flex snap-x snap-mandatory gap-3 overflow-x-auto px-3 pb-1 md:mx-0 md:grid md:snap-none md:overflow-visible md:px-0 ${
          focus === "all" ? "md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5" : "md:grid-cols-[minmax(0,42rem)]"
        }`}
      >
        {visibleSlugs.map((slug) => {
          const departmentCards = cards.filter((card) => card.workspace_id === slug);
          return (
            <DepartmentPod
              key={slug}
              slug={slug}
              stage={stages.get(slug)}
              supervisor={departmentCards.find((card) => card.role === "supervisor")}
              critic={departmentCards.find((card) => card.role === "critic")}
              runs={windowed.filter((run) => run.workspace_id === slug)}
              taskTitles={taskTitles}
              inFlight={tasks.filter((task) => task.workspace_id === slug && IN_FLIGHT.has(task.status)).length}
              skills={skills.filter((skill) => skill.workspace_id === slug)}
              autonomyBusy={autonomyBusy === slug}
              dispatching={dispatching.has(slug)}
              onAutonomyChange={(mode) => void changeAutonomy(slug, mode)}
              onRename={(cardId, name) => patchCard(cardId, { name })}
              onDispatch={dispatchBrief}
            />
          );
        })}
      </div>

      <WorkLog runs={scoped} agentNames={agentNames} taskTitles={taskTitles} />
    </div>
  );
}
