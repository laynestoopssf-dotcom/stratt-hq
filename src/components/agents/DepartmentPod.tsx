"use client";

import { useState, type FormEvent } from "react";
import { Loader2, Send, ShieldAlert, ShieldCheck, UserCog, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { AgentNameEditor } from "./AgentNameEditor";
import {
  AUTONOMY_MODES,
  DEPARTMENT_BADGES,
  OPERATING_STAGE_LABELS,
  summarizeRuns,
  type AutonomyMode,
  type OperatingStage,
  type RunRow,
} from "@/lib/agents";
import { formatMs, formatRate, formatTokens, formatUsd, timeAgo } from "@/lib/format";
import { WORKSPACES, humanize, type WorkspaceSlug } from "@/lib/workspaces";
import type { Tables } from "@/types/database";

export type SkillSummary = {
  skill_id: string;
  workspace_id: WorkspaceSlug;
  title: string;
  description: string;
  default_directive: string;
};

export type DepartmentBrief = { directive: string; workspace_id: WorkspaceSlug; skill_id: string };

type DepartmentPodProps = {
  slug: WorkspaceSlug;
  stage: string | undefined;
  supervisor: Tables<"agent_cards"> | undefined;
  critic: Tables<"agent_cards"> | undefined;
  runs: RunRow[];
  taskTitles: Map<string, string>;
  inFlight: number;
  skills: SkillSummary[];
  autonomyBusy: boolean;
  dispatching: boolean;
  onAutonomyChange: (mode: AutonomyMode) => void;
  onRename: (cardId: string, name: string) => void;
  onDispatch: (brief: DepartmentBrief) => Promise<boolean>;
};

const AUTONOMY_HINTS: Record<AutonomyMode, string> = {
  manual: "Only drafts when Layne dispatches; nothing self-starts.",
  supervised: "Drafts on directives and webhooks; every output waits for Critic + Layne.",
  proactive: "May queue its own missions; Critic and Layne approval still gate release.",
};

function Metric({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="font-mono text-[9px] uppercase tracking-wider text-ink-faint">{label}</dt>
      <dd className="truncate font-mono text-xs text-ink" style={tone ? { color: tone } : undefined}>
        {value}
      </dd>
    </div>
  );
}

function AgentTelemetry({
  card,
  runs,
  accent,
  taskTitles,
  onRename,
}: {
  card: Tables<"agent_cards"> | undefined;
  runs: RunRow[];
  accent: string;
  taskTitles: Map<string, string>;
  onRename: (cardId: string, name: string) => void;
}) {
  const isCritic = card?.role === "critic";
  const stats = summarizeRuns(runs);
  const latestTitle = stats.latest?.task_id ? taskTitles.get(stats.latest.task_id) : undefined;
  const Icon = isCritic ? ShieldCheck : UserCog;
  const tone = isCritic ? "#f59e0b" : accent;

  if (!card) {
    return <p className="rounded-lg border border-dashed border-line px-3 py-2 text-xs text-ink-faint">No agent card.</p>;
  }

  return (
    <div className="rounded-lg border border-line bg-obsidian/50 px-3 py-2.5">
      <div className="flex items-start gap-2">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color: tone }} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <AgentNameEditor card={card} onRenamed={(name) => onRename(card.id, name)} />
            <Badge color={tone}>{isCritic ? "QC critic" : "supervisor"}</Badge>
            {!card.is_active && <Badge color="#56627a">inactive</Badge>}
          </div>
          <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1.5">
            {isCritic ? (
              <>
                <Metric label="Reviews" value={String(stats.critic_reviews)} />
                <Metric label="Pass" value={formatRate(stats.pass_rate)} tone="#10b981" />
                <Metric
                  label="Reject"
                  value={stats.pass_rate === null ? "-" : formatRate(1 - stats.pass_rate)}
                  tone={stats.critic_reviews > stats.critic_passes ? "#ef4444" : undefined}
                />
              </>
            ) : (
              <>
                <Metric label="Missions" value={String(stats.tasks)} />
                <Metric label="Runs" value={String(stats.runs)} />
                <Metric label="Avg speed" value={formatMs(stats.avg_ms)} />
              </>
            )}
            <Metric label="Tokens" value={formatTokens(stats.tokens)} />
            <Metric label="Spend" value={formatUsd(stats.cost_usd)} tone="#f59e0b" />
            <Metric label={isCritic ? "Avg speed" : "Last run"} value={isCritic ? formatMs(stats.avg_ms) : timeAgo(stats.latest?.created_at)} />
          </dl>
          <p className="mt-2 truncate text-[11px] text-ink-dim" title={latestTitle ?? stats.latest?.summary ?? undefined}>
            <span className="font-mono text-[9px] uppercase tracking-wider text-ink-faint">Latest </span>
            {latestTitle ?? stats.latest?.summary ?? "No runs in this window"}
          </p>
        </div>
      </div>
    </div>
  );
}

