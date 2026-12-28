import type { WorkspaceSlug } from "@/lib/workspaces";
import type { Tables } from "@/types/database";

export const OPERATING_STAGES = ["live", "beta", "pre_launch", "kdp_automation"] as const;
export type OperatingStage = (typeof OPERATING_STAGES)[number];

export const AUTONOMY_MODES = ["manual", "supervised", "proactive"] as const;
export type AutonomyMode = (typeof AUTONOMY_MODES)[number];

export const RUN_TYPES = ["routing", "drafting", "revision", "critic", "q_spec", "live_voice", "image_generation", "call_digest"] as const;
export type RunType = (typeof RUN_TYPES)[number];

/** Department badge shown on /agents for each vault. */
export const DEPARTMENT_BADGES: Record<WorkspaceSlug, string> = {
  centravity: "BETA ENGINE",
  stoops_spokane: "AIR-GAP WALL",
  neon_safari: "3D SHORTS BRIDGE",
  little_blueberry: "KDP AUTO-PIPELINE",
  bearded_apparel: "PRE-LAUNCH SCOUT",
};

export const RUN_TYPE_LABELS: Record<RunType, string> = {
  routing: "Routing",
  drafting: "Draft",
  revision: "Self-heal",
  critic: "Critic",
  q_spec: "Q-SPEC",
  live_voice: "Live voice",
  image_generation: "Image",
  call_digest: "Call digest",
};

export const OPERATING_STAGE_LABELS: Record<OperatingStage, string> = {
  live: "Live",
  beta: "Beta",
  pre_launch: "Pre-launch",
  kdp_automation: "KDP automation",
};

/** "Marcus · Centravity Supervisor", or just the role title until Layne names the agent. */
export function agentLabel(card: Pick<Tables<"agent_cards">, "name" | "role_title">): string {
  return hasCustomName(card) ? `${card.name} · ${card.role_title}` : card.role_title;
}

export function hasCustomName(card: Pick<Tables<"agent_cards">, "name" | "role_title">): boolean {
  return Boolean(card.name.trim()) && card.name.trim() !== card.role_title;
}

/** Human names only: letters (any script), spaces, apostrophes, periods, hyphens. */
export const AGENT_NAME_PATTERN = /^[\p{L}][\p{L} .'-]{0,39}$/u;

export const isAutonomyMode = (value: string): value is AutonomyMode =>
  (AUTONOMY_MODES as readonly string[]).includes(value);

export type RunWindow = "24h" | "7d" | "all";
export const RUN_WINDOWS: { id: RunWindow; label: string; ms: number | null }[] = [
  { id: "24h", label: "24h", ms: 24 * 3_600_000 },
  { id: "7d", label: "7d", ms: 7 * 24 * 3_600_000 },
  { id: "all", label: "All-time", ms: null },
];

export type RunRow = Pick<
  Tables<"agent_runs">,
  | "id"
  | "workspace_id"
  | "agent_card_id"
  | "task_id"
  | "run_type"
  | "model"
  | "total_tokens"
  | "estimated_cost_usd"
  | "duration_ms"
  | "passed"
  | "summary"
  | "created_at"
>;

export function runsInWindow<T extends Pick<RunRow, "created_at">>(rows: T[], window: RunWindow, now = Date.now()) {
  const span = RUN_WINDOWS.find((option) => option.id === window)?.ms;
  return span == null ? rows : rows.filter((row) => now - Date.parse(row.created_at) <= span);
}

export type RunStats = {
  runs: number;
  tasks: number;
  tokens: number;
  cost_usd: number;
  avg_ms: number | null;
  critic_reviews: number;
  critic_passes: number;
  /** Share of Critic verdicts that passed, 0-1; null before any verdict. */
  pass_rate: number | null;
  /** Share of missions whose first Critic verdict passed, 0-1. */
  first_pass_rate: number | null;
  latest: RunRow | null;
};

export function summarizeRuns<T extends RunRow>(rows: T[]): RunStats {
  let tokens = 0;
  let cost = 0;
  let duration = 0;
  let reviews = 0;
  let passes = 0;
  let latest: T | null = null;
  const tasks = new Set<string>();
  const firstVerdict = new Map<string, T>();

  for (const row of rows) {
    tokens += row.total_tokens;
    cost += Number(row.estimated_cost_usd);
    duration += row.duration_ms;
    if (row.task_id) tasks.add(row.task_id);
    if (!latest || row.created_at > latest.created_at) latest = row;
    if (row.run_type === "critic" && row.passed !== null) {
      reviews += 1;
      if (row.passed) passes += 1;
      const key = row.task_id ?? row.id;
      const seen = firstVerdict.get(key);
      if (!seen || row.created_at < seen.created_at) firstVerdict.set(key, row);
    }
  }

  const firsts = [...firstVerdict.values()];
  return {
    runs: rows.length,
    tasks: tasks.size,
    tokens,
    cost_usd: Math.round(cost * 1e6) / 1e6,
    avg_ms: rows.length ? Math.round(duration / rows.length) : null,
    critic_reviews: reviews,
    critic_passes: passes,
    pass_rate: reviews ? passes / reviews : null,
    first_pass_rate: firsts.length ? firsts.filter((row) => row.passed).length / firsts.length : null,
    latest,
  };
}

/** SLA heartbeats healed when a mission on that playbook clears the Critic. */
export const SKILL_HEARTBEATS: Record<string, { workspace: WorkspaceSlug; checkKey: string }> = {
  niche_and_trend_scout: { workspace: "bearded_apparel", checkKey: "weekly_niche_radar" },
};
