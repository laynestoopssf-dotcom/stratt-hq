"use client";

import { useEffect, useState } from "react";

/**
 * Holds a screen wake lock while `enabled`. The OS drops the lock whenever the page is hidden, so it is
 * re-acquired on return to the foreground. Silently does nothing where the Wake Lock API is unavailable.
 * Returns whether a lock is currently held.
 */
export function useWakeLock(enabled: boolean): boolean {
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (!enabled || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    let disposed = false;

    const acquire = async () => {
      if (disposed || sentinel || document.visibilityState !== "visible") return;
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (disposed) return void lock.release().catch(() => {});
        sentinel = lock;
        setHeld(true);
        lock.addEventListener("release", () => {
          if (sentinel === lock) sentinel = null;
          setHeld(false);
        });
      } catch {
        // Denied (low battery, unsupported in this display mode, or not visible).
        setHeld(false);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") void acquire();
    };

    void acquire();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      void sentinel?.release().catch(() => {});
    };
  }, [enabled]);

  return enabled && held;
}
