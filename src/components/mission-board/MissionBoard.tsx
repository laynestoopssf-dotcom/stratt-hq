"use client";

import { useMemo, useState } from "react";
import { Radio } from "lucide-react";
import { WORKSPACES, WORKSPACE_ORDER } from "@/lib/workspaces";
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

export function MissionBoard({ tasks, loading, agentNames, onPatched }: MissionBoardProps) {
  const [filter, setFilter] = useState<TaskFilterId>("all");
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

  const openTask = tasks.find((task) => task.id === openTaskId) ?? null;

  return (
    <section>
      <header className="mb-3 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-signal-cyan" />
          <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.25em] text-ink">Mission Board</h2>
          <span className="font-mono text-[10px] text-ink-faint">{loading ? "syncing" : "live"}</span>
        </div>
        <div className="ml-auto flex flex-wrap gap-1 rounded-lg border border-line bg-panel/60 p-1">
          {TASK_FILTERS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setFilter(option.id)}
              className={`rounded-md px-2.5 py-1 text-[11px] transition ${
                filter === option.id ? "bg-panel-raised text-signal-cyan" : "text-ink-dim hover:text-ink"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </header>

      <div className="grid auto-cols-[minmax(240px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2 xl:grid-flow-row xl:grid-cols-5">
        {WORKSPACE_ORDER.map((slug) => (
          <MissionLane
            key={slug}
            workspace={WORKSPACES[slug]}
            tasks={visible.filter((task) => task.workspace_id === slug)}
            onOpen={setOpenTaskId}
          />
        ))}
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
