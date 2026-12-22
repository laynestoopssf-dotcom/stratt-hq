"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Microphone RMS level (0..1) kept in a ref so the render loop can read it without re-rendering. */
export function useAudioLevel() {
  const levelRef = useRef(0);
  const cleanupRef = useRef<(() => void) | null>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stop = useCallback(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    levelRef.current = 0;
    setActive(false);
  }, []);

  const start = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.75;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);

      let frame = 0;
      const tick = () => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i++) {
          const v = (samples[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.min(1, Math.sqrt(sum / samples.length) * 4);
        levelRef.current = levelRef.current * 0.7 + rms * 0.3;
        frame = requestAnimationFrame(tick);
      };
      tick();

      cleanupRef.current = () => {
        cancelAnimationFrame(frame);
        stream.getTracks().forEach((track) => track.stop());
        void context.close();
      };
      setError(null);
      setActive(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Microphone unavailable");
    }
  }, []);

  useEffect(() => () => cleanupRef.current?.(), []);

  return { levelRef, active, error, start, stop };
}
