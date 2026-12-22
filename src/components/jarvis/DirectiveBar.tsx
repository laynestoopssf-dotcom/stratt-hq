"use client";

import { useState, type FormEvent } from "react";
import { CornerDownLeft, Zap } from "lucide-react";
import { directiveSchema, type Directive } from "@/lib/schemas/directive";
import { WORKSPACES, WORKSPACE_ORDER, type WorkspaceSlug } from "@/lib/workspaces";

type DirectiveBarProps = {
  onDirective: (directive: Directive) => void;
  onError: (message: string) => void;
  onFocusChange: (focused: boolean) => void;
};

export function DirectiveBar({ onDirective, onError, onFocusChange }: DirectiveBarProps) {
  const [text, setText] = useState("");
  const [target, setTarget] = useState<WorkspaceSlug | "auto">("auto");

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = directiveSchema.safeParse({
      text,
      workspace_id: target === "auto" ? undefined : target,
    });
    if (!parsed.success) {
      onError(parsed.error.issues[0]?.message ?? "Invalid directive");
      return;
    }
    onDirective(parsed.data);
    setText("");
  }

  const chips =
    target === "auto"
      ? WORKSPACE_ORDER.map((slug) => ({ slug, ...WORKSPACES[slug].quickSkills[0] }))
      : WORKSPACES[target].quickSkills.map((skill) => ({ slug: target, ...skill }));

  return (
    <div className="space-y-2">
      <form
        onSubmit={submit}
        className="flex items-center gap-2 rounded-lg border border-line bg-obsidian/80 p-1.5 focus-within:border-signal-cyan/50 focus-within:ring-2 focus-within:ring-signal-cyan/15"
      >
        <select
          value={target}
          onChange={(e) => setTarget(e.target.value as WorkspaceSlug | "auto")}
          className="rounded-md border border-line bg-panel px-2 py-1.5 font-mono text-[11px] text-ink-dim outline-none"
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
          onChange={(e) => setText(e.target.value)}
          onFocus={() => onFocusChange(true)}
          onBlur={() => onFocusChange(false)}
          placeholder="Issue a CEO directive to Stratt Core..."
          className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-sm text-ink outline-none placeholder:text-ink-faint"
        />
        <button
          type="submit"
          className="flex items-center gap-1.5 rounded-md bg-signal-emerald px-3 py-1.5 text-xs font-semibold text-obsidian transition hover:bg-signal-emerald/90"
        >
          Dispatch
          <CornerDownLeft className="h-3.5 w-3.5" />
        </button>
      </form>

      <div className="flex flex-wrap gap-1.5">
        {chips.map((chip) => {
          const accent = WORKSPACES[chip.slug].accent;
          return (
            <button
              key={`${chip.slug}-${chip.skill}`}
              type="button"
              onClick={() =>
                onDirective({ text: chip.label, workspace_id: chip.slug, skill_name: chip.skill })
              }
              className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] text-ink-dim transition hover:text-ink"
              style={{ borderColor: `${accent}44`, backgroundColor: `${accent}0d` }}
            >
              <Zap className="h-3 w-3" style={{ color: accent }} />
              {chip.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
