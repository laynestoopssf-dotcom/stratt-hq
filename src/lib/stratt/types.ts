import type { WorkspaceSlug } from "@/lib/workspaces";

export type ApiErrorBody = { error: { code: string; message: string } };

export type CriticResult = {
  task_id: string;
  passed: boolean;
  score: number;
  min_score: number;
  notes: string;
  violations: string[];
};

export type DispatchResult = CriticResult & {
  workspace_id: WorkspaceSlug;
  skill_id: string;
  routed_by: "explicit" | "stratt_core";
  routing_reason: string;
  attempts: 1 | 2;
  alert: boolean;
};
