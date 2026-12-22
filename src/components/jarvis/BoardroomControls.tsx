"use client";

import { useEffect, useState } from "react";
import { Loader2, Mic, MicOff, PhoneCall, PhoneOff, RotateCcw } from "lucide-react";
import { LIVE_VOICES, type LiveVoice } from "@/lib/live/shared";
import type { CallStatus } from "./useBoardroomCall";

const STATUS_PILL: Record<CallStatus, { label: string; color: string } | null> = {
  idle: null,
  connecting: { label: "Connecting...", color: "#06b6d4" },
  listening: { label: "Live · Listening", color: "#10b981" },
  speaking: { label: "Stratt Speaking", color: "#f59e0b" },
  tool: { label: "Executing Tool...", color: "#06b6d4" },
  ended: { label: "Disconnected", color: "#ef4444" },
};

/** Thumb-sized (44px) on phones, compact overlay on md+. */
const BUTTON = "flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3 text-sm transition md:min-h-0 md:py-1.5 md:text-xs";

function CallTimer({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  return (
    <span className="font-mono text-[11px] tabular-nums text-ink-dim">
      {String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

type BoardroomControlsProps = {
  status: CallStatus;
  active: boolean;
  muted: boolean;
  startedAt: number | null;
  wakeLocked: boolean;
  voice: LiveVoice;
  onVoiceChange: (voice: LiveVoice) => void;
  onStart: () => void;
  onReconnect: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
};

export function BoardroomControls({
  status,
  active,
  muted,
  startedAt,
  wakeLocked,
  voice,
  onVoiceChange,
  onStart,
  onReconnect,
  onEnd,
  onToggleMute,
}: BoardroomControlsProps) {
  const pill = STATUS_PILL[status];
  const connecting = status === "connecting";

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-obsidian/85 p-2 shadow-xl shadow-black/40 backdrop-blur md:flex-row md:flex-wrap md:items-center md:px-2 md:py-1.5">
      <div className="order-2 flex gap-2 md:order-1">
        {active ? (
          <button
            type="button"
            onClick={onEnd}
            className={`${BUTTON} flex-1 bg-signal-crimson font-semibold text-white hover:bg-signal-crimson/90 md:flex-none`}
          >
            <PhoneOff className="h-4 w-4 md:h-3.5 md:w-3.5" />
            {connecting ? "Cancel" : "End Call"}
          </button>
        ) : (
          <button
            type="button"
            onClick={onStart}
            className={`${BUTTON} flex-1 bg-signal-emerald font-semibold text-obsidian hover:bg-signal-emerald/90 md:flex-none`}
          >
            <PhoneCall className="h-4 w-4 md:h-3.5 md:w-3.5" />
            Start Boardroom Call
          </button>
        )}

        {status === "ended" && (
          <button
            type="button"
            onClick={onReconnect}
            className={`${BUTTON} flex-1 border border-signal-gold/50 font-medium text-signal-gold hover:bg-signal-gold/10 md:flex-none`}
          >
            <RotateCcw className="h-4 w-4 md:h-3.5 md:w-3.5" />
            Reconnect
          </button>
        )}

        {active && (
          <button
            type="button"
            onClick={onToggleMute}
            disabled={connecting}
            aria-pressed={muted}
            className={`${BUTTON} flex-1 border disabled:opacity-40 md:flex-none ${
              muted
                ? "border-signal-gold/60 bg-signal-gold/10 text-signal-gold"
                : "border-line text-ink-dim hover:text-ink"
            }`}
          >
            {muted ? <MicOff className="h-4 w-4 md:h-3.5 md:w-3.5" /> : <Mic className="h-4 w-4 md:h-3.5 md:w-3.5" />}
            {muted ? "Unmute" : "Mute Mic"}
          </button>
        )}
      </div>

      <div className="order-1 flex min-w-0 flex-wrap items-center gap-2 md:order-2 md:flex-1">
        {pill && (
          <span
            className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider"
            style={{ borderColor: `${pill.color}66`, color: pill.color, backgroundColor: `${pill.color}14` }}
          >
            {connecting ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <span
                className={`h-1.5 w-1.5 rounded-full ${status === "ended" ? "" : "animate-pulse"}`}
                style={{ backgroundColor: pill.color }}
              />
            )}
            {pill.label}
          </span>
        )}

        {active && startedAt && <CallTimer startedAt={startedAt} />}

        {active && wakeLocked && (
          <span
            className="rounded-full border border-ink-faint/40 px-1.5 py-px font-mono text-[9px] tracking-wider text-ink-faint"
            title="Screen wake lock held for this call"
          >
            WAKE
          </span>
        )}

        <label className="ml-auto flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-ink-faint">
          Voice
          <select
            value={voice}
            disabled={active}
            onChange={(event) => onVoiceChange(event.target.value as LiveVoice)}
            title={active ? "Voice is fixed for the current call" : "Stratt's voice for the next call"}
            className="min-h-11 rounded-md border border-line bg-panel px-2 text-base normal-case tracking-normal text-ink-dim outline-none disabled:opacity-50 md:min-h-0 md:px-1.5 md:py-1 md:text-[11px]"
          >
            {LIVE_VOICES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
