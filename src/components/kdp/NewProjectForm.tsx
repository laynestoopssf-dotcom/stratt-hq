"use client";

import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { callStratt, strattErrorTitle } from "@/lib/stratt/api";

const inputClass =
  "w-full rounded-md border border-line bg-obsidian px-2 py-2 text-base text-ink outline-none focus:border-signal-cyan/50 md:py-1.5 md:text-xs";

/** Direct project creation (no mission): Stratt writes the plate manifest from a title + concept. */
export function NewProjectForm({ onCreated }: { onCreated: (projectId: string) => void }) {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [concept, setConcept] = useState("");
  const [plates, setPlates] = useState("48");
  const [busy, setBusy] = useState(false);
  const plateCount = Number(plates);
  const valid = title.trim().length >= 3 && concept.trim().length >= 10 && Number.isInteger(plateCount) && plateCount >= 1 && plateCount <= 120;

  async function create() {
    setBusy(true);
    const result = await callStratt<{ project_id: string }>("/api/stratt/kdp-project", {
      title: title.trim(),
      concept: concept.trim(),
      plate_count: plateCount,
    });
    setBusy(false);
    if (!result.ok) {
      toast({ kind: "error", title: strattErrorTitle(result.code, "Project not created"), body: result.message });
      return;
    }
    toast({ kind: "success", title: "KDP project created", body: `${plateCount}-plate manifest ready` });
    setTitle("");
    setConcept("");
    onCreated(result.data.project_id);
  }

  return (
    <div className="grid gap-2">
      <input className={inputClass} placeholder="Title: Subtitle" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      <textarea
        className={`${inputClass} resize-y`}
        rows={3}
        placeholder="Concept, e.g. ocean animals at a sleepover, thick outlines for ages 3-6"
        value={concept}
        maxLength={1500}
        onChange={(e) => setConcept(e.target.value)}
      />
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2 text-[11px] text-ink-faint">
          Plates
          <input className={`${inputClass} w-20`} inputMode="numeric" value={plates} onChange={(e) => setPlates(e.target.value)} />
        </label>
        <button
          type="button"
          disabled={!valid || busy}
          onClick={create}
          className="ml-auto flex min-h-11 items-center gap-1.5 rounded-md bg-signal-indigo px-3 text-xs font-semibold text-white transition hover:bg-signal-indigo/90 disabled:opacity-40 md:min-h-0 md:py-1.5"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          {busy ? "Writing plate manifest..." : "Create project"}
        </button>
      </div>
    </div>
  );
}
