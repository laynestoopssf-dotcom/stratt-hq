"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Loader2, Sparkles, Upload, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { humanize } from "@/lib/workspaces";
import { ACCEPTED_ART, signFullUrl } from "./assets";
import { PLATE_STATUS_COLORS, type SheetItem, type SheetTarget } from "./model";

type PlateLightboxProps = {
  items: SheetItem[];
  index: number;
  busy: SheetTarget | null;
  generationLocked: boolean;
  onIndex: (index: number) => void;
  onClose: () => void;
  onApprove: (target: SheetTarget) => void;
  onReject: (target: SheetTarget, note: string) => void;
  onRegenerate: (target: SheetTarget, note: string) => void;
  onUpload: (target: SheetTarget, file: File) => void;
};

/** Full-resolution zoom for one plate or the cover, with the Gate 1 decision controls. */
export function PlateLightbox({
  items,
  index,
  busy,
  generationLocked,
  onIndex,
  onClose,
  onApprove,
  onReject,
  onRegenerate,
  onUpload,
}: PlateLightboxProps) {
  const item = items[index];
  const [full, setFull] = useState<{ path: string; url: string | null } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const key = String(item.target);
  const note = notes[key] ?? item.note ?? "";
  const generating = item.status === "generating" || busy === item.target;

  useEffect(() => {
    if (!item.path) return;
    let cancelled = false;
    const path = item.path;
    signFullUrl(path).then((url) => {
      if (!cancelled) setFull({ path, url });
    });
    return () => {
      cancelled = true;
    };
  }, [item.path]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowRight" && index < items.length - 1) onIndex(index + 1);
      if (event.key === "ArrowLeft" && index > 0) onIndex(index - 1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, items.length, onClose, onIndex]);

  const fullUrl = full && full.path === item.path ? full.url : null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-obsidian/95 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={item.label}>
      <header className="flex items-center gap-2 border-b border-line px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
        <span className="font-mono text-xs font-semibold text-ink">{item.label}</span>
        <Badge color={PLATE_STATUS_COLORS[generating ? "generating" : item.status] ?? "#56627a"}>
          {generating ? "generating" : humanize(item.status)}
        </Badge>
        {item.spare && <Badge color="#8b98b0">spare</Badge>}
        <span className="hidden min-w-0 truncate text-xs text-ink-dim sm:inline">{item.caption}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="ml-auto flex h-11 w-11 items-center justify-center rounded-md text-ink-dim hover:text-ink md:h-8 md:w-8"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      <div className="relative flex min-h-0 flex-1 items-center justify-center p-3">
        {item.path ? (
          fullUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={fullUrl} alt={item.caption || item.label} className="max-h-full max-w-full rounded bg-white object-contain shadow-2xl" />
          ) : (
            <Loader2 className="h-8 w-8 animate-spin text-ink-faint" />
          )
        ) : (
          <p className="max-w-md text-center text-sm text-ink-dim">No art yet. Generate it, or upload a PNG/JPG for this slot.</p>
        )}
        {generating && (
          <span className="absolute inset-0 flex items-center justify-center bg-obsidian/50">
            <Loader2 className="h-10 w-10 animate-spin text-signal-cyan" />
          </span>
        )}
        <button
          type="button"
          disabled={index === 0}
          onClick={() => onIndex(index - 1)}
          aria-label="Previous"
          className="absolute left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-panel/80 text-ink disabled:opacity-20"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <button
          type="button"
          disabled={index === items.length - 1}
          onClick={() => onIndex(index + 1)}
          aria-label="Next"
          className="absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-panel/80 text-ink disabled:opacity-20"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      <footer className="space-y-2 border-t border-line bg-panel px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <p className="line-clamp-2 text-[11px] text-ink-faint">
          <span className="font-mono text-ink-dim">Prompt:</span> {item.prompt}
        </p>
        <textarea
          value={note}
          onChange={(event) => setNotes((current) => ({ ...current, [key]: event.target.value }))}
          rows={2}
          maxLength={500}
          placeholder="Tweak note for the regenerate, e.g. thicker outlines, remove the background trees"
          className="w-full resize-none rounded-md border border-line bg-obsidian p-2 text-base text-ink outline-none focus:border-signal-cyan/50 md:text-xs"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={generationLocked || generating}
            onClick={() => onRegenerate(item.target, note.trim())}
            className="flex min-h-11 items-center gap-1.5 rounded-md border border-signal-cyan/50 px-3 text-xs font-medium text-signal-cyan transition hover:bg-signal-cyan/10 disabled:opacity-40 md:min-h-0 md:py-1.5"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {item.path ? (note.trim() ? "Regenerate with note" : "Regenerate") : "Generate"}
          </button>
          <button
            type="button"
            disabled={generating}
            onClick={() => fileInput.current?.click()}
            className="flex min-h-11 items-center gap-1.5 rounded-md border border-line px-3 text-xs text-ink-dim transition hover:text-ink disabled:opacity-40 md:min-h-0 md:py-1.5"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload art
          </button>
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPTED_ART.join(",")}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onUpload(item.target, file);
              event.target.value = "";
            }}
          />
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              disabled={!item.path || generating || item.status === "rejected"}
              onClick={() => onReject(item.target, note.trim())}
              className="flex min-h-11 items-center gap-1.5 rounded-md border border-signal-crimson/50 px-3 text-xs font-medium text-signal-crimson transition hover:bg-signal-crimson/10 disabled:opacity-40 md:min-h-0 md:py-1.5"
            >
              <X className="h-3.5 w-3.5" />
              Reject{note.trim() ? " + note" : ""}
            </button>
            <button
              type="button"
              disabled={!item.path || generating || item.status === "approved"}
              onClick={() => onApprove(item.target)}
              className="flex min-h-11 items-center gap-1.5 rounded-md bg-signal-emerald px-3 text-xs font-semibold text-obsidian transition hover:bg-signal-emerald/90 disabled:opacity-40 md:min-h-0 md:py-1.5"
            >
              <Check className="h-3.5 w-3.5" />
              Approve
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
