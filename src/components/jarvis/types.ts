export const JARVIS_STATES = ["idle", "listening", "routing", "speaking", "alert"] as const;

export type JarvisState = (typeof JARVIS_STATES)[number];

export const JARVIS_STATE_COLORS: Record<JarvisState, string> = {
  idle: "#10b981",
  listening: "#10b981",
  routing: "#06b6d4",
  speaking: "#f59e0b",
  alert: "#ef4444",
};
