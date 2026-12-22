"use client";

import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

type DrawerProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  accent?: string;
  width?: "md" | "lg";
  children: ReactNode;
  footer?: ReactNode;
};

/** Bottom sheet on phones, right-hand panel from `sm` up. */
export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  accent = "#06b6d4",
  width = "md",
  children,
  footer,
}: DrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    // Stops iOS from scrolling the page behind the sheet.
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      root.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end">
      <button
        type="button"
        aria-label="Close drawer"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 bg-obsidian/70 backdrop-blur-sm"
      />
      <aside
        role="dialog"
        aria-modal="true"
        className={`animate-drawer-in relative flex h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-line bg-panel shadow-2xl sm:h-full sm:max-w-xl sm:rounded-none sm:border-t-0 sm:border-l ${
          width === "lg" ? "lg:max-w-2xl" : ""
        }`}
      >
        <div className="h-0.5 w-full shrink-0" style={{ backgroundColor: accent }} />
        <div className="flex justify-center pt-2 sm:hidden" aria-hidden>
          <span className="h-1 w-10 rounded-full bg-line" />
        </div>
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-line px-4 py-3 sm:px-5 sm:py-4 sm:pt-[max(1rem,env(safe-area-inset-top))]">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-ink">{title}</h2>
            {subtitle && <div className="mt-1 text-xs text-ink-dim">{subtitle}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-dim transition hover:bg-panel-raised hover:text-ink sm:mr-0 sm:h-auto sm:w-auto sm:p-1"
          >
            <X className="h-5 w-5 sm:h-4 sm:w-4" />
          </button>
        </header>
        <div
          className={`flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5 ${
            footer ? "" : "pb-[max(1rem,env(safe-area-inset-bottom))]"
          }`}
        >
          {children}
        </div>
        {footer && (
          <footer className="shrink-0 border-t border-line px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-4 sm:pb-[max(1rem,env(safe-area-inset-bottom))]">
            {footer}
          </footer>
        )}
      </aside>
    </div>
  );
}
