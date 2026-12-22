"use client";

import { Gauge } from "lucide-react";
import type { Tables } from "@/types/database";

type Metric = { label: string; value: number; color: string };

export function CommandSummary({ tasks }: { tasks: Tables<"task_queue">[] }) {
  const count = (statuses: string[]) => tasks.filter((task) => statuses.includes(task.status)).length;

  const metrics: Metric[] = [
    { label: "Awaiting Layne", value: count(["awaiting_layne"]), color: "#10b981" },
    { label: "In QC review", value: count(["qc_review"]), color: "#f59e0b" },
    { label: "Researching / drafting", value: count(["researching", "drafting"]), color: "#06b6d4" },
    { label: "Approved", value: count(["approved"]), color: "#8b98b0" },
    { label: "Failed", value: count(["failed"]), color: "#ef4444" },
  ];

  return (
    <section className="flex flex-col rounded-xl border border-line bg-panel/70 p-4">
      <div className="mb-4 flex items-center gap-2">
        <Gauge className="h-4 w-4 text-signal-emerald" />
        <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.25em] text-ink">Command Summary</h2>
      </div>
      <dl className="space-y-3">
        {metrics.map((metric) => (
          <div key={metric.label} className="flex items-center gap-3">
            <span className="h-6 w-0.5 rounded-full" style={{ backgroundColor: metric.color }} />
            <dt className="flex-1 text-xs text-ink-dim">{metric.label}</dt>
            <dd className="font-mono text-lg font-semibold" style={{ color: metric.value ? metric.color : "#56627a" }}>
              {metric.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-auto pt-4 text-[11px] leading-relaxed text-ink-faint">
        Every mission must clear the Adversarial QC Critic before it can reach you. Approvals and
        rejections write straight to Supabase and sync live.
      </p>
    </section>
  );
}
