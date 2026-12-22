"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle } from "lucide-react";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { WORKSPACES, WORKSPACE_ORDER, humanize } from "@/lib/workspaces";
import { timeAgo } from "@/lib/format";

const CRIMSON = "#ef4444";

export function SlaTelemetryBar() {
  const { rows, loading } = useRealtimeTable("sla_heartbeats", {
    orderBy: "check_key",
    ascending: true,
  });
  const [, setTick] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const breachedTotal = rows.filter((row) => row.status === "breached").length;
  const lastSweep = useMemo(
    () =>
      rows.reduce<string | null>(
        (latest, row) =>
          row.last_checked_at && (!latest || row.last_checked_at > latest) ? row.last_checked_at : latest,
        null,
      ),
    [rows],
  );

  return (
    <div className="border-b border-line bg-panel/60">
      <div className="no-scrollbar flex snap-x items-center gap-2 overflow-x-auto overscroll-x-contain px-3 py-2 sm:gap-3 sm:px-4 lg:px-6">
        <div
          className={`flex shrink-0 items-center gap-2 rounded-md border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.2em] ${
            breachedTotal > 0
              ? "animate-alert-pulse border-signal-crimson/60 bg-signal-crimson/10 text-signal-crimson"
              : "border-signal-emerald/40 bg-signal-emerald/10 text-signal-emerald"
          }`}
        >
          {breachedTotal > 0 ? <AlertTriangle className="h-3 w-3" /> : <Activity className="h-3 w-3" />}
          {loading ? "SLA sync" : breachedTotal > 0 ? `${breachedTotal} SLA breach${breachedTotal > 1 ? "es" : ""}` : "All SLAs nominal"}
        </div>

        {WORKSPACE_ORDER.map((slug) => {
          const workspace = WORKSPACES[slug];
          const checks = rows.filter((row) => row.workspace_id === slug);
          const breached = checks.filter((row) => row.status === "breached");
          const isAlert = breached.length > 0;
          const color = isAlert ? CRIMSON : workspace.accent;
          const tooltip = checks.length
            ? checks
                .map(
                  (check) =>
                    `${check.status === "breached" ? "BREACHED" : "ok"} - ${humanize(check.check_key)} (last pass ${timeAgo(check.last_pass_at)}, budget ${check.threshold_minutes}m)`,
                )
                .join("\n")
            : "No SLA checks registered";

          return (
            <div
              key={slug}
              title={tooltip}
              className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 text-xs ${isAlert ? "animate-alert-pulse" : ""}`}
              style={{ borderColor: `${color}55`, backgroundColor: `${color}12` }}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
              <span className="text-ink">{workspace.label}</span>
              <span className="font-mono text-[10px]" style={{ color }}>
                {checks.length === 0
                  ? "--"
                  : isAlert
                    ? `${breached.length}/${checks.length} BREACH`
                    : `${checks.length}/${checks.length} OK`}
              </span>
            </div>
          );
        })}

        <span className="ml-auto shrink-0 font-mono text-[10px] uppercase tracking-wider text-ink-faint">
          Watchdog sweep {timeAgo(lastSweep)}
        </span>
      </div>
    </div>
  );
}
