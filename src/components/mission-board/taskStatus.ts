import type { Enums } from "@/types/database";

export type TaskStatus = Enums<"task_status">;

export const TASK_STATUS_COLORS: Record<TaskStatus, string> = {
  researching: "#8b98b0",
  drafting: "#06b6d4",
  qc_review: "#f59e0b",
  awaiting_layne: "#10b981",
  approved: "#10b981",
  failed: "#ef4444",
};

export const TASK_STATUS_PRIORITY: Record<TaskStatus, number> = {
  awaiting_layne: 0,
  qc_review: 1,
  drafting: 2,
  researching: 3,
  failed: 4,
  approved: 5,
};

export const TASK_FILTERS = [
  { id: "all", label: "All", statuses: null },
  { id: "awaiting", label: "Awaiting Layne", statuses: ["awaiting_layne"] },
  { id: "qc", label: "In QC", statuses: ["qc_review"] },
  { id: "active", label: "In Progress", statuses: ["researching", "drafting"] },
  { id: "closed", label: "Closed", statuses: ["approved", "failed"] },
] as const satisfies readonly { id: string; label: string; statuses: readonly TaskStatus[] | null }[];

export type TaskFilterId = (typeof TASK_FILTERS)[number]["id"];
