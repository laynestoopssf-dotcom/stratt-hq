"use client";

import { CheckSquare, ExternalLink, FileCode2 } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { Badge } from "@/components/ui/Badge";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { WORKSPACES, humanize } from "@/lib/workspaces";
import { timeAgo } from "@/lib/format";
import type { Enums } from "@/types/database";

const HANDOFF_COLORS: Record<Enums<"handoff_status">, string> = {
  queued: "#8b98b0",
  in_progress: "#06b6d4",
  pr_open: "#f59e0b",
  merged: "#10b981",
};

export function RelayDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { rows, loading, error } = useRealtimeTable("dev_handoffs", {
    orderBy: "updated_at",
  });

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width="lg"
      accent="#06b6d4"
      title="Stratt <-> Q Relay"
      subtitle="Engineering handoffs from Stratt to Q, live via Supabase Realtime"
    >
      {loading && <p className="text-xs text-ink-faint">Loading handoffs...</p>}
      {error && <p className="text-xs text-signal-crimson">{error}</p>}
      {!loading && rows.length === 0 && <p className="text-xs text-ink-faint">No handoffs queued.</p>}

      <div className="space-y-3">
        {rows.map((handoff) => {
          const workspace = WORKSPACES[handoff.workspace_id];
          return (
            <article key={handoff.id} className="rounded-lg border border-line bg-panel-raised/60 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <code className="font-mono text-sm font-semibold text-ink">{handoff.spec_code}</code>
                <Badge color={HANDOFF_COLORS[handoff.status]}>{humanize(handoff.status)}</Badge>
                <Badge color={workspace.accent}>{workspace.label}</Badge>
                <span className="ml-auto font-mono text-[10px] text-ink-faint">
                  updated {timeAgo(handoff.updated_at)}
                </span>
              </div>

              {handoff.diff_summary && <p className="mt-2 text-xs text-ink-dim">{handoff.diff_summary}</p>}

              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div>
                  <SectionLabel>Target files</SectionLabel>
                  <ul className="space-y-1">
                    {handoff.target_files.map((file) => (
                      <li key={file} className="flex items-center gap-1.5 font-mono text-[11px] text-signal-cyan">
                        <FileCode2 className="h-3 w-3 shrink-0" />
                        <span className="truncate">{file}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <SectionLabel>Acceptance criteria</SectionLabel>
                  <ul className="space-y-1">
                    {handoff.acceptance_criteria.map((criterion) => (
                      <li key={criterion} className="flex items-start gap-1.5 text-[11px] text-ink-dim">
                        <CheckSquare
                          className={`mt-0.5 h-3 w-3 shrink-0 ${handoff.status === "merged" ? "text-signal-emerald" : "text-ink-faint"}`}
                        />
                        {criterion}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {handoff.pr_url && (
                <a
                  href={handoff.pr_url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-flex items-center gap-1 text-xs text-signal-cyan hover:underline"
                >
                  <ExternalLink className="h-3 w-3" />
                  Open pull request
                </a>
              )}
            </article>
          );
        })}
      </div>
    </Drawer>
  );
}
