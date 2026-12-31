"use client";

import { useRef, useState } from "react";
import { ShieldAlert, TrendingUp } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { formatCents } from "@/lib/format";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { WORKSPACES, WORKSPACE_ORDER, humanize, type WorkspaceSlug } from "@/lib/workspaces";
import type { Tables } from "@/types/database";
import { moveDealToStage } from "./advanceDeal";
import { DealCard } from "./DealCard";
import { DealInspector } from "./DealInspector";
import { LeadFinderModal } from "./LeadFinderModal";
import { NewLeadModal } from "./NewLeadModal";
import { PurgeSamplesButton } from "./PurgeSamplesButton";

const UNMAPPED = "__unmapped__";
const HIGHLIGHT_MS = 8000;

export function PipelinesView() {
  const toast = useToast();
  const { rows: deals, loading, error, patchLocal, upsertLocal } = useRealtimeTable("pipeline_deals", {
    orderBy: "last_activity_at",
  });
  const [active, setActive] = useState<WorkspaceSlug>("centravity");
  const [trackByWorkspace, setTrackByWorkspace] = useState<Partial<Record<WorkspaceSlug, string>>>({});
  const [openDealId, setOpenDealId] = useState<string | null>(null);
  const [busyDealId, setBusyDealId] = useState<string | null>(null);
  const [modal, setModal] = useState<"new_lead" | "lead_finder" | null>(null);
  const [highlighted, setHighlighted] = useState<Set<string>>(new Set());
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Pulls fresh cards in immediately (realtime may lag) and rings them on the board for a few seconds. */
  async function spotlight(dealIds: string[]) {
    if (!dealIds.length) return;
    const { data } = await getSupabaseBrowserClient().from("pipeline_deals").select().in("id", dealIds);
    data?.forEach(upsertLocal);
    setHighlighted(new Set(dealIds));
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlighted(new Set()), HIGHLIGHT_MS);
  }

  const workspace = WORKSPACES[active];
  const trackKey = trackByWorkspace[active] ?? workspace.tracks[0].key;
  const track = workspace.tracks.find((candidate) => candidate.key === trackKey);
  const workspaceDeals = deals.filter((deal) => deal.workspace_id === active);
  const trackDeals = workspaceDeals.filter((deal) => deal.track === trackKey);
  const stages = track?.stages ?? [];
  const unmapped = trackDeals.filter((deal) => !stages.includes(deal.stage));
  const columns = unmapped.length ? [...stages, UNMAPPED] : stages;
  const openDeal = deals.find((deal) => deal.id === openDealId) ?? null;
  const pipelineValue = workspaceDeals.reduce((sum, deal) => sum + deal.value_cents, 0);

  async function moveTo(deal: Tables<"pipeline_deals">, stage: string) {
    if (stage === deal.stage) return;
    setBusyDealId(deal.id);
    const { data, suppressed, error: updateError } = await moveDealToStage(deal, stage);
    setBusyDealId(null);
    if (updateError || !data) {
      toast({ kind: "error", title: "Stage change failed", body: updateError?.message });
      return;
    }
    patchLocal(deal.id, data);
    toast({
      kind: "success",
      title: `${deal.entity_name}`,
      body: `Moved to ${humanize(stage)}${suppressed.length ? `. Cancelled unsent outreach step${suppressed.length === 1 ? "" : "s"} ${suppressed.join(", ")}.` : ""}`,
    });
  }

  function step(deal: Tables<"pipeline_deals">, direction: -1 | 1) {
    const index = stages.indexOf(deal.stage);
    const next = stages[index + direction];
    if (index >= 0 && next) void moveTo(deal, next);
  }

  return (
    <div className="mx-auto max-w-[1600px]">
      <header className="mb-4 flex items-center gap-2">
        <TrendingUp className="h-4 w-4 text-signal-cyan" />
        <h1 className="font-mono text-xs font-semibold uppercase tracking-[0.25em] text-ink">
          Sales Pipelines &amp; CRM
        </h1>
        <span className="font-mono text-[10px] text-ink-faint">{loading ? "syncing" : "live"}</span>
      </header>

      <div className="mb-4 flex gap-1 overflow-x-auto rounded-xl border border-line bg-panel/60 p-1">
        {WORKSPACE_ORDER.map((slug) => {
          const config = WORKSPACES[slug];
          const selected = slug === active;
          const count = deals.filter((deal) => deal.workspace_id === slug).length;
          return (
            <button
              key={slug}
              type="button"
              onClick={() => setActive(slug)}
              className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs transition ${
                selected ? "bg-panel-raised text-ink" : "text-ink-dim hover:text-ink"
              }`}
              style={selected ? { boxShadow: `inset 0 -2px 0 ${config.accent}` } : undefined}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: config.accent }} />
              {config.label}
              <span className="font-mono text-[10px] text-ink-faint">{count}</span>
              {config.airGapped && (
                <span className="rounded border border-signal-gold/50 bg-signal-gold/10 px-1 font-mono text-[9px] font-semibold tracking-wider text-signal-gold">
                  [AIR-GAP WALL]
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div>
          <h2 className="text-lg font-semibold" style={{ color: workspace.accent }}>
            {workspace.label}
          </h2>
          <p className="text-xs text-ink-dim">{workspace.tagline}</p>
        </div>
        {workspace.tracks.length > 1 && (
          <div className="flex gap-1 rounded-lg border border-line bg-panel/60 p-1">
            {workspace.tracks.map((candidate) => (
              <button
                key={candidate.key}
                type="button"
                onClick={() => setTrackByWorkspace((current) => ({ ...current, [active]: candidate.key }))}
                className={`rounded-md px-2.5 py-1 text-[11px] transition ${
                  candidate.key === trackKey ? "bg-panel-raised text-ink" : "text-ink-dim hover:text-ink"
                }`}
              >
                {candidate.label}
              </button>
            ))}
          </div>
        )}
        <dl className="ml-auto flex gap-6 font-mono text-[11px]">
          <div>
            <dt className="text-ink-faint uppercase tracking-wider">Records</dt>
            <dd className="text-ink">{workspaceDeals.length}</dd>
          </div>
          <div>
            <dt className="text-ink-faint uppercase tracking-wider">Value</dt>
            <dd style={{ color: workspace.accent }}>{formatCents(pipelineValue)}</dd>
          </div>
        </dl>
      </div>

      {active === "centravity" && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setModal("new_lead")}
            className="flex items-center gap-1.5 rounded-md bg-signal-cyan px-3 py-1.5 text-[11px] font-semibold text-obsidian transition hover:bg-signal-cyan/90"
          >
            + New Lead
          </button>
          <button
            type="button"
            onClick={() => setModal("lead_finder")}
            className="flex items-center gap-1.5 rounded-md border border-signal-cyan/50 px-3 py-1.5 text-[11px] font-semibold text-signal-cyan transition hover:bg-signal-cyan/10"
          >
            🔍 Find Agency Leads
          </button>
          <div className="ml-auto">
            <PurgeSamplesButton />
          </div>
        </div>
      )}

      {workspace.airGapped && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-signal-gold/40 bg-signal-gold/5 px-3 py-2 text-xs text-ink-dim">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-signal-gold" />
          <p>
            <span className="font-mono font-semibold text-signal-gold">[AIR-GAP WALL]</span> Top-of-funnel
            marketing and partner handoff only. No policyholder PII and no carrier or quoting data; the
            database rejects deals carrying those fields.
          </p>
        </div>
      )}

      {error && (
        <p className="mb-4 rounded-md border border-signal-crimson/40 bg-signal-crimson/10 px-3 py-2 text-xs text-signal-crimson">
          {error}
        </p>
      )}

      <div className="grid auto-cols-[minmax(220px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-3">
        {columns.map((stage) => {
          const isUnmapped = stage === UNMAPPED;
          const columnDeals = isUnmapped ? unmapped : trackDeals.filter((deal) => deal.stage === stage);
          const total = columnDeals.reduce((sum, deal) => sum + deal.value_cents, 0);
          return (
            <div key={stage} className="flex min-h-[240px] flex-col rounded-xl border border-line bg-panel/50">
              <header className="border-b border-line px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="truncate text-xs font-medium text-ink">
                    {isUnmapped ? "Unmapped stage" : humanize(stage)}
                  </h3>
                  <span className="font-mono text-[10px] text-ink-faint">{columnDeals.length}</span>
                </div>
                <p className="font-mono text-[10px]" style={{ color: total ? workspace.accent : "#56627a" }}>
                  {formatCents(total)}
                </p>
              </header>
              <div className="flex flex-1 flex-col gap-2 p-2">
                {columnDeals.map((deal) => {
                  const index = stages.indexOf(deal.stage);
                  return (
                    <DealCard
                      key={deal.id}
                      deal={deal}
                      accent={workspace.accent}
                      canMoveBack={index > 0}
                      canMoveForward={index >= 0 && index < stages.length - 1}
                      busy={busyDealId === deal.id}
                      highlighted={highlighted.has(deal.id)}
                      onMove={(direction) => step(deal, direction)}
                      onOpen={() => setOpenDealId(deal.id)}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {openDeal && (
        <DealInspector
          deal={openDeal}
          workspace={WORKSPACES[openDeal.workspace_id]}
          track={WORKSPACES[openDeal.workspace_id].tracks.find((candidate) => candidate.key === openDeal.track)}
          busy={busyDealId === openDeal.id}
          onStageChange={(stage) => void moveTo(openDeal, stage)}
          onClose={() => setOpenDealId(null)}
        />
      )}

      <NewLeadModal
        open={modal === "new_lead"}
        accent={WORKSPACES.centravity.accent}
        onClose={() => setModal(null)}
        onOpenDeal={(dealId) => {
          setModal(null);
          setTrackByWorkspace((current) => ({ ...current, centravity: WORKSPACES.centravity.tracks[0].key }));
          void spotlight([dealId]).then(() => setOpenDealId(dealId));
        }}
      />
      <LeadFinderModal
        open={modal === "lead_finder"}
        accent={WORKSPACES.centravity.accent}
        onClose={() => setModal(null)}
        onImported={(dealIds) => void spotlight(dealIds)}
      />
    </div>
  );
}
