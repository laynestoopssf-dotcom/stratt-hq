"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { useRealtimeTable } from "@/hooks/useRealtimeTable";
import { HANDOFF_STATUSES } from "@/lib/qRelay";
import { humanize } from "@/lib/workspaces";
import type { Enums } from "@/types/database";
import { HANDOFF_COLORS, HandoffCard } from "./HandoffCard";
import { QSpecForm } from "./QSpecForm";

export function RelayDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { rows, loading, error, upsertLocal } = useRealtimeTable("dev_handoffs", {
    orderBy: "updated_at",
  });
  const [composing, setComposing] = useState(false);
  const [filter, setFilter] = useState<Enums<"handoff_status"> | "all">("all");
  const visible = filter === "all" ? rows : rows.filter((row) => row.status === filter);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width="lg"
      accent="#06b6d4"
      title="Stratt <-> Q Relay"
      subtitle="Q-SPEC tickets for Cursor, live via Supabase Realtime + MCP"
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setComposing((value) => !value)}
          className="flex items-center gap-1.5 rounded-md border border-signal-cyan/50 px-3 py-1.5 text-xs font-medium text-signal-cyan transition hover:bg-signal-cyan/10"
        >
          {composing ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {composing ? "Close" : "New Q-SPEC"}
        </button>
        <div className="ml-auto flex gap-1 font-mono text-[10px]">
          {(["all", ...HANDOFF_STATUSES] as const).map((status) => {
            const count = status === "all" ? rows.length : rows.filter((row) => row.status === status).length;
            const color = status === "all" ? "#e6edf7" : HANDOFF_COLORS[status];
            return (
              <button
                key={status}
                type="button"
                onClick={() => setFilter(status)}
                className="rounded px-2 py-1 transition"
                style={filter === status ? { backgroundColor: `${color}1f`, color } : { color: "#56627a" }}
              >
                {humanize(status)} {count}
              </button>
            );
          })}
        </div>
      </div>

      {composing && (
        <div className="mb-4">
          <QSpecForm
            onCreated={(row) => {
              upsertLocal(row);
              setComposing(false);
            }}
          />
        </div>
      )}

      {loading && <p className="text-xs text-ink-faint">Loading handoffs...</p>}
      {error && <p className="text-xs text-signal-crimson">{error}</p>}
      {!loading && visible.length === 0 && <p className="text-xs text-ink-faint">No handoffs in this view.</p>}

      <div className="space-y-3">
        {visible.map((handoff) => (
          <HandoffCard key={handoff.id} handoff={handoff} onPatched={upsertLocal} />
        ))}
      </div>
    </Drawer>
  );
}
