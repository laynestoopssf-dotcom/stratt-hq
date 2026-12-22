import type { ReactNode } from "react";
import { RUN_WINDOWS, type RunStats, type RunWindow } from "@/lib/agents";
import { formatMs, formatRate, formatTokens, formatUsd } from "@/lib/format";

type RollupStripProps = {
  stats: RunStats;
  span: RunWindow;
  onSpanChange: (span: RunWindow) => void;
  supervisors: number;
  critics: number;
};

function Stat({ label, children, hint, wrap = false }: { label: string; children: ReactNode; hint?: string; wrap?: boolean }) {
  return (
    <div className="min-w-0 rounded-lg border border-line bg-panel/60 px-3 py-2.5" title={hint}>
      <dt className="font-mono text-[10px] uppercase tracking-wider text-ink-faint">{label}</dt>
      <dd className={`mt-0.5 font-mono text-ink ${wrap ? "text-xs leading-snug" : "truncate text-sm sm:text-base"}`}>
        {children}
      </dd>
    </div>
  );
}

export function RollupStrip({ stats, span, onSpanChange, supervisors, critics }: RollupStripProps) {
  return (
    <section className="mb-5 space-y-2">
      <div className="flex items-center justify-between gap-3">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-faint">Fleet telemetry</p>
        <div className="flex gap-1 rounded-lg border border-line bg-panel/60 p-1" role="radiogroup" aria-label="Time window">
          {RUN_WINDOWS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={span === option.id}
              onClick={() => onSpanChange(option.id)}
              className={`min-h-11 rounded-md px-3 font-mono text-[11px] transition md:min-h-0 md:py-1 ${
                span === option.id ? "bg-panel-raised text-signal-cyan" : "text-ink-dim hover:text-ink"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Runs">{stats.runs.toLocaleString("en-US")}</Stat>
        <Stat label="Tokens" hint={`${stats.tokens.toLocaleString("en-US")} tokens`}>
          {formatTokens(stats.tokens)}
        </Stat>
        <Stat label="Est. spend" hint="Estimated from the per-1M-token rate map in src/lib/gemini/pricing.ts">
          <span className="text-signal-gold">{formatUsd(stats.cost_usd)}</span>
        </Stat>
        <Stat label="Critic 1st-pass" hint="Share of missions whose first Critic verdict passed">
          <span className="text-signal-emerald">{formatRate(stats.first_pass_rate)}</span>
        </Stat>
        <Stat label="Avg turnaround" hint="Mean wall-clock time per Gemini run">
          {formatMs(stats.avg_ms)}
        </Stat>
        <Stat label="Workforce" wrap>
          <span className="whitespace-nowrap">{supervisors} Supervisors ·</span>{" "}
          <span className="whitespace-nowrap">{critics} Critics</span>
        </Stat>
      </dl>
    </section>
  );
}
