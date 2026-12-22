"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { JarvisState } from "./types";

type Rgb = [number, number, number];

type StateProfile = {
  color: Rgb;
  spin: number;
  breathe: number;
  wave: number;
  jitter: number;
};

const PROFILES: Record<JarvisState, StateProfile> = {
  idle: { color: [16, 185, 129], spin: 0.12, breathe: 0.025, wave: 0, jitter: 0 },
  listening: { color: [16, 185, 129], spin: 0.18, breathe: 0.03, wave: 0.12, jitter: 0 },
  routing: { color: [6, 182, 212], spin: 0.85, breathe: 0.02, wave: 0.04, jitter: 0 },
  speaking: { color: [245, 158, 11], spin: 0.25, breathe: 0.04, wave: 0.22, jitter: 0 },
  alert: { color: [239, 68, 68], spin: 0.4, breathe: 0.07, wave: 0.06, jitter: 0.012 },
};

const PARTICLE_COUNT = 1200;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const CAMERA_DISTANCE = 3.2;

function fibonacciSphere(count: number): Float32Array {
  const points = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const radius = Math.sqrt(1 - y * y);
    const theta = GOLDEN_ANGLE * i;
    points[i * 3] = Math.cos(theta) * radius;
    points[i * 3 + 1] = y;
    points[i * 3 + 2] = Math.sin(theta) * radius;
  }
  return points;
}

type JarvisCoreProps = {
  state: JarvisState;
  levelRef: RefObject<number>;
  /** True when levelRef carries real voice audio, which replaces the synthetic speaking pulse. */
  liveAudio?: boolean;
  className?: string;
};

