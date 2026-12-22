"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BookOpen, CornerDownLeft, Loader2, Zap } from "lucide-react";
import { directiveSchema, type Directive } from "@/lib/schemas/directive";
import { callStratt } from "@/lib/stratt/api";
import { WORKSPACES, WORKSPACE_ORDER, type WorkspaceSlug } from "@/lib/workspaces";

type SkillChip = {
  skill_id: string;
  workspace_id: WorkspaceSlug;
  title: string;
  description: string;
  default_directive: string;
};

type DirectiveBarProps = {
  busy: boolean;
  /** During a Boardroom Call, directives are sent into the Live session instead of /api/stratt/dispatch. */
  liveMode?: boolean;
  onDirective: (directive: Directive) => void;
  onError: (message: string) => void;
  onFocusChange: (focused: boolean) => void;
};

export function DirectiveBar({ busy, liveMode = false, onDirective, onError, onFocusChange }: DirectiveBarProps) {
  const [text, setText] = useState("");
  const [target, setTarget] = useState<WorkspaceSlug | "auto">("auto");
  const [skills, setSkills] = useState<SkillChip[] | null>(null);
  const [skillsError, setSkillsError] = useState<string | null>(null);

  useEffect(() => {
    callStratt<{ skills: SkillChip[] }>("/api/stratt/skills").then((result) => {
      if (result.ok) setSkills(result.data.skills);
      else setSkillsError(result.message);
    });
  }, []);

  function launch(directive: Directive) {
    const parsed = directiveSchema.safeParse(directive);
    if (!parsed.success) {
      onError(parsed.error.issues[0]?.message ?? "Invalid directive");
      return;
    }
    onDirective(parsed.data);
    setText("");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    launch({ directive: text, workspace_id: target === "auto" ? undefined : target });
  }

  const chips = (skills ?? []).filter((skill) => target === "auto" || skill.workspace_id === target);

  return (
    <div className="space-y-2">
      <form
        onSubmit={submit}
        className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-obsidian/80 p-1.5 focus-within:border-signal-cyan/50 focus-within:ring-2 focus-within:ring-signal-cyan/15 sm:flex-nowrap"
      >
        <select
          value={target}
          disabled={busy}
          onChange={(e) => setTarget(e.target.value as WorkspaceSlug | "auto")}
          className="min-h-11 w-full rounded-md border border-line bg-panel px-2 font-mono text-[11px] text-ink-dim outline-none sm:min-h-0 sm:w-auto sm:py-1.5"
          aria-label="Target vault"
        >
          <option value="auto">Auto-route</option>
          {WORKSPACE_ORDER.map((slug) => (
            <option key={slug} value={slug}>
              {WORKSPACES[slug].label}
            </option>
          ))}
        </select>
        <input
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => onFocusChange(true)}
          onBlur={() => onFocusChange(false)}
          placeholder={
            busy
              ? "Stratt Core is working..."
              : liveMode
                ? "Type to Stratt on the call - she answers out loud..."
                : "Issue a CEO directive to Stratt Core..."
          }
          className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm text-ink outline-none placeholder:text-ink-faint disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={busy}
          className="flex min-h-11 items-center gap-1.5 rounded-md bg-signal-emerald px-3 text-xs font-semibold text-obsidian sm:min-h-0 sm:py-1.5 transition hover:bg-signal-emerald/90 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CornerDownLeft className="h-3.5 w-3.5" />}
          {liveMode ? "Say it" : "Dispatch"}
        </button>
      </form>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-ink-faint">
          <BookOpen className="h-3 w-3" />
          Playbooks
        </span>
        {skills === null && !skillsError && <span className="text-[11px] text-ink-faint">loading SKILL.md...</span>}
        {skillsError && <span className="text-[11px] text-signal-crimson">{skillsError}</span>}
        {chips.map((skill) => {
          const accent = WORKSPACES[skill.workspace_id].accent;
          return (
            <button
              key={skill.skill_id}
              type="button"
              disabled={busy}
              title={`${skill.description}\n\nUses your typed directive, or: "${skill.default_directive}"`}
              onClick={() =>
                launch({
                  directive: text.trim() || skill.default_directive,
                  workspace_id: skill.workspace_id,
                  skill_id: skill.skill_id,
                })
              }
              className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] text-ink-dim transition hover:text-ink disabled:opacity-50"
              style={{ borderColor: `${accent}44`, backgroundColor: `${accent}0d` }}
            >
              <Zap className="h-3 w-3" style={{ color: accent }} />
              {skill.title}
            </button>
          );
        })}
      </div>
    </div>
  );
}
