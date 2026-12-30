"use client";

import { ShieldAlert } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { Badge } from "@/components/ui/Badge";
import { JsonBlock } from "@/components/ui/JsonBlock";
import { DealOutreachPanel } from "@/components/outreach/DealOutreachPanel";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { formatCents, shortId, timeAgo } from "@/lib/format";
import { humanize, type PipelineTrack, type WorkspaceConfig } from "@/lib/workspaces";
import type { Tables } from "@/types/database";

type DealInspectorProps = {
  deal: Tables<"pipeline_deals"> | null;
  workspace: WorkspaceConfig;
  track: PipelineTrack | undefined;
  busy: boolean;
  onStageChange: (stage: string) => void;
  onClose: () => void;
};

export function DealInspector({ deal, workspace, track, busy, onStageChange, onClose }: DealInspectorProps) {
  if (!deal) return null;
  const stages = track?.stages ?? [];
  const stageOptions = stages.includes(deal.stage) ? stages : [deal.stage, ...stages];

  return (
    <Drawer
      open
      onClose={onClose}
      width={deal.workspace_id === "centravity" ? "lg" : "md"}
      accent={workspace.accent}
      title={deal.entity_name}
      subtitle={
        <div className="flex flex-wrap items-center gap-2">
          <Badge color={workspace.accent}>{workspace.label}</Badge>
          <Badge color="#8b98b0">{track?.label ?? humanize(deal.track)}</Badge>
          {workspace.airGapped && <Badge color="#f59e0b">air-gap wall</Badge>}
        </div>
      }
    >
      <div className="space-y-5">
        {workspace.airGapped && (
          <div className="flex gap-2 rounded-lg border border-signal-gold/40 bg-signal-gold/5 p-3 text-xs text-ink-dim">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-signal-gold" />
            <p>
              Partner business metadata only. Policyholder PII and carrier, policy, premium, or quote
              fields are rejected by the database.
            </p>
          </div>
        )}

        <section>
          <SectionLabel>Stage</SectionLabel>
          <select
            value={deal.stage}
            disabled={busy}
            onChange={(e) => onStageChange(e.target.value)}
            className="w-full rounded-md border border-line bg-obsidian px-3 py-2 text-sm text-ink outline-none focus:border-signal-cyan/50"
          >
            {stageOptions.map((stage) => (
              <option key={stage} value={stage}>
                {humanize(stage)}
              </option>
            ))}
          </select>
        </section>

        <section>
          <SectionLabel>Deal record</SectionLabel>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <dt className="text-ink-faint">Value</dt>
            <dd className="font-mono text-ink">{formatCents(deal.value_cents)}</dd>
            <dt className="text-ink-faint">Last activity</dt>
            <dd className="text-ink-dim">{timeAgo(deal.last_activity_at)}</dd>
            <dt className="text-ink-faint">Created</dt>
            <dd className="text-ink-dim">{timeAgo(deal.created_at)}</dd>
            <dt className="text-ink-faint">Deal ID</dt>
            <dd className="font-mono text-ink-dim">{shortId(deal.id)}</dd>
          </dl>
        </section>

        {deal.workspace_id === "centravity" && <DealOutreachPanel key={deal.id} deal={deal} />}

        <section>
          <SectionLabel>Metadata</SectionLabel>
          <JsonBlock value={deal.metadata} />
        </section>
      </div>
    </Drawer>
  );
}
