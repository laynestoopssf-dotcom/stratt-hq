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
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Close drawer"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 bg-obsidian/70 backdrop-blur-sm"
      />
      <aside
        role="dialog"
        aria-modal="true"
        className={`animate-drawer-in relative flex h-full w-full flex-col border-l border-line bg-panel shadow-2xl ${
          width === "lg" ? "max-w-2xl" : "max-w-lg"
        }`}
      >
        <div className="h-0.5 w-full" style={{ backgroundColor: accent }} />
        <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-ink">{title}</h2>
            {subtitle && <div className="mt-1 text-xs text-ink-dim">{subtitle}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-ink-dim transition hover:bg-panel-raised hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="border-t border-line px-5 py-4">{footer}</footer>}
      </aside>
    </div>
  );
}
