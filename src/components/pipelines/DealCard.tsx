"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatCents, timeAgo } from "@/lib/format";
import { humanize } from "@/lib/workspaces";
import type { Tables } from "@/types/database";

type DealCardProps = {
  deal: Tables<"pipeline_deals">;
  accent: string;
  canMoveBack: boolean;
  canMoveForward: boolean;
  busy: boolean;
  /** Freshly created or imported: ringed in the accent color for a few seconds. */
  highlighted?: boolean;
  onMove: (direction: -1 | 1) => void;
  onOpen: () => void;
};

function previewMetadata(metadata: Tables<"pipeline_deals">["metadata"]): [string, string][] {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return [];
  return Object.entries(metadata)
    .filter(([key, value]) => key !== "sample" && (typeof value === "string" || typeof value === "number"))
    .slice(0, 2)
    .map(([key, value]) => [humanize(key), String(value)]);
}

export function DealCard({ deal, accent, canMoveBack, canMoveForward, busy, highlighted = false, onMove, onOpen }: DealCardProps) {
  return (
    <div
      className={`group rounded-lg border border-line bg-panel-raised/70 transition hover:border-ink-faint/40 ${highlighted ? "animate-pulse" : ""}`}
      style={highlighted ? { borderColor: accent, boxShadow: `0 0 0 2px ${accent}55` } : undefined}
    >
      <button type="button" onClick={onOpen} className="block w-full p-3 text-left">
        <p className="line-clamp-2 text-[13px] leading-snug text-ink">{deal.entity_name}</p>
        <div className="mt-1.5 flex items-center justify-between font-mono text-[10px]">
          <span style={{ color: deal.value_cents ? accent : "#56627a" }}>
            {deal.value_cents ? formatCents(deal.value_cents) : "no value"}
          </span>
          <span className="text-ink-faint">{timeAgo(deal.last_activity_at)}</span>
        </div>
        {previewMetadata(deal.metadata).map(([key, value]) => (
          <p key={key} className="mt-1 truncate text-[10px] text-ink-faint">
            {key}: <span className="text-ink-dim">{value}</span>
          </p>
        ))}
      </button>
      <div className="flex border-t border-line">
        <button
          type="button"
          disabled={!canMoveBack || busy}
          onClick={() => onMove(-1)}
          className="flex flex-1 items-center justify-center py-1 text-ink-faint transition hover:bg-panel hover:text-ink disabled:opacity-25"
          aria-label="Move to previous stage"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={!canMoveForward || busy}
          onClick={() => onMove(1)}
          className="flex flex-1 items-center justify-center border-l border-line py-1 transition hover:bg-panel disabled:opacity-25"
          style={{ color: accent }}
          aria-label="Advance to next stage"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
