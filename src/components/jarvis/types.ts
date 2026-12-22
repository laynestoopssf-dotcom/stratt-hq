export const JARVIS_STATES = ["idle", "listening", "routing", "speaking", "alert"] as const;

export type JarvisState = (typeof JARVIS_STATES)[number];

export const JARVIS_STATE_COLORS: Record<JarvisState, string> = {
  idle: "#10b981",
  listening: "#06b6d4",
  routing: "#f59e0b",
  speaking: "#06b6d4",
  alert: "#ef4444",
};
