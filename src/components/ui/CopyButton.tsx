"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { useToast } from "./Toast";

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast({ kind: "error", title: "Clipboard blocked", body: "Allow clipboard access for this site and retry." });
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      disabled={!value}
      aria-label={`${label}: copy to clipboard`}
      className="flex min-h-11 shrink-0 items-center gap-1 rounded-md border border-line px-2.5 text-[11px] text-ink-dim transition hover:border-signal-cyan/40 hover:text-signal-cyan disabled:opacity-40 md:min-h-0 md:py-1"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-signal-emerald" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied" : label}
    </button>
  );
}