export function JarvisCore({ state, levelRef, liveAudio = false, className = "" }: JarvisCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef<JarvisState>(state);
  const sourceRef = useRef({ levelRef, liveAudio });

  useEffect(() => {
    stateRef.current = state;
    sourceRef.current = { levelRef, liveAudio };
  }, [state, levelRef, liveAudio]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const points = fibonacciSphere(PARTICLE_COUNT);
    const color: Rgb = [...PROFILES[stateRef.current].color];
    let width = 0;
    let height = 0;
    let dpr = 1;

    const rotation = { yaw: 0, pitch: -0.35, yawVelocity: 0, pitchVelocity: 0 };
    const drag = { active: false, x: 0, y: 0 };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    // Touch drags only grab the orb when they start on the sphere; elsewhere the stage scrolls the page.
    const onSphere = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const dx = clientX - rect.left - rect.width / 2;
      const dy = clientY - rect.top - rect.height * 0.46;
      return Math.hypot(dx, dy) <= Math.min(rect.width, rect.height) * 0.3 * 1.25;
    };
    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (touch && onSphere(touch.clientX, touch.clientY)) event.preventDefault();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" && !onSphere(event.clientX, event.clientY)) return;
      drag.active = true;
      drag.x = event.clientX;
      drag.y = event.clientY;
      canvas.setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!drag.active) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      drag.x = event.clientX;
      drag.y = event.clientY;
      rotation.yawVelocity = dx * 0.006;
      rotation.pitchVelocity = dy * 0.006;
      rotation.yaw += rotation.yawVelocity;
      rotation.pitch = Math.max(-1.3, Math.min(1.3, rotation.pitch + rotation.pitchVelocity));
    };
    const onPointerUp = (event: PointerEvent) => {
      drag.active = false;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    canvas.addEventListener("touchstart", onTouchStart, { passive: false });
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);

    let frame = 0;
    let last = performance.now();
    const start = last;

    const drawGrid = (rgb: string, time: number, horizon: number) => {
      ctx.lineWidth = 1;
      const vanishX = width / 2;
      const lanes = 18;
      for (let i = -lanes; i <= lanes; i++) {
        const bottomX = vanishX + (i / lanes) * width * 1.6;
        const gradient = ctx.createLinearGradient(vanishX, horizon, bottomX, height);
        gradient.addColorStop(0, `rgba(${rgb}, 0)`);
        gradient.addColorStop(1, `rgba(${rgb}, 0.16)`);
        ctx.strokeStyle = gradient;
        ctx.beginPath();
        ctx.moveTo(vanishX, horizon);
        ctx.lineTo(bottomX, height);
        ctx.stroke();
      }
      const rows = 12;
      const scroll = (time * 0.12) % 1;
      for (let i = 0; i < rows; i++) {
        const t = (i + scroll) / rows;
        const y = horizon + (height - horizon) * t * t;
        ctx.strokeStyle = `rgba(${rgb}, ${0.02 + t * 0.14})`;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }
    };

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const time = (now - start) / 1000;
      const current = stateRef.current;
      const profile = PROFILES[current];

      for (let c = 0; c < 3; c++) {
        color[c] += (profile.color[c] - color[c]) * Math.min(1, dt * 4);
      }
      const rgb = `${color[0] | 0}, ${color[1] | 0}, ${color[2] | 0}`;

      const source = sourceRef.current;
      const measured = source.levelRef.current ?? 0;
      const synthetic =
        current === "speaking" && !source.liveAudio
          ? 0.35 + 0.35 * Math.abs(Math.sin(time * 7.3) * Math.sin(time * 2.1))
          : 0;
      const level = Math.max(measured, synthetic);

      if (!drag.active) {
        rotation.yawVelocity *= 0.94;
        rotation.pitchVelocity *= 0.9;
        rotation.yaw += rotation.yawVelocity + profile.spin * dt;
        rotation.pitch += (-0.35 - rotation.pitch) * dt * 0.6;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, width, height);

      const cx = width / 2;
      const cy = height * 0.46;
      const baseRadius = Math.min(width, height) * 0.3;
      const radius = baseRadius * (1 + profile.breathe * Math.sin(time * 2.2) + level * 0.18);

      drawGrid(rgb, time, height * 0.62);

      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 1.9);
      glow.addColorStop(0, `rgba(${rgb}, ${0.22 + level * 0.25})`);
      glow.addColorStop(0.45, `rgba(${rgb}, 0.06)`);
      glow.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);

      ctx.globalCompositeOperation = "lighter";

      const cosYaw = Math.cos(rotation.yaw);
      const sinYaw = Math.sin(rotation.yaw);
      const cosPitch = Math.cos(rotation.pitch);
      const sinPitch = Math.sin(rotation.pitch);
      const bandY = Math.sin(time * 2.4);

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        let x = points[i * 3];
        let y = points[i * 3 + 1];
        let z = points[i * 3 + 2];

        let displacement = 1;
        if (profile.wave > 0) {
          displacement += (profile.wave + level * 0.35) * Math.sin(y * 7 + time * 6) * Math.cos(x * 5 - time * 3);
        }
        if (profile.jitter > 0) {
          displacement += (Math.random() - 0.5) * profile.jitter * 6;
        }
        x *= displacement;
        y *= displacement;
        z *= displacement;

        const rx = x * cosYaw - z * sinYaw;
        const rz = x * sinYaw + z * cosYaw;
        const ry = y * cosPitch - rz * sinPitch;
        const depth = y * sinPitch + rz * cosPitch;

        const scale = CAMERA_DISTANCE / (CAMERA_DISTANCE - depth);
        const sx = cx + rx * radius * scale;
        const sy = cy + ry * radius * scale;
        const nearness = (depth + 1) / 2;

        let alpha = 0.12 + nearness * 0.75;
        let size = (0.6 + nearness * 1.5) * scale;

        if (current === "routing") {
          const band = Math.exp(-((y - bandY) ** 2) * 30);
          alpha += band * 0.8;
          size += band * 1.2;
        }

        ctx.fillStyle = `rgba(${rgb}, ${Math.min(1, alpha)})`;
        ctx.fillRect(sx - size / 2, sy - size / 2, size, size);
      }

      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = `rgba(${rgb}, 0.35)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy, radius * 1.35, radius * 0.32, rotation.yaw * 0.2, 0, Math.PI * 2);
      ctx.stroke();

      frame = requestAnimationFrame(render);
    };

    frame = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("touchstart", onTouchStart);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={`block h-full w-full cursor-grab touch-pan-y active:cursor-grabbing ${className}`}
    />
  );
}
