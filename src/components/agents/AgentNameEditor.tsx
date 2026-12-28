"use client";

import { useState, type FormEvent } from "react";
import { Check, Loader2, Pencil, RotateCcw, X } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { AGENT_NAME_PATTERN, hasCustomName } from "@/lib/agents";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Tables } from "@/types/database";

type Card = Pick<Tables<"agent_cards">, "id" | "name" | "role_title">;

/**
 * "Marcus · Centravity Supervisor" with an inline rename. The role title is immutable; clearing the name
 * (or Reset) falls back to it via the agent_cards trigger.
 */
export function AgentNameEditor({ card, onRenamed }: { card: Card; onRenamed: (name: string) => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const named = hasCustomName(card);

  function begin() {
    setDraft(named ? card.name : "");
    setEditing(true);
  }

  async function save(name: string) {
    const next = name.trim();
    if (next && !AGENT_NAME_PATTERN.test(next)) {
      toast({ kind: "error", title: "Invalid agent name", body: "Use 1-40 letters; spaces, apostrophes, periods, and hyphens are fine." });
      return;
    }
    setSaving(true);
    const { data, error } = await getSupabaseBrowserClient()
      .from("agent_cards")
      .update({ name: next || card.role_title })
      .eq("id", card.id)
      .select("name")
      .single();
    setSaving(false);
    if (error) {
      toast({ kind: "error", title: "Rename failed", body: error.message });
      return;
    }
    onRenamed(data.name);
    setEditing(false);
    toast({
      kind: "success",
      title: data.name === card.role_title ? "Name cleared" : `Meet ${data.name}`,
      body: data.name === card.role_title ? card.role_title : `${data.name} · ${card.role_title}. Stratt uses it from the next call.`,
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void save(draft);
  }

  if (editing) {
    return (
      <form
        onSubmit={submit}
        className="flex w-full min-w-0 items-center gap-1"
        onClick={(event) => event.stopPropagation()}
        onKeyUp={(event) => event.stopPropagation()}
      >
        <input
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => event.key === "Escape" && setEditing(false)}
          maxLength={40}
          disabled={saving}
          placeholder="Human name, e.g. Marcus"
          aria-label={`Name for ${card.role_title}`}
          className="min-h-11 min-w-0 flex-1 rounded-md border border-line bg-obsidian/70 px-2 text-base text-ink outline-none placeholder:text-ink-faint focus:border-signal-emerald/60 md:min-h-0 md:py-1 md:text-xs"
        />
        <button
          type="submit"
          disabled={saving}
          aria-label="Save name"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-signal-emerald hover:bg-panel-raised md:h-7 md:w-7"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
        </button>
        {named && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void save("")}
            aria-label="Reset to role title"
            title="Reset to role title"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-faint hover:bg-panel-raised hover:text-ink md:h-7 md:w-7"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setEditing(false)}
          aria-label="Cancel rename"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-faint hover:bg-panel-raised hover:text-ink md:h-7 md:w-7"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </form>
    );
  }

  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <span className="text-sm font-medium leading-tight text-ink">
        {named ? (
          <>
            {card.name}
            <span className="font-normal text-ink-dim"> · {card.role_title}</span>
          </>
        ) : (
          card.role_title
        )}
      </span>
      <button
        type="button"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          begin();
        }}
        aria-label={`Rename ${card.role_title}`}
        title="Give this agent a human name"
        className="-my-2 flex h-11 w-9 shrink-0 items-center justify-center rounded-md text-ink-faint transition hover:text-signal-emerald md:my-0 md:h-6 md:w-6"
      >
        <Pencil className="h-3 w-3" />
      </button>
    </span>
  );
}
