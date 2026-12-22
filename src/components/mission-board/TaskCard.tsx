"use client";

import { ShieldCheck, ShieldQuestion } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { humanize } from "@/lib/workspaces";
import { timeAgo } from "@/lib/format";
import type { Tables } from "@/types/database";
import { TASK_STATUS_COLORS } from "./taskStatus";

type TaskCardProps = {
  task: Tables<"task_queue">;
  onOpen: () => void;
  vault?: { label: string; accent: string };
};

export function TaskCard({ task, onOpen, vault }: TaskCardProps) {
  const statusColor = TASK_STATUS_COLORS[task.status];
  const needsLayne = task.status === "awaiting_layne";

  return (
    <button
      type="button"
      onClick={onOpen}
      className={`w-full rounded-lg border bg-panel-raised/70 p-3 text-left transition hover:-translate-y-px hover:bg-panel-raised ${
        needsLayne ? "border-signal-emerald/50 shadow-[0_0_18px_rgba(16,185,129,0.12)]" : "border-line hover:border-ink-faint/40"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <Badge color={statusColor} solid={needsLayne}>
          {humanize(task.status)}
        </Badge>
        {task.critic_passed ? (
          <ShieldCheck className="h-3.5 w-3.5 text-signal-emerald" aria-label="Critic passed" />
        ) : (
          <ShieldQuestion className="h-3.5 w-3.5 text-ink-faint" aria-label="Critic pending" />
        )}
      </div>
      {vault && (
        <p className="mt-2 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider" style={{ color: vault.accent }}>
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: vault.accent }} />
          {vault.label}
        </p>
      )}
      <p className="mt-2 line-clamp-2 text-[13px] leading-snug text-ink">{task.title}</p>
      <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[10px] text-ink-faint">
        <span className="truncate">{task.skill_name}</span>
        <span className="shrink-0">{timeAgo(task.updated_at)}</span>
      </div>
    </button>
  );
}
