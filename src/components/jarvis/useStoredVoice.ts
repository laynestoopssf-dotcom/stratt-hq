"use client";

import { useCallback, useSyncExternalStore } from "react";
import { DEFAULT_LIVE_VOICE, LIVE_VOICES, type LiveVoice } from "@/lib/live/shared";

const STORAGE_KEY = "stratt.boardroom.voice";
const CHANGE_EVENT = "stratt-voice-change";

function read(): LiveVoice {
  const stored = window.localStorage.getItem(STORAGE_KEY);
  return (LIVE_VOICES as readonly string[]).includes(stored ?? "") ? (stored as LiveVoice) : DEFAULT_LIVE_VOICE;
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

/** Boardroom voice persisted in localStorage (server render uses the default). */
export function useStoredVoice() {
  const voice = useSyncExternalStore(subscribe, read, () => DEFAULT_LIVE_VOICE);
  const setVoice = useCallback((next: LiveVoice) => {
    window.localStorage.setItem(STORAGE_KEY, next);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);
  return [voice, setVoice] as const;
}
