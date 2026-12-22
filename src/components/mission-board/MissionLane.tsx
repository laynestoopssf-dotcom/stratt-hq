"use client";

import { ShieldAlert } from "lucide-react";
import type { WorkspaceConfig } from "@/lib/workspaces";
import type { Tables } from "@/types/database";
import { TaskCard } from "./TaskCard";

type MissionLaneProps = {
  workspace: WorkspaceConfig;
  tasks: Tables<"task_queue">[];
  onOpen: (taskId: string) => void;
};

export function MissionLane({ workspace, tasks, onOpen }: MissionLaneProps) {
  const awaiting = tasks.filter((task) => task.status === "awaiting_layne").length;

  return (
    <div className="flex min-w-[240px] flex-col rounded-xl border border-line bg-panel/50">
      <div className="h-0.5 rounded-t-xl" style={{ backgroundColor: workspace.accent }} />
      <header className="flex items-center gap-2 px-3 py-2.5">
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: workspace.accent }} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-sm font-medium text-ink">{workspace.label}</h3>
            {workspace.airGapped && (
              <ShieldAlert className="h-3 w-3 shrink-0 text-signal-gold" aria-label="Air-gapped vault" />
            )}
          </div>
          <p className="truncate text-[10px] text-ink-faint">{workspace.tagline}</p>
        </div>
        <span className="font-mono text-[10px] text-ink-faint">{tasks.length}</span>
        {awaiting > 0 && (
          <span className="rounded bg-signal-emerald px-1.5 font-mono text-[10px] font-semibold text-obsidian">
            {awaiting}
          </span>
        )}
      </header>
      <div className="flex flex-1 flex-col gap-2 px-2 pb-2">
        {tasks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[11px] text-ink-faint">
            No missions in this view
          </p>
        ) : (
          tasks.map((task) => <TaskCard key={task.id} task={task} onOpen={() => onOpen(task.id)} />)
        )}
      </div>
    </div>
  );
}
