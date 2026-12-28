"use client";

import { Crown, ShieldCheck, UserCog } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { AgentNameEditor } from "@/components/agents/AgentNameEditor";
import { Badge } from "@/components/ui/Badge";
import { JsonBlock } from "@/components/ui/JsonBlock";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { WORKSPACES, WORKSPACE_ORDER, humanize } from "@/lib/workspaces";

export function ExecutiveOrgDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { rows, loading, error, patchLocal } = useRealtimeTable("agent_cards", {
    orderBy: "agent_key",
    ascending: true,
    realtime: false,
  });

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width="lg"
      accent="#10b981"
      title="Executive Org"
      subtitle={`A2A registry - ${rows.length} agent cards across 5 vaults`}
    >
      <div className="mb-5 flex items-center gap-3 rounded-lg border border-signal-emerald/30 bg-signal-emerald/5 px-4 py-3">
        <Crown className="h-4 w-4 text-signal-emerald" />
        <div className="text-xs">
          <p className="font-medium text-ink">Tier 1 - CEO (Layne) + Stratt Core</p>
          <p className="text-ink-dim">Gemini router. Defined in code; routes each directive to one vault supervisor.</p>
        </div>
      </div>

      {loading && <p className="text-xs text-ink-faint">Loading agent cards...</p>}
      {error && <p className="text-xs text-signal-crimson">{error}</p>}

      <div className="space-y-5">
        {WORKSPACE_ORDER.map((slug) => {
          const workspace = WORKSPACES[slug];
          const cards = rows
            .filter((card) => card.workspace_id === slug)
            .sort((a, b) => (a.role === "supervisor" ? -1 : b.role === "supervisor" ? 1 : 0));
          if (cards.length === 0) return null;

          return (
            <section key={slug}>
              <SectionLabel>
                <span style={{ color: workspace.accent }}>{workspace.label}</span> - Tier 2
              </SectionLabel>
              <div className="space-y-2">
                {cards.map((card) => {
                  const Icon = card.role === "critic" ? ShieldCheck : UserCog;
                  return (
                    <details
                      key={card.id}
                      className="group rounded-lg border border-line bg-panel-raised/60 px-4 py-3"
                    >
                      <summary className="flex cursor-pointer list-none items-start gap-3">
                        <Icon
                          className="mt-0.5 h-4 w-4 shrink-0"
                          style={{ color: card.role === "critic" ? "#f59e0b" : workspace.accent }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <AgentNameEditor card={card} onRenamed={(name) => patchLocal(card.id, { name })} />
                            <Badge color={card.role === "critic" ? "#f59e0b" : workspace.accent}>
                              {card.role}
                            </Badge>
                            {!card.is_active && <Badge color="#56627a">inactive</Badge>}
                          </div>
                          <p className="mt-0.5 text-xs text-ink-dim">{card.description}</p>
                          <div className="mt-2 flex flex-wrap gap-1">
                            {card.capabilities.map((capability) => (
                              <span
                                key={capability}
                                className="rounded bg-obsidian px-1.5 py-0.5 font-mono text-[10px] text-ink-dim"
                              >
                                {humanize(capability)}
                              </span>
                            ))}
                          </div>
                        </div>
                      </summary>
                      <div className="mt-3 space-y-3 border-t border-line pt-3">
                        <div>
                          <SectionLabel>Allowed tools</SectionLabel>
                          <div className="flex flex-wrap gap-1">
                            {card.allowed_tools.map((tool) => (
                              <code
                                key={tool}
                                className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-signal-cyan"
                              >
                                {tool}
                              </code>
                            ))}
                          </div>
                        </div>
                        <div>
                          <SectionLabel>Agent card</SectionLabel>
                          <JsonBlock value={card.card} />
                        </div>
                      </div>
                    </details>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </Drawer>
  );
}
