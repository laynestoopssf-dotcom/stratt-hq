"use client";

import { useState } from "react";
import { Loader2, Save } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { PAPER_LABELS, PAPER_TYPES, type PaperType } from "@/lib/kdp/geometry";
import { IMPRINTS } from "@/lib/kdp/metadata";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { KdpProject } from "./model";

const TRIMS = [
  { label: "8.5 x 11 in", width: 8.5, height: 11 },
  { label: "8 x 10 in", width: 8, height: 10 },
  { label: "8.25 x 11 in", width: 8.25, height: 11 },
];

const inputClass =
  "w-full rounded-md border border-line bg-obsidian px-2 py-2 text-base text-ink outline-none focus:border-signal-cyan/50 md:py-1.5 md:text-xs";

/** Book settings; parent re-keys on project id so the form resets when switching projects. */
export function ProjectSettings({ project, onPatched }: { project: KdpProject; onPatched: (patch: Partial<KdpProject>) => void }) {
  const toast = useToast();
  const [form, setForm] = useState({
    title: project.title,
    subtitle: project.subtitle ?? "",
    author_imprint: project.author_imprint,
    qr_bonus_url: project.qr_bonus_url,
    qr_bonus_headline: project.qr_bonus_headline ?? "",
    interior_page_count: String(project.interior_page_count),
    paper_type: project.paper_type as PaperType,
    include_bleed: project.include_bleed,
    trim: `${Number(project.trim_width_in)}x${Number(project.trim_height_in)}`,
  });
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((current) => ({ ...current, [key]: value }));

  const pages = Number(form.interior_page_count);
  const pagesError = !Number.isInteger(pages) || pages < 24 || pages > 828 || pages % 2 !== 0 ? "Even number, 24-828" : null;
  const urlError = /^https:\/\/\S+$/.test(form.qr_bonus_url) ? null : "Must start with https://";
  const trim = TRIMS.find((option) => `${option.width}x${option.height}` === form.trim) ?? TRIMS[0];

  async function save() {
    setSaving(true);
    const { data, error } = await getSupabaseBrowserClient()
      .from("kdp_book_projects")
      .update({
        title: form.title.trim(),
        subtitle: form.subtitle.trim() || null,
        author_imprint: form.author_imprint,
        qr_bonus_url: form.qr_bonus_url.trim(),
        qr_bonus_headline: form.qr_bonus_headline.trim() || null,
        interior_page_count: pages,
        paper_type: form.paper_type,
        include_bleed: form.include_bleed,
        trim_width_in: trim.width,
        trim_height_in: trim.height,
      })
      .eq("id", project.id)
      .select()
      .single();
    setSaving(false);
    if (error) {
      toast({ kind: "error", title: "Settings not saved", body: error.message });
      return;
    }
    onPatched(data);
    toast({ kind: "success", title: "Book settings saved" });
  }

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="space-y-1 text-[11px] text-ink-faint sm:col-span-2">
        Title
        <input className={inputClass} value={form.title} maxLength={200} onChange={(e) => set("title", e.target.value)} />
      </label>
      <label className="space-y-1 text-[11px] text-ink-faint sm:col-span-2">
        Subtitle
        <input className={inputClass} value={form.subtitle} maxLength={200} onChange={(e) => set("subtitle", e.target.value)} />
      </label>
      <label className="space-y-1 text-[11px] text-ink-faint">
        Author / imprint
        <select className={inputClass} value={form.author_imprint} onChange={(e) => set("author_imprint", e.target.value)}>
          {[...new Set([...IMPRINTS, project.author_imprint])].map((imprint) => (
            <option key={imprint}>{imprint}</option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-[11px] text-ink-faint">
        Trim
        <select className={inputClass} value={form.trim} onChange={(e) => set("trim", e.target.value)}>
          {TRIMS.map((option) => (
            <option key={option.label} value={`${option.width}x${option.height}`}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-[11px] text-ink-faint">
        Interior pages {pagesError && <span className="text-signal-crimson">· {pagesError}</span>}
        <input className={inputClass} inputMode="numeric" value={form.interior_page_count} onChange={(e) => set("interior_page_count", e.target.value)} />
      </label>
      <label className="space-y-1 text-[11px] text-ink-faint">
        Paper
        <select className={inputClass} value={form.paper_type} onChange={(e) => set("paper_type", e.target.value as PaperType)}>
          {PAPER_TYPES.map((paper) => (
            <option key={paper} value={paper}>
              {PAPER_LABELS[paper]}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-[11px] text-ink-faint sm:col-span-2">
        QR bonus URL {urlError && <span className="text-signal-crimson">· {urlError}</span>}
        <input className={inputClass} value={form.qr_bonus_url} inputMode="url" onChange={(e) => set("qr_bonus_url", e.target.value)} />
      </label>
      <label className="space-y-1 text-[11px] text-ink-faint sm:col-span-2">
        QR page headline
        <input className={inputClass} value={form.qr_bonus_headline} maxLength={160} onChange={(e) => set("qr_bonus_headline", e.target.value)} />
      </label>
      <label className="flex min-h-11 items-center gap-2 text-xs text-ink-dim md:min-h-0">
        <input type="checkbox" checked={form.include_bleed} onChange={(e) => set("include_bleed", e.target.checked)} />
        Interior bleed (8.625 x 11.25 in pages)
      </label>
      <button
        type="button"
        disabled={saving || Boolean(pagesError) || Boolean(urlError) || form.title.trim().length < 3}
        onClick={save}
        className="flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-signal-cyan px-3 text-xs font-semibold text-obsidian transition hover:bg-signal-cyan/90 disabled:opacity-40 md:min-h-0 md:py-1.5"
      >
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
        Save settings
      </button>
    </div>
  );
}
