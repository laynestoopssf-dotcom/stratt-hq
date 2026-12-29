"use client";

import { useEffect, useRef, useState } from "react";
import { Ban, Brain, Check, ChevronDown, ChevronUp, Keyboard, Loader2, Trash2, Wrench, X } from "lucide-react";
import type { LiveToolName } from "@/lib/live/shared";
import type { TranscriptEntry } from "./useBoardroomCall";

const TOOL_LABELS: Record<LiveToolName, string> = {
  get_cockpit_briefing: "Cockpit briefing",
  get_agent_workforce: "Agent workforce",
  get_brand_wiki: "Brand wiki",
  dispatch_mission: "Dispatch mission",
  decide_mission: "Decide mission",
  dispatch_q_spec: "Q-SPEC",
  remember_executive_note: "Remembered",
  search_stratt_memory: "Memory recall",
  update_agent_profile: "Agent profile",
  update_brand_wiki: "Wiki edit",
  manage_pipeline_deal: "Pipeline deal",
  send_approved_outreach: "Outreach send",
  promote_to_kdp_studio: "KDP Book Studio",
  send_reel_to_lorretta: "Reel to Lorretta",
  sync_executive_doc: "Google Doc sync",
};

const toolLabel = (name: string) => TOOL_LABELS[name as LiveToolName] ?? name;

function ToolBadge({ entry }: { entry: Extract<TranscriptEntry, { kind: "tool" }> }) {
  const tone = {
    running: { color: "#06b6d4", icon: <Loader2 className="h-3 w-3 animate-spin" /> },
    done: { color: "#10b981", icon: <Check className="h-3 w-3" /> },
    error: { color: "#ef4444", icon: <X className="h-3 w-3" /> },
    cancelled: { color: "#8b98b0", icon: <Ban className="h-3 w-3" /> },
  }[entry.status];
  return (
    <div className="flex justify-center">
      <span
        className="inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px]"
        style={{ borderColor: `${tone.color}55`, color: tone.color, backgroundColor: `${tone.color}12` }}
        title={entry.summary}
      >
        <Wrench className="h-3 w-3" />
        {toolLabel(entry.name)}
        {tone.icon}
        {entry.summary && <span className="truncate text-ink-dim">{entry.summary}</span>}
      </span>
    </div>
  );
}

export function LiveTranscript({
  entries,
  live,
  onClear,
  onOpenMemory,
}: {
  entries: TranscriptEntry[];
  live: boolean;
  onClear: () => void;
  onOpenMemory: () => void;
}) {
  const [open, setOpen] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries, open]);

  if (!live && entries.length === 0) return null;

  return (
    <div className="border-t border-line bg-obsidian/60">
      <div className="flex items-center gap-2 px-3 py-1.5">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-faint transition hover:text-ink-dim"
          aria-expanded={open}
        >
          {open ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
          Live Transcript
          <span className="tracking-normal normal-case">({entries.filter((entry) => entry.kind !== "event").length})</span>
        </button>
        <button
          type="button"
          onClick={onOpenMemory}
          className="ml-auto flex min-h-11 items-center gap-1 text-[10px] text-ink-faint transition hover:text-signal-indigo md:min-h-0"
        >
          <Brain className="h-3 w-3" />
          Memory
        </button>
        {!live && entries.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="flex min-h-11 items-center gap-1 text-[10px] text-ink-faint transition hover:text-ink md:min-h-0"
          >
            <Trash2 className="h-3 w-3" />
            Clear
          </button>
        )}
      </div>

      {open && (
        <div ref={scrollRef} className="max-h-44 space-y-1.5 overflow-y-auto px-3 pb-3">
          {entries.length === 0 && <p className="text-[11px] text-ink-faint">Say hello to Stratt...</p>}
          {entries.map((entry) => {
            if (entry.kind === "tool") return <ToolBadge key={entry.id} entry={entry} />;
            if (entry.kind === "event") {
              return (
                <p key={entry.id} className="text-center font-mono text-[10px] text-ink-faint">
                  {entry.text}
                </p>
              );
            }
            const stratt = entry.kind === "stratt";
            return (
              <div key={entry.id} className={`flex ${stratt ? "justify-start" : "justify-end"}`}>
                <p
                  className={`max-w-[85%] rounded-lg px-2.5 py-1.5 text-xs leading-relaxed ${
                    stratt
                      ? "border border-signal-gold/25 bg-signal-gold/5 text-ink"
                      : "border border-signal-emerald/25 bg-signal-emerald/5 text-ink-dim"
                  } ${entry.final ? "" : "opacity-80"}`}
                >
                  <span className="mr-1.5 font-mono text-[9px] uppercase tracking-wider" style={{ color: stratt ? "#f59e0b" : "#10b981" }}>
                    {stratt ? "Stratt" : "Layne"}
                  </span>
                  {entry.kind === "user" && entry.typed && <Keyboard className="mr-1 inline h-3 w-3 text-ink-faint" />}
                  {entry.text}
                  {entry.interrupted && <span className="ml-1 text-ink-faint">- interrupted</span>}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
