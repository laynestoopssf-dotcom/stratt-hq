"use client";

import { useMemo } from "react";
import { JarvisPanel } from "@/components/jarvis/JarvisPanel";
import { MissionBoard } from "@/components/mission-board/MissionBoard";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { agentLabel } from "@/lib/agents";
import { CommandSummary } from "./CommandSummary";

export function FlightDeck() {
  const tasks = useRealtimeTable("task_queue", { orderBy: "updated_at" });
  const agents = useRealtimeTable("agent_cards", { orderBy: "agent_key", realtime: false });

  const agentNames = useMemo(
    () => new Map(agents.rows.map((agent) => [agent.id, agentLabel(agent)])),
    [agents.rows],
  );

  return (
    <div className="mx-auto max-w-[1600px] space-y-5">
      <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <JarvisPanel />
        <CommandSummary tasks={tasks.rows} />
      </div>
      {tasks.error && (
        <p className="rounded-md border border-signal-crimson/40 bg-signal-crimson/10 px-3 py-2 text-xs text-signal-crimson">
          {tasks.error}
        </p>
      )}
      <MissionBoard
        tasks={tasks.rows}
        loading={tasks.loading}
        agentNames={agentNames}
        onPatched={tasks.patchLocal}
      />
    </div>
  );
}
