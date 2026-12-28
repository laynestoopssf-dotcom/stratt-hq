"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";
import { MemoryDrawer } from "@/components/memory/MemoryDrawer";
import { useToast } from "@/components/ui/Toast";
import { useWakeLock } from "@/hooks/useWakeLock";
import { WORKSPACES } from "@/lib/workspaces";
import type { Directive } from "@/lib/schemas/directive";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import type { DispatchResult } from "@/lib/stratt/types";
import { JarvisCore } from "./JarvisCore";
import { DirectiveBar } from "./DirectiveBar";
import { BoardroomControls } from "./BoardroomControls";
import { LiveTranscript } from "./LiveTranscript";
import { JARVIS_STATES, JARVIS_STATE_COLORS, type JarvisState } from "./types";
import { useAudioLevel } from "./useAudioLevel";
import { useBoardroomCall, type CallStatus } from "./useBoardroomCall";
import { useStoredVoice } from "./useStoredVoice";

const CALL_ORB_STATE: Record<CallStatus, JarvisState> = {
  idle: "idle",
  connecting: "routing",
  listening: "listening",
  speaking: "speaking",
  tool: "routing",
  ended: "alert",
};

/** Typed directives during a call are spoken to Stratt, carrying the vault/playbook the chip or selector chose. */
function directiveAsSpeech({ directive, workspace_id, skill_id }: Directive) {
  const parts = [directive];
  if (workspace_id) parts.push(`(vault: ${WORKSPACES[workspace_id].label})`);
  if (skill_id) parts.push(`Use the ${skill_id} playbook.`);
  return parts.join(" ");
}

export function JarvisPanel() {
  const toast = useToast();
  const [state, setState] = useState<JarvisState>("idle");
  const [busy, setBusy] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const timersRef = useRef<number[]>([]);
  const audio = useAudioLevel();
  const call = useBoardroomCall();
  const [voice, setVoice] = useStoredVoice();
  const wakeLocked = useWakeLock(call.active);

  useEffect(() => () => timersRef.current.forEach((id) => window.clearTimeout(id)), []);

  useEffect(() => {
    if (audio.error) toast({ kind: "error", title: "Microphone unavailable", body: audio.error });
  }, [audio.error, toast]);

  function clearTimers() {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }

  function selectState(next: JarvisState) {
    clearTimers();
    setState(next);
  }

  function startCall(resume = false) {
    clearTimers();
    setState("idle");
    if (audio.active) audio.stop();
    void call.start(voice, { resume });
  }

  async function handleDirective(directive: Directive) {
    if (call.active) {
      if (!call.sendText(directiveAsSpeech(directive))) {
        toast({ kind: "info", title: "Call still connecting", body: "Send again once Stratt is live." });
      }
      return;
    }

    clearTimers();
    setBusy(true);
    setState("routing");

    const result = await callStratt<DispatchResult>("/api/stratt/dispatch", directive);
    setBusy(false);

    if (!result.ok) {
      setState("alert");
      toast({ kind: "error", title: strattErrorTitle(result.code, "Dispatch failed"), body: result.message });
      return;
    }

    const mission = result.data;
    const vault = WORKSPACES[mission.workspace_id].label;
    const healed = mission.attempts === 2 ? " after one self-heal revision" : "";

    if (mission.passed) {
      setState("speaking");
      timersRef.current.push(window.setTimeout(() => setState("idle"), 3500));
      toast({
        kind: "success",
        title: `Mission ready for approval (${vault})`,
        body: `Critic passed${healed} with score ${mission.score.toFixed(2)}. ${mission.routing_reason}`,
      });
    } else {
      setState("alert");
      toast({
        kind: "error",
        title: `Critic blocked the ${vault} mission`,
        body: `Failed after ${mission.attempts} attempt${mission.attempts > 1 ? "s" : ""}. ${
          mission.violations.slice(0, 2).join("; ") || "See critic notes on the Mission Board."
        }`,
      });
    }
  }

  function handleFocus(focused: boolean) {
    if (call.active) return;
    setState((current) => {
      if (focused && current === "idle") return "listening";
      if (!focused && current === "listening") return "idle";
      return current;
    });
  }

  const inCall = call.active || call.status === "ended";
  const orbState = inCall ? CALL_ORB_STATE[call.status] : state;
  const stateColor = JARVIS_STATE_COLORS[orbState];

  return (
    <section className="relative overflow-hidden rounded-xl border border-line bg-panel/70">
      <div className="pointer-events-none absolute top-3 right-4 left-4 z-10 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.25em] md:right-auto">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: stateColor }} />
        <span className="shrink-0 text-ink-faint">Jarvis Core</span>
        <span className="truncate" style={{ color: stateColor }}>
          {call.active ? `boardroom call${call.model ? ` · ${call.model}` : ""}` : busy ? "routing - stratt core live" : orbState}
        </span>
      </div>

      {!call.active && (
        <div className="absolute top-2.5 right-3 z-10 hidden items-center gap-1 md:flex">
          {JARVIS_STATES.map((option) => (
            <button
              key={option}
              type="button"
              disabled={busy}
              onClick={() => selectState(option)}
              className={`rounded px-2 py-1 font-mono text-[10px] uppercase tracking-wider transition disabled:opacity-40 ${
                state === option ? "bg-panel-raised" : "text-ink-faint hover:text-ink-dim"
              }`}
              style={state === option ? { color: JARVIS_STATE_COLORS[option] } : undefined}
            >
              {option}
            </button>
          ))}
          <button
            type="button"
            onClick={() => (audio.active ? audio.stop() : audio.start())}
            className={`ml-1 rounded-md border p-1.5 transition ${
              audio.active
                ? "border-signal-cyan/60 bg-signal-cyan/10 text-signal-cyan"
                : "border-line text-ink-faint hover:text-ink"
            }`}
            title={audio.active ? "Disable mic reactivity" : "Enable mic reactivity"}
            aria-label="Toggle microphone reactivity"
          >
            {audio.active ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
          </button>
        </div>
      )}

      <div className="relative">
        <div className="h-[230px] w-full md:h-[340px]">
          <JarvisCore
            state={orbState}
            levelRef={call.active ? call.levelRef : audio.levelRef}
            liveAudio={call.active}
          />
        </div>
        <div className="px-3 pb-3 md:absolute md:inset-x-3 md:bottom-3 md:z-10 md:p-0">
          <BoardroomControls
            status={call.status}
            active={call.active}
            muted={call.muted}
            startedAt={call.startedAt}
            wakeLocked={wakeLocked}
            voice={voice}
            onVoiceChange={setVoice}
            onStart={() => startCall(false)}
            onReconnect={() => startCall(true)}
            onEnd={call.end}
            onToggleMute={call.toggleMute}
          />
        </div>
      </div>

      <LiveTranscript
        entries={call.transcript}
        live={call.active}
        onClear={call.clearTranscript}
        onOpenMemory={() => setMemoryOpen(true)}
      />
      <MemoryDrawer open={memoryOpen} onClose={() => setMemoryOpen(false)} />

      <div className="relative border-t border-line bg-panel/80 p-3">
        <DirectiveBar
          busy={busy}
          liveMode={call.active}
          onDirective={handleDirective}
          onError={(message) => toast({ kind: "error", title: "Directive rejected", body: message })}
          onFocusChange={handleFocus}
        />
      </div>
    </section>
  );
}
