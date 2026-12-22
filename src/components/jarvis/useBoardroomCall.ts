"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FunctionResponse, LiveServerMessage, Session } from "@google/genai";
import { useToast } from "@/components/ui/Toast";
import { MicCapture, CAPTURE_RATE } from "@/lib/audio/micCapture";
import { PcmPlayer } from "@/lib/audio/pcmPlayer";
import { analyserLevel, bytesToBase64 } from "@/lib/audio/pcm";
import { createUnlockedAudioContext, enterCallAudioSession } from "@/lib/audio/unlock";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";
import type { LiveTokenResponse, LiveVoice } from "@/lib/live/shared";
import { executeLiveTool } from "@/lib/live/tools";

export type CallStatus = "idle" | "connecting" | "listening" | "speaking" | "tool" | "ended";

export type TranscriptEntry =
  | { id: string; kind: "user" | "stratt"; text: string; final: boolean; typed?: boolean; interrupted?: boolean }
  | { id: string; kind: "tool"; callId: string; name: string; status: "running" | "done" | "error" | "cancelled"; summary?: string }
  | { id: string; kind: "event"; text: string };

const MAX_TRANSCRIPT = 200;

type Live = {
  session: Session;
  context: AudioContext;
  player: PcmPlayer;
  mic: MicCapture | null;
};