export function DepartmentPod({
  slug,
  stage,
  supervisor,
  critic,
  runs,
  taskTitles,
  inFlight,
  skills,
  autonomyBusy,
  dispatching,
  onAutonomyChange,
  onRename,
  onDispatch,
}: DepartmentPodProps) {
  const workspace = WORKSPACES[slug];
  const mode = (supervisor?.autonomy_mode ?? "supervised") as AutonomyMode;
  const [briefOpen, setBriefOpen] = useState(false);
  const [text, setText] = useState("");
  const [skillId, setSkillId] = useState("");
  const skill = skills.find((candidate) => candidate.skill_id === skillId) ?? skills[0];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!skill) return;
    const sent = await onDispatch({
      directive: text.trim() || skill.default_directive,
      workspace_id: slug,
      skill_id: skill.skill_id,
    });
    if (sent) {
      setText("");
      setBriefOpen(false);
    }
  }

  return (
    <article
      className="flex w-[88vw] max-w-md shrink-0 snap-center flex-col rounded-xl border border-line bg-panel/60 md:w-auto md:max-w-none"
      style={{ boxShadow: `inset 0 2px 0 ${workspace.accent}` }}
    >
      <header className="border-b border-line px-4 pb-3 pt-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold" style={{ color: workspace.accent }}>
            {workspace.label}
          </h2>
          <span
            className={`rounded border px-1 font-mono text-[9px] font-semibold tracking-wider ${
              workspace.airGapped ? "border-signal-gold/50 bg-signal-gold/10 text-signal-gold" : ""
            }`}
            style={workspace.airGapped ? undefined : { color: workspace.accent, borderColor: `${workspace.accent}66` }}
          >
            [{DEPARTMENT_BADGES[slug]}]
          </span>
          {inFlight > 0 && (
            <span className="ml-auto flex items-center gap-1 font-mono text-[10px] text-signal-cyan">
              <Loader2 className="h-3 w-3 animate-spin" />
              {inFlight} in flight
            </span>
          )}
        </div>
        <p className="mt-0.5 text-xs text-ink-dim">
          {workspace.tagline}
          {stage && (
            <span className="text-ink-faint"> · {OPERATING_STAGE_LABELS[stage as OperatingStage] ?? humanize(stage)}</span>
          )}
        </p>
        {workspace.airGapped && (
          <p className="mt-2 flex items-start gap-1.5 text-[11px] text-ink-dim">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-signal-gold" />
            Top-of-funnel and partner handoff only. No policyholder PII or carrier data.
          </p>
        )}
      </header>

      <div className="flex flex-1 flex-col gap-2 p-3">
        <AgentTelemetry
          card={supervisor}
          runs={runs.filter((run) => supervisor && run.agent_card_id === supervisor.id)}
          accent={workspace.accent}
          taskTitles={taskTitles}
          onRename={onRename}
        />
        <AgentTelemetry
          card={critic}
          runs={runs.filter((run) => critic && run.agent_card_id === critic.id)}
          accent={workspace.accent}
          taskTitles={taskTitles}
          onRename={onRename}
        />

        <div className="mt-1">
          <p className="mb-1 font-mono text-[9px] uppercase tracking-wider text-ink-faint">Autonomy mode</p>
          <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-obsidian/50 p-1" role="radiogroup" aria-label={`${workspace.label} autonomy mode`}>
            {AUTONOMY_MODES.map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={mode === option}
                disabled={autonomyBusy || !supervisor}
                title={AUTONOMY_HINTS[option]}
                onClick={() => option !== mode && onAutonomyChange(option)}
                className={`min-h-11 rounded-md text-[11px] capitalize transition disabled:opacity-60 md:min-h-0 md:py-1.5 ${
                  mode === option ? "bg-panel-raised font-medium text-ink" : "text-ink-dim hover:text-ink"
                }`}
                style={mode === option ? { boxShadow: `inset 0 -2px 0 ${workspace.accent}` } : undefined}
              >
                {option}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[10px] text-ink-faint">{AUTONOMY_HINTS[mode]}</p>
        </div>

        {briefOpen ? (
          <form onSubmit={submit} className="mt-1 space-y-2 rounded-lg border border-line bg-obsidian/60 p-2">
            <div className="flex items-center gap-2">
              <select
                value={skill?.skill_id ?? ""}
                onChange={(event) => setSkillId(event.target.value)}
                disabled={dispatching || skills.length === 0}
                aria-label="Playbook"
                className="min-h-11 min-w-0 flex-1 rounded-md border border-line bg-panel px-2 font-mono text-[11px] text-ink-dim outline-none md:min-h-0 md:py-1.5"
              >
                {skills.length === 0 && <option value="">No playbooks loaded</option>}
                {skills.map((candidate) => (
                  <option key={candidate.skill_id} value={candidate.skill_id}>
                    {candidate.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setBriefOpen(false)}
                aria-label="Close brief"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-faint hover:text-ink md:h-8 md:w-8"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              disabled={dispatching}
              rows={3}
              maxLength={2000}
              placeholder={skill?.default_directive ?? "Brief this department..."}
              className="w-full resize-none rounded-md border border-line bg-panel px-2 py-1.5 text-sm text-ink outline-none placeholder:text-ink-faint focus:border-signal-cyan/50"
            />
            <button
              type="submit"
              disabled={dispatching || !skill}
              className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md px-3 text-xs font-semibold text-obsidian transition disabled:opacity-60 md:min-h-0 md:py-1.5"
              style={{ backgroundColor: workspace.accent }}
            >
              {dispatching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              {dispatching ? "Supervisor drafting, Critic reviewing..." : "Dispatch to Supervisor"}
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setBriefOpen(true)}
            disabled={dispatching}
            className="mt-1 flex min-h-11 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition hover:bg-panel-raised disabled:opacity-60 md:min-h-0 md:py-2"
            style={{ borderColor: `${workspace.accent}66`, color: workspace.accent }}
          >
            {dispatching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            {dispatching ? "Mission running..." : "Dispatch Department Brief"}
          </button>
        )}
      </div>
    </article>
  );
}
