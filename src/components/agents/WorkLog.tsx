"use client";

import { useState } from "react";
import { Activity } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { RUN_TYPES, RUN_TYPE_LABELS, type RunRow, type RunType } from "@/lib/agents";
import { formatMs, formatTokens, formatUsd } from "@/lib/format";
import { WORKSPACES } from "@/lib/workspaces";

const PAGE = 40;
const RUN_TYPE_COLORS: Record<RunType, string> = {
  routing: "#06b6d4",
  drafting: "#6366f1",
  revision: "#f97316",
  critic: "#f59e0b",
  q_spec: "#10b981",
  live_voice: "#8b98b0",
  image_generation: "#ec4899",
  call_digest: "#a78bfa",
};

const stamp = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

type WorkLogProps = {
  runs: RunRow[];
  agentNames: Map<string, string>;
  taskTitles: Map<string, string>;
};

function Verdict({ passed }: { passed: boolean | null }) {
  if (passed === null) return <span className="font-mono text-[10px] text-ink-faint">-</span>;
  return <Badge color={passed ? "#10b981" : "#ef4444"}>{passed ? "pass" : "fail"}</Badge>;
}

export function WorkLog({ runs, agentNames, taskTitles }: WorkLogProps) {
  const [runType, setRunType] = useState<RunType | "all">("all");
  const [limit, setLimit] = useState(PAGE);
  const filtered = runType === "all" ? runs : runs.filter((run) => run.run_type === runType);
  const visible = filtered.slice(0, limit);

  const agentLabel = (run: RunRow) =>
    run.agent_card_id ? (agentNames.get(run.agent_card_id) ?? "Retired agent") : "Stratt Core";

  return (
    <section className="rounded-xl border border-line bg-panel/50">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5 sm:px-4">
        <Activity className="h-4 w-4 text-signal-cyan" />
        <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-ink">Live Agent Work Log</h2>
        <span className="font-mono text-[10px] text-ink-faint">{filtered.length} runs</span>
        <div className="no-scrollbar -mx-1 ml-auto flex max-w-full gap-1 overflow-x-auto px-1">
          {(["all", ...RUN_TYPES] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => {
                setRunType(option);
                setLimit(PAGE);
              }}
              className={`min-h-11 shrink-0 rounded-md px-2.5 font-mono text-[10px] uppercase tracking-wider transition md:min-h-0 md:py-1 ${
                runType === option ? "bg-panel-raised text-signal-cyan" : "text-ink-dim hover:text-ink"
              }`}
            >
              {option === "all" ? "All" : RUN_TYPE_LABELS[option]}
            </button>
          ))}
        </div>
      </header>

      {visible.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-ink-faint">No agent runs match this filter yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          <li className="hidden grid-cols-[7.5rem_9rem_minmax(0,1fr)_5.5rem_9.5rem_4.5rem_5rem_5.5rem_3.5rem] gap-3 px-4 py-2 font-mono text-[9px] uppercase tracking-wider text-ink-faint lg:grid">
            <span>Time</span>
            <span>Venture</span>
            <span>Agent / mission</span>
            <span>Type</span>
            <span>Model</span>
            <span className="text-right">Tokens</span>
            <span className="text-right">Cost</span>
            <span className="text-right">Duration</span>
            <span className="text-right">QC</span>
          </li>
          {visible.map((run) => {
            const workspace = WORKSPACES[run.workspace_id];
            const type = (RUN_TYPES as readonly string[]).includes(run.run_type) ? (run.run_type as RunType) : null;
            const detail = (run.task_id && taskTitles.get(run.task_id)) || run.summary;
            const venture = (
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: workspace.accent }} />
                <span className="truncate text-ink-dim">{workspace.label}</span>
              </span>
            );
            const kind = (
              <Badge color={type ? RUN_TYPE_COLORS[type] : "#8b98b0"}>{type ? RUN_TYPE_LABELS[type] : run.run_type}</Badge>
            );
            const who = (
              <span className="min-w-0">
                <span className="block truncate text-ink">{agentLabel(run)}</span>
                {detail && <span className="block truncate text-[11px] text-ink-faint">{detail}</span>}
              </span>
            );
            const time = stamp.format(new Date(run.created_at));
            const cost = formatUsd(Number(run.estimated_cost_usd));

            return (
              <li key={run.id} className="px-3 py-2.5 text-xs sm:px-4">
                <div className="space-y-1 lg:hidden">
                  <div className="flex items-center justify-between gap-2">
                    {venture}
                    {kind}
                  </div>
                  {who}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-ink-dim">
                    <span className="text-ink-faint">{time}</span>
                    <span>{formatTokens(run.total_tokens)} tok</span>
                    <span className="text-signal-gold">{cost}</span>
                    <span>{formatMs(run.duration_ms)}</span>
                    <span className="ml-auto">
                      <Verdict passed={run.passed} />
                    </span>
                    <span className="basis-full truncate text-ink-faint">{run.model}</span>
                  </div>
                </div>
                <div className="hidden grid-cols-[7.5rem_9rem_minmax(0,1fr)_5.5rem_9.5rem_4.5rem_5rem_5.5rem_3.5rem] items-center gap-3 lg:grid">
                  <span className="font-mono text-[10px] text-ink-faint">{time}</span>
                  {venture}
                  {who}
                  <span>{kind}</span>
                  <span className="truncate font-mono text-[10px] text-ink-faint">{run.model}</span>
                  <span className="text-right font-mono text-[11px] text-ink-dim">{formatTokens(run.total_tokens)}</span>
                  <span className="text-right font-mono text-[11px] text-signal-gold">{cost}</span>
                  <span className="text-right font-mono text-[11px] text-ink-dim">{formatMs(run.duration_ms)}</span>
                  <span className="text-right">
                    <Verdict passed={run.passed} />
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {filtered.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((current) => current + PAGE)}
          className="min-h-11 w-full border-t border-line font-mono text-[11px] text-ink-dim transition hover:text-ink md:min-h-0 md:py-2"
        >
          Show {Math.min(PAGE, filtered.length - limit)} more
        </button>
      )}
    </section>
  );
}