export function useBoardroomCall() {
  const toast = useToast();
  const [status, setStatus] = useState<CallStatus>("idle");
  const [muted, setMuted] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [model, setModel] = useState<string | null>(null);

  const levelRef = useRef(0);
  const liveRef = useRef<Live | null>(null);
  const statusRef = useRef<CallStatus>("idle");
  const mutedRef = useRef(false);
  const pendingToolsRef = useRef(new Set<string>());
  const userEndedRef = useRef(false);
  const goAwayRef = useRef(false);
  const setupDoneRef = useRef(false);
  const resumeHandleRef = useRef<string | null>(null);
  const frameRef = useRef(0);
  const attemptRef = useRef(0);
  const restoreAudioSessionRef = useRef<(() => void) | null>(null);

  const updateStatus = useCallback((next: CallStatus) => {
    if (statusRef.current === next) return;
    statusRef.current = next;
    setStatus(next);
  }, []);

  const pushEntry = useCallback((entry: TranscriptEntry) => {
    setTranscript((current) => [...current, entry].slice(-MAX_TRANSCRIPT));
  }, []);

  /** Streams transcription text into the open entry for that speaker, closing the other speaker's entry. */
  const appendSpeech = useCallback((kind: "user" | "stratt", text: string) => {
    setTranscript((current) => {
      const next = current.map((entry) =>
        (entry.kind === "user" || entry.kind === "stratt") && entry.kind !== kind && !entry.final
          ? { ...entry, final: true }
          : entry,
      );
      const openIndex = next.findLastIndex((entry) => entry.kind === kind && !entry.final);
      if (openIndex >= 0) {
        const open = next[openIndex] as Extract<TranscriptEntry, { kind: "user" | "stratt" }>;
        next[openIndex] = { ...open, text: open.text + text };
        return next;
      }
      return [...next, { id: crypto.randomUUID(), kind, text: text.trimStart(), final: false }].slice(-MAX_TRANSCRIPT);
    });
  }, []);

  const finalizeSpeech = useCallback((kind: "user" | "stratt", patch: { interrupted?: boolean } = {}) => {
    setTranscript((current) =>
      current.map((entry) => (entry.kind === kind && !entry.final ? { ...entry, final: true, ...patch } : entry)),
    );
  }, []);

  const patchTool = useCallback((callId: string, patch: Partial<Extract<TranscriptEntry, { kind: "tool" }>>) => {
    setTranscript((current) =>
      current.map((entry) => (entry.kind === "tool" && entry.callId === callId ? { ...entry, ...patch } : entry)),
    );
  }, []);

  const teardown = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    const live = liveRef.current;
    liveRef.current = null;
    if (live) {
      live.mic?.stop();
      live.player.dispose();
      void live.context.close().catch(() => {});
    }
    restoreAudioSessionRef.current?.();
    restoreAudioSessionRef.current = null;
    pendingToolsRef.current.clear();
    levelRef.current = 0;
    setStartedAt(null);
  }, []);

  /** Per-frame: derive speaking/listening/tool from real audio state and feed the orb's level. */
  const startMeter = useCallback(() => {
    const scratch = new Float32Array(1024);
    const tick = () => {
      const live = liveRef.current;
      if (!live) return;
      let next: CallStatus = "listening";
      let level = 0;
      if (pendingToolsRef.current.size > 0) {
        next = "tool";
        level = 0.15;
      } else if (live.player.playing) {
        next = "speaking";
        level = analyserLevel(live.player.analyser, scratch, 5);
      } else if (live.mic && !mutedRef.current) {
        level = analyserLevel(live.mic.analyser, scratch, 4);
      }
      levelRef.current = levelRef.current * 0.55 + level * 0.45;
      if (setupDoneRef.current) updateStatus(next);
      frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
  }, [updateStatus]);

  const runToolCalls = useCallback(
    async (session: Session, calls: NonNullable<LiveServerMessage["toolCall"]>["functionCalls"]) => {
      const responses = await Promise.all(
        (calls ?? []).map(async (call): Promise<FunctionResponse> => {
          const callId = call.id ?? crypto.randomUUID();
          pendingToolsRef.current.add(callId);
          pushEntry({ id: crypto.randomUUID(), kind: "tool", callId, name: call.name ?? "unknown", status: "running" });
          const outcome = await executeLiveTool(call.name, call.args);
          const cancelled = !pendingToolsRef.current.delete(callId);
          if (!cancelled) {
            patchTool(callId, outcome.ok ? { status: "done", summary: outcome.summary } : { status: "error", summary: outcome.error });
          }
          return {
            id: call.id,
            name: call.name,
            response: outcome.ok ? { output: outcome.output } : { error: outcome.error },
          };
        }),
      );
      if (liveRef.current?.session === session) session.sendToolResponse({ functionResponses: responses });
    },
    [patchTool, pushEntry],
  );

  const handleMessage = useCallback(
    (message: LiveServerMessage) => {
      const live = liveRef.current;
      if (message.setupComplete) setupDoneRef.current = true;

      if (message.sessionResumptionUpdate?.resumable && message.sessionResumptionUpdate.newHandle) {
        resumeHandleRef.current = message.sessionResumptionUpdate.newHandle;
      }
      if (message.goAway) {
        goAwayRef.current = true;
        toast({
          kind: "info",
          title: "Gemini will close this session shortly",
          body: `Live sessions rotate about every 10 minutes (${message.goAway.timeLeft ?? "soon"} left). Use Reconnect to continue where you left off.`,
        });
      }
      if (message.toolCall?.functionCalls?.length && live) {
        void runToolCalls(live.session, message.toolCall.functionCalls);
      }
      for (const id of message.toolCallCancellation?.ids ?? []) {
        pendingToolsRef.current.delete(id);
        patchTool(id, { status: "cancelled" });
      }

      const content = message.serverContent;
      if (!content) return;
      if (content.interrupted) {
        live?.player.interrupt();
        finalizeSpeech("stratt", { interrupted: true });
      }
      if (content.inputTranscription?.text) appendSpeech("user", content.inputTranscription.text);
      if (content.outputTranscription?.text) appendSpeech("stratt", content.outputTranscription.text);
      for (const part of content.modelTurn?.parts ?? []) {
        if (part.inlineData?.data && part.inlineData.mimeType?.startsWith("audio/")) {
          live?.player.enqueue(part.inlineData.data, part.inlineData.mimeType);
        }
      }
      if (content.turnComplete) finalizeSpeech("stratt");
    },
    [appendSpeech, finalizeSpeech, patchTool, runToolCalls, toast],
  );

  const start = useCallback(
    async (voice: LiveVoice, { resume = false }: { resume?: boolean } = {}) => {
      if (liveRef.current || statusRef.current === "connecting") return;
      const attempt = ++attemptRef.current;
      userEndedRef.current = false;
      goAwayRef.current = false;
      setupDoneRef.current = false;

      // Everything up to the first await runs inside the tap, which is the only window iOS allows for this.
      let context: AudioContext;
      try {
        context = createUnlockedAudioContext();
      } catch (err) {
        toast({ kind: "error", title: "Audio unavailable", body: err instanceof Error ? err.message : "Web Audio failed." });
        return;
      }
      restoreAudioSessionRef.current?.();
      restoreAudioSessionRef.current = enterCallAudioSession();
      updateStatus("connecting");
      const resumeHandle = resume ? resumeHandleRef.current : null;

      const abort = (title: string, body: string) => {
        void context.close().catch(() => {});
        teardown();
        updateStatus(resume ? "ended" : "idle");
        toast({ kind: "error", title, body });
      };

      const minted = await callStratt<LiveTokenResponse>("/api/stratt/live-token", {
        voice,
        ...(resumeHandle ? { resume_handle: resumeHandle } : {}),
      });
      if (attempt !== attemptRef.current) return void context.close().catch(() => {});
      if (!minted.ok) return abort(strattErrorTitle(minted.code, "Could not start the Boardroom Call"), minted.message);

      try {
        const { GoogleGenAI, Modality } = await import("@google/genai");
        const ai = new GoogleGenAI({ apiKey: minted.data.token, httpOptions: { apiVersion: minted.data.apiVersion } });
        const player = new PcmPlayer(context);

        const session = await ai.live.connect({
          model: minted.data.model,
          config: { responseModalities: [Modality.AUDIO] },
          callbacks: {
            onmessage: handleMessage,
            onerror: () => {},
            onclose: (event: CloseEvent) => {
              if (liveRef.current?.session !== session) return;
              const wasSetup = setupDoneRef.current;
              teardown();
              if (userEndedRef.current) return updateStatus("idle");
              if (resumeHandle && !wasSetup) resumeHandleRef.current = null;
              updateStatus("ended");
              finalizeSpeech("stratt");
              pushEntry({ id: crypto.randomUUID(), kind: "event", text: "Call disconnected" });
              toast({
                kind: goAwayRef.current ? "info" : "error",
                title: goAwayRef.current ? "Session rotated by Gemini" : "Boardroom Call dropped",
                body: `${event.reason || `Socket closed (${event.code})`}. Click Reconnect to resume.`,
              });
            },
          },
        });

        if (attempt !== attemptRef.current) {
          session.close();
          return void context.close().catch(() => {});
        }
        liveRef.current = { session, context, player, mic: null };
        setModel(minted.data.model);

        // The mic is only opened once the Live socket is up.
        const mic = await MicCapture.start(context, (pcm16) => {
          const live = liveRef.current;
          if (!live || mutedRef.current) return;
          live.session.sendRealtimeInput({ audio: { data: bytesToBase64(pcm16), mimeType: `audio/pcm;rate=${CAPTURE_RATE}` } });
        });
        if (liveRef.current?.session !== session) return mic.stop();
        liveRef.current.mic = mic;
        // iOS can re-suspend the context when the mic flips the audio route.
        if (context.state !== "running") void context.resume().catch(() => {});

        setStartedAt(Date.now());
        pushEntry({
          id: crypto.randomUUID(),
          kind: "event",
          text: resumeHandle ? "Reconnected - conversation resumed" : `Boardroom Call live (${minted.data.voice})`,
        });
        updateStatus("listening");
        startMeter();
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error";
        const micDenied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "NotFoundError");
        liveRef.current?.session.close();
        abort(micDenied ? "Microphone unavailable" : "Live connection failed", message);
      }
    },
    [finalizeSpeech, handleMessage, pushEntry, startMeter, teardown, toast, updateStatus],
  );

  const end = useCallback(() => {
    attemptRef.current++;
    userEndedRef.current = true;
    const session = liveRef.current?.session;
    teardown();
    session?.close();
    resumeHandleRef.current = null;
    finalizeSpeech("stratt");
    updateStatus("idle");
  }, [finalizeSpeech, teardown, updateStatus]);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    // Lets server-side voice activity detection close the user's turn instead of waiting on silence.
    if (next) liveRef.current?.session.sendRealtimeInput({ audioStreamEnd: true });
  }, []);

  /** Typed text during a call goes into the Live session so Stratt answers out loud. */
  const sendText = useCallback(
    (text: string) => {
      const live = liveRef.current;
      if (!live) return false;
      finalizeSpeech("user");
      pushEntry({ id: crypto.randomUUID(), kind: "user", text, final: true, typed: true });
      live.session.sendClientContent({ turns: [{ role: "user", parts: [{ text }] }], turnComplete: true });
      return true;
    },
    [finalizeSpeech, pushEntry],
  );

  const clearTranscript = useCallback(() => setTranscript([]), []);

  // iOS marks the context "interrupted" when the app is backgrounded or a phone call lands.
  useEffect(() => {
    const onVisibility = () => {
      const context = liveRef.current?.context;
      if (document.visibilityState === "visible" && context && context.state !== "running") {
        void context.resume().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(
    () => () => {
      userEndedRef.current = true;
      const session = liveRef.current?.session;
      teardown();
      session?.close();
    },
    [teardown],
  );

  const active = status === "connecting" || status === "listening" || status === "speaking" || status === "tool";
  return {
    status,
    active,
    muted,
    startedAt,
    transcript,
    model,
    levelRef,
    canResume: status === "ended",
    start,
    end,
    toggleMute,
    sendText,
    clearTranscript,
  };
}
