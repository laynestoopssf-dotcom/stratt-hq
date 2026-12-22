"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { WORKSPACES } from "@/lib/workspaces";
import type { Directive } from "@/lib/schemas/directive";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import type { DispatchResult } from "@/lib/stratt/types";
import { JarvisCore } from "./JarvisCore";
import { DirectiveBar } from "./DirectiveBar";
import { JARVIS_STATES, JARVIS_STATE_COLORS, type JarvisState } from "./types";
import { useAudioLevel } from "./useAudioLevel";

export function JarvisPanel() {
  const toast = useToast();
  const [state, setState] = useState<JarvisState>("idle");
  const [busy, setBusy] = useState(false);
  const timersRef = useRef<number[]>([]);
  const audio = useAudioLevel();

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

  async function handleDirective(directive: Directive) {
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
    setState((current) => {
      if (focused && current === "idle") return "listening";
      if (!focused && current === "listening") return "idle";
      return current;
    });
  }

  const stateColor = JARVIS_STATE_COLORS[state];

  return (
    <section className="relative overflow-hidden rounded-xl border border-line bg-panel/70">
      <div className="absolute top-3 left-4 z-10 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.25em]">
        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: stateColor }} />
        <span className="text-ink-faint">Jarvis Core</span>
        <span style={{ color: stateColor }}>{busy ? "routing - stratt core live" : state}</span>
      </div>

      <div className="absolute top-2.5 right-3 z-10 flex items-center gap-1">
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

      <div className="h-[340px] w-full">
        <JarvisCore state={state} levelRef={audio.levelRef} />
      </div>

      <div className="relative border-t border-line bg-panel/80 p-3">
        <DirectiveBar
          busy={busy}
          onDirective={handleDirective}
          onError={(message) => toast({ kind: "error", title: "Directive rejected", body: message })}
          onFocusChange={handleFocus}
        />
      </div>
    </section>
  );
}
