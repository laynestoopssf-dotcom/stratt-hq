"use client";

import { Check, ImageOff, Loader2, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { humanize } from "@/lib/workspaces";
import { PLATE_STATUS_COLORS, type SheetItem, type SheetTarget } from "./model";

type ContactSheetProps = {
  items: SheetItem[];
  thumbs: Record<string, string>;
  busy: SheetTarget | null;
  onOpen: (index: number) => void;
  onApprove: (target: SheetTarget) => void;
  onReject: (index: number) => void;
};

/** Gate 1: cover + every plate at a glance; tap a tile to zoom, approve, reject with a note, or regenerate. */
export function ContactSheet({ items, thumbs, busy, onOpen, onApprove, onReject }: ContactSheetProps) {
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 2xl:grid-cols-8">
      {items.map((item, index) => {
        const url = item.path ? thumbs[item.path] : undefined;
        const generating = item.status === "generating" || busy === item.target;
        const color = PLATE_STATUS_COLORS[generating ? "generating" : item.status] ?? "#56627a";
        const decidable = Boolean(item.path) && !generating;
        return (
          <li
            key={String(item.target)}
            className={`flex flex-col overflow-hidden rounded-lg border bg-panel ${
              item.target === "cover" ? "border-signal-indigo/50" : "border-line"
            } ${item.spare ? "opacity-60" : ""}`}
          >
            <button
              type="button"
              onClick={() => onOpen(index)}
              className="relative block aspect-[3/4] w-full bg-white"
              aria-label={`Zoom ${item.label}`}
            >
              {url ? (
                // Signed URLs from private storage; next/image would proxy and cache them.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt={item.caption || item.label} loading="lazy" decoding="async" className="h-full w-full object-contain" />
              ) : (
                <span className="flex h-full w-full flex-col items-center justify-center gap-1 bg-panel-raised p-2 text-center">
                  <ImageOff className="h-5 w-5 text-ink-faint" />
                  <span className="line-clamp-3 text-[10px] text-ink-faint">{item.caption || "No art yet"}</span>
                </span>
              )}
              {generating && (
                <span className="absolute inset-0 flex items-center justify-center bg-obsidian/60">
                  <Loader2 className="h-6 w-6 animate-spin text-signal-cyan" />
                </span>
              )}
              <span className="absolute left-1.5 top-1.5 rounded bg-obsidian/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">
                {item.target === "cover" ? "COVER" : String(item.target).padStart(2, "0")}
              </span>
              {item.spare && (
                <span className="absolute right-1.5 top-1.5 rounded bg-obsidian/80 px-1.5 py-0.5 font-mono text-[9px] text-ink-dim">
                  SPARE
                </span>
              )}
            </button>
            <div className="flex items-center gap-1 p-1.5">
              <Badge color={color} className="min-w-0 truncate">
                {generating ? "generating" : humanize(item.status)}
              </Badge>
              <div className="ml-auto flex gap-1">
                <button
                  type="button"
                  disabled={!decidable || item.status === "rejected"}
                  onClick={() => onReject(index)}
                  aria-label={`Reject ${item.label}`}
                  className="flex h-11 w-11 items-center justify-center rounded-md border border-line text-ink-faint transition hover:border-signal-crimson/50 hover:text-signal-crimson disabled:opacity-30 md:h-7 md:w-7"
                >
                  <X className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!decidable || item.status === "approved"}
                  onClick={() => onApprove(item.target)}
                  aria-label={`Approve ${item.label}`}
                  className="flex h-11 w-11 items-center justify-center rounded-md border border-line text-ink-faint transition hover:border-signal-emerald/50 hover:text-signal-emerald disabled:opacity-30 md:h-7 md:w-7"
                >
                  <Check className="h-4 w-4" />
                </button>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
