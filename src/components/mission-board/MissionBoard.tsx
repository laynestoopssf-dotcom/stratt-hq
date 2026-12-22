"use client";

import { useMemo, useState } from "react";
import { Radio } from "lucide-react";
import { WORKSPACES, WORKSPACE_ORDER, type WorkspaceSlug } from "@/lib/workspaces";
import type { Tables } from "@/types/database";
import { ApprovalDrawer } from "./ApprovalDrawer";
import { MissionLane } from "./MissionLane";
import { TASK_FILTERS, TASK_STATUS_PRIORITY, type TaskFilterId } from "./taskStatus";

type MissionBoardProps = {
  tasks: Tables<"task_queue">[];
  loading: boolean;
  agentNames: Map<string, string>;
  onPatched: (id: string, patch: Partial<Tables<"task_queue">>) => void;
};

type MobileLane = "urgent" | WorkspaceSlug;

const SHORT_LABELS: Record<WorkspaceSlug, string> = {
  centravity: "Centravity",
  stoops_spokane: "Stoops",
  neon_safari: "Neon Safari",
  little_blueberry: "Blueberry",
  bearded_apparel: "Apparel",
};

const URGENT_ACCENT = "#10b981";

const vaultTag = (slug: WorkspaceSlug) => ({ label: SHORT_LABELS[slug], accent: WORKSPACES[slug].accent });

export function MissionBoard({ tasks, loading, agentNames, onPatched }: MissionBoardProps) {
  const [filter, setFilter] = useState<TaskFilterId>("all");
  const [mobileLane, setMobileLane] = useState<MobileLane>("urgent");
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);

  const visible = useMemo(() => {
    const statuses = TASK_FILTERS.find((option) => option.id === filter)?.statuses;
    return tasks
      .filter((task) => !statuses || (statuses as readonly string[]).includes(task.status))
      .sort(
        (a, b) =>
          TASK_STATUS_PRIORITY[a.status] - TASK_STATUS_PRIORITY[b.status] ||
          b.updated_at.localeCompare(a.updated_at),
      );
  }, [tasks, filter]);

  /** Live awaiting_layne counts per vault, independent of the status filter. */
  const awaiting = useMemo(() => {
    const counts = new Map<MobileLane, number>([["urgent", 0]]);
    for (const task of tasks) {
      if (task.status !== "awaiting_layne") continue;
      counts.set("urgent", (counts.get("urgent") ?? 0) + 1);
      counts.set(task.workspace_id, (counts.get(task.workspace_id) ?? 0) + 1);
    }
    return counts;
  }, [tasks]);

  const openTask = tasks.find((task) => task.id === openTaskId) ?? null;
  const mobileWorkspace = mobileLane === "urgent" ? null : WORKSPACES[mobileLane];

  return (
    <section>
      <header className="mb-3 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-signal-cyan" />
          <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.25em] text-ink">Mission Board</h2>
          <span className="font-mono text-[10px] text-ink-faint">{loading ? "syncing" : "live"}</span>
        </div>
        <div className="no-scrollbar flex w-full gap-1 overflow-x-auto rounded-lg border border-line bg-panel/60 p-1 sm:ml-auto sm:w-auto sm:flex-wrap">
          {TASK_FILTERS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setFilter(option.id)}
              className={`min-h-10 shrink-0 rounded-md px-3 text-xs transition sm:min-h-0 sm:px-2.5 sm:py-1 sm:text-[11px] ${
                filter === option.id ? "bg-panel-raised text-signal-cyan" : "text-ink-dim hover:text-ink"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </header>

      {/* Phones and tablets: one focused lane at a time. */}
      <div className="lg:hidden">
        <nav
          aria-label="Venture lanes"
          className="no-scrollbar sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-30 -mx-3 mb-3 flex gap-1.5 overflow-x-auto border-b border-line bg-obsidian/90 px-3 py-2 backdrop-blur sm:-mx-4 sm:px-4"
        >
          {(["urgent", ...WORKSPACE_ORDER] as const).map((lane) => {
            const selected = mobileLane === lane;
            const accent = lane === "urgent" ? URGENT_ACCENT : WORKSPACES[lane].accent;
            const count = awaiting.get(lane) ?? 0;
            return (
              <button
                key={lane}
                type="button"
                onClick={() => setMobileLane(lane)}
                aria-pressed={selected}
                className={`flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm transition ${
                  selected ? "text-ink" : "border-line text-ink-dim"
                }`}
                style={selected ? { borderColor: `${accent}99`, backgroundColor: `${accent}1f` } : undefined}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: accent }} />
                {lane === "urgent" ? "All Urgent" : SHORT_LABELS[lane]}
                {count > 0 && (
                  <span className="rounded-full bg-signal-emerald px-1.5 font-mono text-[10px] font-semibold text-obsidian">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {mobileWorkspace ? (
          <MissionLane
            label={mobileWorkspace.label}
            tagline={mobileWorkspace.tagline}
            accent={mobileWorkspace.accent}
            airGapped={mobileWorkspace.airGapped}
            tasks={visible.filter((task) => task.workspace_id === mobileLane)}
            onOpen={setOpenTaskId}
          />
        ) : (
          <MissionLane
            label="All Urgent"
            tagline="Awaiting your decision across all five vaults"
            accent={URGENT_ACCENT}
            tasks={visible.filter((task) => task.status === "awaiting_layne")}
            onOpen={setOpenTaskId}
            vaultTag={vaultTag}
          />
        )}
      </div>

      <div className="hidden auto-cols-[minmax(240px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2 lg:grid xl:grid-flow-row xl:grid-cols-5">
        {WORKSPACE_ORDER.map((slug) => {
          const workspace = WORKSPACES[slug];
          return (
            <MissionLane
              key={slug}
              label={workspace.label}
              tagline={workspace.tagline}
              accent={workspace.accent}
              airGapped={workspace.airGapped}
              tasks={visible.filter((task) => task.workspace_id === slug)}
              onOpen={setOpenTaskId}
            />
          );
        })}
      </div>

      <ApprovalDrawer
        key={openTask?.id ?? "none"}
        task={openTask}
        supervisorName={openTask?.supervisor_id ? (agentNames.get(openTask.supervisor_id) ?? null) : null}
        onClose={() => setOpenTaskId(null)}
        onPatched={onPatched}
      />
    </section>
  );
}
